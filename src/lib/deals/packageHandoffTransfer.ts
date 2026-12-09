import { createHash, randomBytes } from "node:crypto";
import { readBoundedTextBody } from "@/lib/bounded-json-body";
import { buildCarDetailsHref } from "@/lib/cars/carResults";
import type { LocationBoundCarSearchParams, NormalizedCarResult } from "@/lib/cars/types";
import { readOperationalSearchSession } from "@/lib/operationalSearchSession";
import { getOptionalPrisma } from "@/lib/prisma";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import {
  resultHandoffAuthorizationPattern, resultHandoffProtocol, resultHandoffProtocolHeader, resultHandoffTransferStorageKey,
} from "@/lib/resultHandoffAuthorizationWire";
import { getFlightHandoffFromCache } from "@/lib/searchCache";
import { isSameOriginRequest } from "@/lib/visitor-identity";
import { resolveOptionalWebApiSession } from "@/lib/web-api-auth";
import { readStoredHandoffSearchBinding } from "@/services/handoffSearchBinding";
import { handoffTrackingId } from "@/services/providerHandoffStore";
import { verifyResultHandoffAuthorization } from "@/services/resultHandoffAuthorization";
import { getHotelHandoffResult, getProviderResultWithContext } from "@/services/travel/providerResultCache";
import type { DealsProduct } from "./dealsSearchParams";
import { buildDealsInternalRedirectHref } from "./dealsProviderHandoff";
import { validateDealsCarDetailsPath, validateDealsProductDetailsPath } from "./dealsTripPlan";

const exchangeVertical = "package-handoff-transfer-v2";
const requestNonce = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const noStore = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

function internalTarget(product: DealsProduct, id: string, href: string | null) {
  if (product === "flight") return buildDealsInternalRedirectHref(id, "flight");
  if (product === "car") return validateDealsCarDetailsPath(href, id);
  const safe = validateDealsProductDetailsPath(href, product, id);
  if (!safe) return null;
  try {
    const url = new URL(safe, "https://package.invalid");
    if (decodeURIComponent(url.pathname.split("/").at(-1) ?? "") !== id) return null;
    const params = new URLSearchParams();
    for (const key of ["destination", "checkIn", "checkOut", "guests", "rooms"]) {
      const value = url.searchParams.get(key);
      if (value) params.set(key, value);
    }
    url.search = params.toString();
    return `${url.pathname}${url.search}`;
  } catch { return null; }
}

async function selectedResult(product: DealsProduct, id: string, now: number) {
  if (product === "flight") {
    const hit = await getFlightHandoffFromCache(id, now);
    return hit?.flight.id === id && hit.binding && hit.generation && hit.authorizationScope
      ? { binding: hit.binding, scope: hit.authorizationScope, expiresAt: hit.expiresAt } : undefined;
  }
  if (product === "hotel") {
    const hit = await getHotelHandoffResult(id, now);
    return hit?.hotel.id === id && hit.generation && hit.authorization ? { binding: hit.authorization.binding, scope: "search", expiresAt: hit.expiresAt } : undefined;
  }
  const hit = await getProviderResultWithContext<NormalizedCarResult>("car", id, now);
  const binding = readStoredHandoffSearchBinding((hit?.searchContext as { handoffSearchBinding?: unknown } | undefined)?.handoffSearchBinding);
  const generation = hit?.result.inventorySource === "kayak-sandbox" && handoffTrackingId(/^kayak-sandbox:([^:]+):/.exec(id)?.[1]);
  if (hit?.result.id !== id || !hit.expiresAt || !binding || !generation) return undefined;
  // The committed result owns its rental criteria, including the exact locations
  // resolved when it was published. The form only supplies a navigation target.
  const search = hit.searchContext as LocationBoundCarSearchParams;
  const carDetailsPath = validateDealsCarDetailsPath(buildCarDetailsHref(id, search), id);
  return { binding, scope: "search", expiresAt: hit.expiresAt.getTime(), carDetailsPath };
}

