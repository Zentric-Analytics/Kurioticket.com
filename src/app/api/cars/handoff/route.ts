import { productionSandboxHost } from "@/lib/productionSandboxPolicy";
import { allowsNativePackageStagingHandoff, nativePackageStagingCar } from "@/lib/deals/nativePackageStagingHandoff";
import { after, NextResponse } from "next/server";
import { readBoundedJsonBody } from "@/lib/bounded-json-body";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { isSameOriginRequest } from "@/lib/visitor-identity";
import { operationalSearchTransport, readOperationalSearchSession } from "@/lib/operationalSearchSession";
import type { NormalizedCarResult } from "@/lib/cars/types";
import { getProviderResult, getProviderResultWithContext } from "@/services/travel/providerResultCache";
import type { NativeCarHandoffSearch } from "@/services/travel/carAggregator";
import { sandboxBookingUrl } from "@/services/travel/kayakSandboxPublic";
import { handoffTrackingId } from "@/services/providerHandoffStore";
import { recordProviderHandoffActivity } from "@/services/providerHandoffActivity";
import { readStoredHandoffSearchBinding } from "@/services/handoffSearchBinding";

export const dynamic = "force-dynamic";

/** Car checkout remains the existing external link. This endpoint records verified clicks only. */
export async function POST(request: Request) {
  const requestedAt = Date.now();
  const origin = request.headers.get("origin");
  const nativeSession = !origin ? readOperationalSearchSession(request, requestedAt) : null;
  const transport = operationalSearchTransport(request);
  const native = transport === "ios" || transport === "android";
  const browser = Boolean(origin && isSameOriginRequest(request)
    && request.headers.get("sec-fetch-site") === "same-origin"
    && !request.headers.has("authorization") && !request.headers.has("x-mobile-platform"));
  if (!browser && !native) {
    return NextResponse.json({ error: "Verified handoff request required." }, { status: 403 });
  }
  // Bound amplification before touching the offer cache or recording a redirect.
  const ipLimit = checkRateLimit(`car-handoff:ip:${getClientIp(request)}`, 30, 60_000);
  const globalLimit = checkRateLimit("car-handoff:global", 1000, 60_000);
  if (!ipLimit.allowed || !globalLimit.allowed) {
    const retryAt = Math.max(!ipLimit.allowed ? ipLimit.resetAt : 0, !globalLimit.allowed ? globalLimit.resetAt : 0);
    return NextResponse.json({ error: "Too many car handoffs." }, {
      status: 429,
      headers: { "Retry-After": String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))) },
    });
  }
  const body = await readBoundedJsonBody(request, 2048).catch(() => null) as {
    resultId?: unknown; offerId?: unknown; sourcePage?: unknown; handoffId?: unknown; requestId?: unknown; operationalRequestId?: unknown; correlationProof?: unknown;
    resultHandoffAuthorization?: unknown; nativePackageStaging?: unknown;
  } | null;
  if (!body || !handoffTrackingId(body.handoffId)
    || typeof body.resultId !== "string" || typeof body.offerId !== "string"
    || !body.resultId || !body.offerId
    || body.resultId.length > 512 || body.offerId.length > 512) {
    return NextResponse.json({ error: "Invalid car offer." }, { status: 400 });
  }
  const operationalRequestId = native ? handoffTrackingId(body.operationalRequestId) : undefined;
  const nativePackageStaging = body.nativePackageStaging === true;
  if (nativePackageStaging && !allowsNativePackageStagingHandoff(request)) {
    return NextResponse.json({ error: "Package sandbox handoff is unavailable." }, { status: 403 });
  }
  if (productionSandboxHost() && body.resultId.startsWith("kayak-sandbox:")) return NextResponse.json({error:"Sandbox inventory is display-only."},{status:403});
  const cached = await getProviderResultWithContext<NormalizedCarResult>("car", body.resultId);
  const context = cached?.searchContext as { nativeHandoffSearch?: Partial<NativeCarHandoffSearch>; handoffSearchBinding?: unknown } | null | undefined;
  const binding = readStoredHandoffSearchBinding(context?.handoffSearchBinding);
  if (native && !binding) {
    if (!nativeSession?.nativePlatform || !operationalRequestId || body.correlationProof !== undefined || body.resultHandoffAuthorization !== undefined) {
      return NextResponse.json({ error: "Verified native search reference required." }, { status: 403 });
    }
    const provenance = context?.nativeHandoffSearch;
    if (!provenance || provenance.requestId !== operationalRequestId || provenance.sessionId !== nativeSession?.id
      || provenance.environment !== nativeSession?.environment) {
      return NextResponse.json({ error: "Car search provenance unavailable." }, { status: 409 });
    }
  }
  const car = cached?.result ?? (browser ? await getProviderResult<NormalizedCarResult>("car", body.resultId) : null);
  if (!car || car.id !== body.resultId || !Array.isArray(car.offers)) {
    return NextResponse.json({ error: "Car offer no longer available." }, { status: 410 });
  }
  if (nativePackageStaging && (binding?.packageComponent?.stage !== "car" ||
      (body.correlationProof === undefined && body.resultHandoffAuthorization === undefined) ||
      !nativePackageStagingCar(car).some(selected => selected.resultId === body.resultId && selected.rateId === body.offerId))) {
    return NextResponse.json({ error: "Package sandbox offer is unavailable." }, { status: 409 });
  }
  const offer = car.offers.find(item => item.id === body.offerId);
  if (!offer?.bookingUrl) {
    return NextResponse.json({ error: "Car offer not bookable." }, { status: 409 });
  }
  let destination: URL;
  try {
    const approved = car.inventorySource === "kayak-sandbox"
      ? sandboxBookingUrl(offer.bookingUrl)
      : offer.bookingUrl;
    if (!approved) throw new Error("Unavailable destination");
    destination = new URL(approved);
    if (destination.protocol !== "https:" || destination.username || destination.password) {
      throw new Error("Unsafe provider link");
    }
  } catch {
    return NextResponse.json({ error: "Unsafe provider link." }, { status: 409 });
  }

  const acceptedAt = Date.now();
  const expiresAt = cached?.expiresAt?.getTime();
  const generationId = car.inventorySource === "kayak-sandbox"
    ? handoffTrackingId(/^kayak-sandbox:([^:]+):/.exec(car.id)?.[1])
    : undefined;
  const selection = expiresAt === undefined ? undefined : {
    resultId: car.id, rateId: offer.id, expiresAt,
    ...(generationId ? { generation: { id: generationId } } : {}),
  };
  if (nativePackageStaging && (!generationId || expiresAt === undefined || expiresAt <= acceptedAt)) {
    return NextResponse.json({ error: "Package sandbox offer is unavailable." }, { status: 410 });
  }
  const recorded = await recordProviderHandoffActivity(request, {
    type: "car",
    provider: offer.bookingProviderName || offer.rentalCompanyName || car.rentalCompanyName || "Unknown provider",
    route: car.pickupLocation,
    price: offer.totalPrice,
    currency: offer.currency,
    destinationUrl: destination.href,
    sourcePage: native ? "/car-results" : typeof body.sourcePage === "string" ? body.sourcePage : undefined,
    resultId: car.id,
    ...(!native || binding || handoffTrackingId(body.requestId) === operationalRequestId ? { requestId: handoffTrackingId(body.requestId) } : {}),
    ...(operationalRequestId ? { operationalRequestId } : {}),
    ...(handoffTrackingId(body.handoffId) ? { handoffId: handoffTrackingId(body.handoffId) } : {}),
  }, undefined, { binding, proof: body.correlationProof, references: [body.requestId, body.operationalRequestId],
    resultHandoffAuthorization: body.resultHandoffAuthorization,
    authorizationScope: selection && generationId ? "search" : undefined,
    requestedAt, acceptedAt, selection, requireVerified: native && Boolean(binding), legacyExact: native && !binding,
    ...(nativePackageStaging ? { requireDurable: true } : {}) }, after);
  if (recorded === false) return NextResponse.json({ error: "Car search provenance unavailable." }, { status: 409 });
  if (native) return NextResponse.json({ accepted: true, ...(nativePackageStaging ? { url: destination.href } : {}) }, { headers: { "Cache-Control": "no-store" } });
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
