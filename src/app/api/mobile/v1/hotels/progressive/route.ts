import { countHotelInventory } from "@/lib/hotels/hotelResultAccounting";
import { diagnosticSearchResponse } from "@/lib/search/diagnosticResponse";
import { withSearchDiagnosticContext } from "@/lib/search/diagnosticContext";
import { withOperationalGuestDevice } from "@/lib/operationalGuestDeviceObservation";
import { isProviderHotelResult } from "@/services/travel/hotelInventorySource";
import { searchHotelBatch, hotelSearchRequiresCanonicalResponse } from "@/services/travel/hotelAggregator";
import { productionSandboxHost } from "@/lib/productionSandboxPolicy";
import { POST as canonicalHotelSearch } from "@/app/api/hotels/search/route";
import { searchNetworkObservation } from "@/lib/searchNetworkObservation";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { after, NextResponse } from "next/server";
import { attachOperationalSearchSession, prepareOperationalSearchSession, operationalSessionMetadata } from "@/lib/operationalSearchSession";
import { resolveRequestActivityIdentity } from "@/services/requestActivityIdentity";
import { logProviderCall, logSearchHistory as persistSearchHistory } from "@/services/operationalActivityService";
import { trackAnalyticsEvent } from "@/services/analyticsService";
import { hotelSearchSchema } from "@/lib/validation";
import { getClientIp, checkRateLimit } from "@/lib/rate-limit";
import { getKayakClientIp } from "@/lib/kayak-client-ip";
import { isFeatureEnabled } from "@/lib/feature-controls/service";
import { isKayakSandboxEnabled, KayakError, type KayakHotelBatchCheckpoint } from "@/services/travel/kayakSandbox";
import { toPublicHotel } from "@/lib/searchCache";
import { classifyHotels } from "@/lib/travel/searchContract";
import type { HotelSearchParams } from "@/lib/types";
import { rememberHotelOperationalBinding, rememberHotelSnapshotHandoffOrigin, resolveProgressiveHotelOperationalBinding, returnedKayakHotelSnapshot, type HotelSnapshotHandoffOrigin } from "@/services/travel/hotelOperationalBinding";
import { createHandoffSearchBinding, handoffSearchHistoryMetadata, handoffSearchProof, type HandoffSearchBinding } from "@/services/handoffSearchBinding";
import { issueResultHandoffAuthorization } from "@/services/resultHandoffAuthorization";

export const runtime = "nodejs";
const MAX_CURSOR_BYTES = 16384;
const TTL_MS = 90_000;
type State = { search: HotelSearchParams; trackId: string; snapshot: string; checkpoint: KayakHotelBatchCheckpoint; expiresAt: number; issuedAt: number; startedAt: number; operationalBinding?: true; publicationBatch?: number; };

function signature(value: string, key: string) {
  return createHmac("sha256", key).update("android-hotel-progressive-v1:" + value).digest("base64url");
}
function encode(state: State, key: string) {
  const payload = Buffer.from(JSON.stringify(state)).toString("base64url");
  return payload + "." + signature(payload, key);
}
function decode(value: unknown, key: string): State | null {
  if (typeof value !== "string" || value.length > MAX_CURSOR_BYTES) return null;
  const parts = value.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = Buffer.from(signature(parts[0], key));
  const actual = Buffer.from(parts[1]);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const state = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as State;
    if (!state || Date.now() > state.expiresAt || Date.now() < state.issuedAt ||
        state.expiresAt - state.issuedAt !== TTL_MS || !Number.isSafeInteger(state.startedAt) ||
        state.startedAt > state.issuedAt || state.startedAt < state.issuedAt - 120_000 ||
        !/^[a-f0-9-]{36}$/.test(state.trackId) || !/^[a-f0-9-]{36}$/.test(state.snapshot) ||
        !state.checkpoint || !Number.isSafeInteger(state.checkpoint.nextPage) ||
        state.checkpoint.nextPage < 1 || state.checkpoint.nextPage > 199 ||
        !Number.isSafeInteger(state.checkpoint.total) ||
        state.checkpoint.total < 0 || state.checkpoint.total > 50_000 ||
        !Array.isArray(state.checkpoint.pageHashes) ||
        state.checkpoint.pageHashes.length !== state.checkpoint.nextPage ||
        state.checkpoint.pageHashes.some(x => typeof x !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(x)) ||
        (state.publicationBatch !== undefined && (!Number.isInteger(state.publicationBatch) || state.publicationBatch < 1 || state.publicationBatch > 199)) ||
        (state.operationalBinding !== undefined && state.operationalBinding !== true) ||
        !hotelSearchSchema.safeParse(state.search).success) return null;
    return state;
  } catch { return null; }
}