export async function consumePackageHandoffExchange(digest: string, expiresAt: number, db = getOptionalPrisma()) {
  if (!db) return null;
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '750ms'`;
      const written = await tx.providerResultCache.createMany({ data: [{
        cacheKey: `${exchangeVertical}:${digest}`, vertical: exchangeVertical, resultId: digest,
        normalizedResult: {}, expiresAt: new Date(expiresAt),
      }], skipDuplicates: true });
      return written.count === 1;
    }, { maxWait: 500, timeout: 1_000 });
  } catch { return null; }
}

export async function pruneExpiredPackageHandoffExchanges(now = new Date(), db = getOptionalPrisma()) {
  if (!db) return;
  await db.$transaction(async tx => {
    await tx.$executeRaw`SET LOCAL statement_timeout = '200ms'`;
    await tx.$executeRaw`
      DELETE FROM "ProviderResultCache" WHERE "vertical" = ${exchangeVertical}
        AND "expiresAt" <= ${now} AND "cacheKey" IN (
          SELECT "cacheKey" FROM "ProviderResultCache"
          WHERE "vertical" = ${exchangeVertical} AND "expiresAt" <= ${now}
          ORDER BY "expiresAt" LIMIT 200 FOR UPDATE SKIP LOCKED
        )
    `;
  }, { maxWait: 100, timeout: 500 }).catch(() => undefined);
}

const dependencies = {
  selectedResult,
  identity: (): Promise<{ userId: string } | null> => resolveOptionalWebApiSession(),
  consume: consumePackageHandoffExchange,
};

export function createPackageHandoffTransferHandler(deps: typeof dependencies = dependencies, afterExchange?: () => void) {
  return async function POST(originalRequest: Request) {
    // noreferrer form navigation can serialize Origin as null. Fetch Metadata
    // must still establish that the submission came from this exact origin.
    const fetchSite = originalRequest.headers.get("sec-fetch-site");
    if ((fetchSite !== null && fetchSite !== "same-origin") || originalRequest.headers.has("authorization") ||
        originalRequest.headers.has("x-mobile-platform")) return new Response(null, { status: 403, headers: noStore });
    const headers = new Headers(originalRequest.headers);
    if (headers.get("origin") === "null") headers.delete("origin");
    headers.set(resultHandoffProtocolHeader, resultHandoffProtocol);
    const request = new Request(originalRequest.url, { method: "POST", headers });
    if ((!headers.has("origin") && fetchSite !== "same-origin") || !isSameOriginRequest(request) ||
        !/^application\/x-www-form-urlencoded(?:\s*;|$)/.test(headers.get("content-type") ?? "")) {
      return new Response(null, { status: 403, headers: noStore });
    }
    const params = await readBoundedTextBody(originalRequest, 18 * 1024).then(value => new URLSearchParams(value), () => null);
    const product = params?.get("product"), id = params?.get("id"), proof = params?.get("authorization"), attempt = params?.get("attempt");
    if ((product !== "flight" && product !== "hotel" && product !== "car") || !id || id.length > 4096 || /[\s\p{Cc}]/u.test(id) ||
        !proof || !resultHandoffAuthorizationPattern.test(proof) || !attempt || !requestNonce.test(attempt)) {
      return new Response(null, { status: 400, headers: noStore });
    }
    const location = internalTarget(product, id, params?.get("href") ?? null);
    if (!location) return new Response(null, { status: 400, headers: noStore });
    const allowed = checkRateLimit(`package-handoff-transfer:ip:${getClientIp(request)}`, 30, 60_000).allowed &&
      checkRateLimit("package-handoff-transfer:global", 1_000, 60_000).allowed;
    if (!allowed) return new Response(null, { status: 429, headers: noStore });
    const [selected, identity] = await Promise.all([
      deps.selectedResult(product, id, Date.now()).catch(() => undefined), deps.identity().catch(() => undefined),
    ]);
    if (identity === undefined) return new Response(null, { status: 503, headers: noStore });
    if (!selected || selected.binding.packageComponent?.stage !== product) return new Response(null, { status: 409, headers: noStore });
    const now = Date.now();
    const verified = verifyResultHandoffAuthorization({
      request, binding: selected.binding, scope: selected.scope, proof, product, resultExpiresAt: selected.expiresAt,
      userId: identity?.userId ?? null, session: readOperationalSearchSession(request, now), references: [], now,
    });
    // A plain redirect would discard explicit V2 evidence and allow an
    // independent V1 verification on the destination page.
    if (!("verified" in verified)) return new Response(null, { status: 409, headers: noStore });
    if (product === "car" && selected.carDetailsPath !== location) return new Response(null, { status: 400, headers: noStore });

    const expiry = Math.min(verified.authorizationExpiresAt, selected.expiresAt);
    const digest = createHash("sha256").update(JSON.stringify([exchangeVertical, selected.binding.bindingId, product, id, attempt])).digest("hex");
    // A search grant can outlive the selected generation's current deadline.
    // Retain the nonce through that grant so republishing cannot reopen it.
    const firstUse = await deps.consume(digest, verified.authorizationExpiresAt);
    if (firstUse === null) return new Response(null, { status: 503, headers: noStore });
    if (!firstUse || expiry <= Date.now()) return new Response(null, { status: 409, headers: noStore });
    try { afterExchange?.(); } catch { /* Cleanup must not block continuation. */ }

    const nonce = randomBytes(18).toString("base64url");
    const js = (value: string) => JSON.stringify(value).replaceAll("<", "\\u003c");
    const entry = JSON.stringify({ product, resultIds: [id], resultHandoffAuthorization: proof, resultHandoffAuthorizationExpiresAt: verified.authorizationExpiresAt });
    return new Response(`<!doctype html><meta charset="utf-8"><title>Opening trip option</title><p id="transfer-error" hidden>Could not open this trip option. Return to your Package and try again.</p><script nonce="${nonce}">try{sessionStorage.setItem(${js(resultHandoffTransferStorageKey)},${js(entry)});location.replace(${js(location)})}catch{document.getElementById("transfer-error").hidden=false}</script>`, {
      headers: { ...noStore, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` },
    });
  };
}