/** Native Android opt-in only: legacy web/iOS/full hotel search is untouched. */
export async function POST(request: Request) {
  const logSearchHistory = (input: Parameters<typeof persistSearchHistory>[0]) => persistSearchHistory(withOperationalGuestDevice(request, input));
  if (productionSandboxHost()) {
    const payload=await request.json().catch(()=>null);
    if(!payload?.search || typeof payload.search !== "object" || payload.cursor) return Response.json({results:[],status:"unavailable",error:"Start a new display-only search."},{status:410,headers:{"Cache-Control":"no-store"}});
    const headers=new Headers(request.headers);headers.delete("content-length");
    return canonicalHotelSearch(new Request(request.url,{method:"POST",headers,body:JSON.stringify(payload.search),signal:request.signal}));
  }
  if (request.headers.get("x-mobile-platform") !== "android")
    return NextResponse.json({ error: "Unsupported platform." }, { status: 404 });
  if(hotelSearchRequiresCanonicalResponse()) {
    const payload=await request.clone().json().catch(()=>null);
    if(payload?.search && typeof payload.search === "object" && !Array.isArray(payload.search) && !payload.cursor) {
      const headers=new Headers(request.headers);headers.delete("content-length");
      return canonicalHotelSearch(new Request(request.url,{method:"POST",headers,body:JSON.stringify(payload.search),signal:request.signal}));
    }
  }
  if (!(await isFeatureEnabled("HOTEL_SEARCH_ENABLED")) || !isKayakSandboxEnabled())
    return NextResponse.json({ error: "Hotel search is temporarily unavailable." }, { status: 503 });
  const ip = getClientIp(request);
  if (!checkRateLimit("android-hotel-progressive:" + ip, 30, 60_000).allowed)
    return NextResponse.json({ error: "Please slow down." }, { status: 429 });
  const key = process.env.KAYAK_SANDBOX_API_KEY!;
  let input: { search?: unknown; cursor?: unknown };
  try { input = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  const continued = input.cursor !== undefined;
  const state = continued ? decode(input.cursor, key) : null;
  if (continued && !state) return NextResponse.json({ error: "This hotel search expired. Search again." }, { status: 400 });
  const parsed = state ? { success: true as const, data: state.search } : hotelSearchSchema.safeParse(input.search);
  if (!parsed.success) return NextResponse.json({ error: "Invalid hotel search." }, { status: 400 });
  const search = parsed.data;
  const receivedAt = Date.now();
  const operationalSession = prepareOperationalSearchSession(request, receivedAt);
  const startedAt = state?.startedAt ?? receivedAt;
  const trackId = state?.trackId ?? randomUUID();
  const snapshot = state?.snapshot ?? randomUUID();
  let searchIdentity: ReturnType<typeof resolveRequestActivityIdentity> | undefined;
  const resolveSearchIdentity = () => searchIdentity ??= resolveRequestActivityIdentity(request, undefined, operationalSession);
  let operationalHotelSnapshotId: string | undefined;
  let handoffSearchBinding: HandoffSearchBinding | undefined;
  let continuationOrigin: HotelSnapshotHandoffOrigin | undefined;
  if (state?.operationalBinding && operationalSession?.reference.environment === "staging") {
    const owner = await resolveSearchIdentity();
    const current = await resolveProgressiveHotelOperationalBinding(snapshot, operationalSession.reference, owner.userId);
    if (current?.requestId === trackId) {
      operationalHotelSnapshotId = snapshot;
      handoffSearchBinding = current.handoffSearchBinding;
      if (handoffSearchBinding) continuationOrigin = { binding: handoffSearchBinding, legacyExpiresAt: current.expiresAt };
    }
  }
  // Do not let a replay mutate the original snapshot or its history. Older
  // unbound cursors still follow the legacy path, without a new binding.
  if (state?.operationalBinding && operationalHotelSnapshotId !== snapshot) {
    return NextResponse.json({ error: "This hotel search expired. Search again." }, { status: 400 });
  }
  const eligibleFirstSession = !continued && operationalSession?.reference.environment === "staging" ? operationalSession : null;
  let initialBindingAttempt: Promise<{ bound: boolean; origin?: HotelSnapshotHandoffOrigin }> | undefined;
  const bindInitialSnapshot = eligibleFirstSession ? (progressive: boolean) => initialBindingAttempt ??= (async () => {
    const owner = await resolveSearchIdentity();
    const candidate = createHandoffSearchBinding({ requestId: trackId, originProduct: "hotel", identity: owner,
      session: eligibleFirstSession, request, now: receivedAt });
    if (candidate) {
      const origin = await rememberHotelSnapshotHandoffOrigin(snapshot, candidate, eligibleFirstSession.reference, progressive);
      return { bound: Boolean(origin), origin };
    }
    const bound = await rememberHotelOperationalBinding(snapshot, trackId, eligibleFirstSession.reference, owner.userId);
    return { bound };
  })() : undefined;
  const network = {
    ...searchNetworkObservation(request, new Date(receivedAt)),
    ...(state ? { progressiveContinuationStartedAt: startedAt } : {}),
  };
  const recordedSearch = (userId: string | null) => ({ ...search,
    ...(operationalSession ? operationalSessionMetadata(operationalSession.reference, request) : {}),
    ...handoffSearchHistoryMetadata(handoffSearchBinding),
    ...(operationalHotelSnapshotId ? { operationalHotelSnapshotId, operationalHotelSnapshotOwner: userId ? "registered" : "guest" } : {}),
  });
  try {
    const outcome = await withSearchDiagnosticContext("hotel", trackId, () => searchHotelBatch(search, {
      clientIp: getKayakClientIp(request), userAgent: request.headers.get("user-agent") ?? undefined, trackId, requestId: trackId, signal: request.signal,
    }, snapshot, state?.checkpoint, {
      defer: process.env.HOTEL_DEFER_INDIVIDUAL_WRITES === "true" ? after : undefined,
      bindSnapshot: async (publishedSnapshot, progressive) => publishedSnapshot === snapshot
        ? continuationOrigin ?? (await bindInitialSnapshot?.(progressive))?.origin : undefined,
    }), request.headers.get("x-search-request-id") ?? undefined, request);
    if (!outcome.supported) {
      after(async () => {
        const { userId, visitorId, ...application } = await resolveSearchIdentity();
        await Promise.all([
          logSearchHistory({ ...application, ...network, userId, visitorId, requestId: trackId, progressive: true, type: "HOTEL", destination: search.destination,
            checkIn: new Date(search.checkIn), checkOut: new Date(search.checkOut),
            query: { ...recordedSearch(userId), hotelResultAccounting: countHotelInventory([]) }, resultCount: 0, latencyMs: Date.now() - startedAt, status: "FAILED" }),
          ...(visitorId ? [trackAnalyticsEvent({ ...application, userId, visitorId, type: "SEARCH",
            name: "hotel_search", metadata: { destination: search.destination, resultCount: 0, progressive: true, unsupported: true, trackId } })] : []),
          logProviderCall({ provider: "KAYAK sandbox", service: "hotel-search", status: "DISABLED",
            latencyMs: Date.now() - startedAt, errorMessage: "unsupported_search",
            metadata: { ...application, progressive: true, trackId } }),
        ]);
      });
      const locationCode = "reasonCode" in outcome &&
        (outcome.reasonCode === "LOCATION_RESOLUTION_FAILED" || outcome.reasonCode === "UNSUPPORTED_LOCATION")
        ? outcome.reasonCode : undefined;
      return attachOperationalSearchSession(NextResponse.json({
        error: locationCode === "LOCATION_RESOLUTION_FAILED"
          ? "Choose the destination again from the suggestions, then search. Your dates and guests can stay the same."
          : "These hotel search options aren't supported. Please change your search.",
        ...(locationCode ? { code: locationCode } : {}),
        warningCategory: "unsupported_search", status: "unavailable", results: [],
      }, { status: 422 }), operationalSession);
    }
    const {batch,results,cumulative}=outcome;
    // Only the first page may establish this binding. A continuation must
    // never reassign it to another session or renew its expiry.
    if (bindInitialSnapshot && (returnedKayakHotelSnapshot(cumulative) === snapshot || (!cumulative.length && batch.checkpoint))) {
      const initial = await bindInitialSnapshot(Boolean(batch.checkpoint));
      handoffSearchBinding = initial.origin?.binding;
      // A single page still has durable snapshot history if short-lived binding is unavailable.
      if (initial.bound || !batch.checkpoint) operationalHotelSnapshotId = snapshot;
    }
    const publication = outcome.hotelHandoffPublication;
    const authorization = publication && publication.snapshot === operationalHotelSnapshotId
      && publication.binding.bindingId === handoffSearchBinding?.bindingId
      ? await issueResultHandoffAuthorization(handoffSearchBinding, "search", publication.expiresAt, request) : {};
    const classified = classifyHotels(results.map(toPublicHotel), [], trackId);
    // Match the canonical classifier's inventory admission rule for all pages.
    const returnedCumulative = cumulative.filter(isProviderHotelResult);
    const hotelResultAccounting = countHotelInventory(returnedCumulative);
    const now = Date.now();
    const publicationBatch = state ? state.publicationBatch : 0;
    const publishedAt = new Date(now);
    const nextCursor = batch.checkpoint ? encode({
      search, trackId, snapshot, checkpoint: batch.checkpoint,
      startedAt, issuedAt: now, expiresAt: now + TTL_MS,
      ...(publicationBatch === undefined || publicationBatch >= 199 ? {} : { publicationBatch: publicationBatch + 1 }),
      ...(state?.operationalBinding || operationalHotelSnapshotId ? { operationalBinding: true as const } : {}),
    }, key) : null;
    after(async () => {
      const { userId, visitorId, ...application } = await resolveSearchIdentity();
      // Persist each displayed batch under the signed cursor's stable request ID.
      // Early result/offer events can then resolve ownership before the last page.
      await logSearchHistory({ ...application, ...network, userId, visitorId, requestId: trackId, progressive: true,
        completed: nextCursor === null, type: "HOTEL", destination: search.destination,
        checkIn: new Date(search.checkIn), checkOut: new Date(search.checkOut),
        query: { ...recordedSearch(userId), hotelResultAccounting }, resultCount: returnedCumulative.length, latencyMs: Date.now() - startedAt,
        ...(publicationBatch !== undefined && userId && visitorId ? { savedResultPublication: {
          results: classified.results.filter(result => !("sandboxDisplayOnly" in result && result.sandboxDisplayOnly === true)),
          publishedAt, generation: snapshot, batchIndex: publicationBatch,
        } } : {}),
        status: nextCursor ? "PARTIAL" : "SUCCESS" });
      if (!nextCursor) {
        await Promise.all([
          ...(visitorId ? [trackAnalyticsEvent({ ...application, userId, visitorId, type: "SEARCH",
            name: "hotel_search", metadata: { destination: search.destination, resultCount: returnedCumulative.length, progressive: true, trackId } })] : []),
          logProviderCall({ provider: "KAYAK sandbox", service: "hotel-search", status: "SUCCESS",
            latencyMs: Date.now() - startedAt, metadata: { ...application, progressive: true, trackId, resultCount: returnedCumulative.length } }),
        ]);
      }
    });
    return attachOperationalSearchSession(diagnosticSearchResponse("hotel", trackId, { ...classified,
      ...handoffSearchProof(handoffSearchBinding), ...authorization, nextCursor, progressive: true,
      completed: nextCursor === null, receivedCount: results.length,
      providerRowsSeen: batch.providerRows, estimatedTotal: batch.checkpoint?.total ?? batch.providerRows,
    }, handoffSearchBinding ? { headers: { "Cache-Control": "private, no-store" } } : undefined), operationalSession);
  } catch (error) {
    const unavailable = error instanceof KayakError ? error.code : "unavailable";
    after(async () => {
      const { userId, visitorId, ...application } = await resolveSearchIdentity();
      await Promise.all([
        logSearchHistory({ ...application, ...network, userId, visitorId, requestId: trackId, progressive: true, type: "HOTEL", destination: search.destination,
          checkIn: new Date(search.checkIn), checkOut: new Date(search.checkOut),
          query: { ...recordedSearch(userId), hotelResultAccounting: countHotelInventory([]) }, resultCount: 0, latencyMs: Date.now() - startedAt, status: "FAILED" }),
        ...(visitorId ? [trackAnalyticsEvent({ ...application, userId, visitorId, type: "SEARCH",
          name: "hotel_search", metadata: { destination: search.destination, resultCount: 0, progressive: true, failed: true, trackId } })] : []),
        logProviderCall({ provider: "KAYAK sandbox", service: "hotel-search",
          status: "FAILED", latencyMs: Date.now() - startedAt, errorMessage: unavailable,
          metadata: { ...application, progressive: true, trackId } }),
      ]);
    });
    return attachOperationalSearchSession(NextResponse.json({ error: "Hotel search is temporarily unavailable. Please try again.", status: "unavailable", results: [] }, { status: 503 }), operationalSession);
  }
}
