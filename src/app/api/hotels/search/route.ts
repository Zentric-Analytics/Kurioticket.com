import { isUnsupportedProviderSearch } from "@/services/travel/providerSearchOutcome";
import { withOperationalGuestDevice } from "@/lib/operationalGuestDeviceObservation";
import { withSearchDiagnosticContext } from "@/lib/search/diagnosticContext";
import { diagnosticSearchResponse } from "@/lib/search/diagnosticResponse";
import { withBotSearch } from "@/lib/botSecurity";
import { countHotelInventory } from "@/lib/hotels/hotelResultAccounting";
import { withProductionSandboxRequest, captureFinalSearchHistory, productionSandboxHost } from "@/lib/productionSandboxPolicy";
import { searchNetworkObservation } from "@/lib/searchNetworkObservation";
import { after, NextResponse } from "next/server";
import { attachOperationalSearchSession, prepareOperationalSearchSession, operationalSessionMetadata } from "@/lib/operationalSearchSession";
import { searchCrawlerMetadata } from "@/lib/searchCrawlerGate";
import { createHash } from "node:crypto";
import { getClientIp, checkRateLimit } from "@/lib/rate-limit";
import { toPublicHotel } from "@/lib/searchCache";
import { hotelSearchSchema } from "@/lib/validation";
import { classifyHotels } from "@/lib/travel/searchContract";
import { hotelSearchRecordedStatus } from "@/lib/hotelSearchRecordedStatus";
import { logProviderCall, logSearchHistory as persistSearchHistory } from "@/services/operationalActivityService";
import { trackAnalyticsEvent } from "@/services/analyticsService";
import {
  searchHotels,
  searchHotelsByProvider,
  type HotelProviderMode,
} from "@/services/travel/hotelAggregator";
import { isFeatureEnabled } from "@/lib/feature-controls/service";
import { resolveRequestActivityIdentity } from "@/services/requestActivityIdentity";
import { getKayakClientIp } from "@/lib/kayak-client-ip";
import { isKayakSandboxEnabled } from "@/services/travel/kayakSandbox";
import { resolveSearchRequestId } from "@/lib/search-journey";
import { returnedKayakHotelSnapshot, rememberHotelOperationalBinding, rememberHotelSnapshotHandoffOrigin, type HotelSnapshotHandoffOrigin } from "@/services/travel/hotelOperationalBinding";
import { createHandoffSearchBinding, handoffSearchHistoryMetadata, handoffSearchProof } from "@/services/handoffSearchBinding";
import { issueResultHandoffAuthorization } from "@/services/resultHandoffAuthorization";

export async function POST(request: Request) {
 return withBotSearch(request, async bot => {
 return withProductionSandboxRequest(request, async () => {
  const projectHistory=captureFinalSearchHistory("hotel");
  const logSearchHistory=(input:Parameters<typeof persistSearchHistory>[0])=>persistSearchHistory(projectHistory(withOperationalGuestDevice(request, input)));

  const crawler = bot?.crawler ?? null;
  const requestId = bot?.requestId ?? resolveSearchRequestId(request.headers.get("x-search-request-id"));
  if (!(await isFeatureEnabled("HOTEL_SEARCH_ENABLED"))) return NextResponse.json({ error: "Hotel search is temporarily unavailable.", code: "FEATURE_DISABLED", results: [], status: "unavailable", requestId }, { status: 503 });
  const ip = getClientIp(request);
  const rate = bot ? null : checkRateLimit(`hotel-search:${ip}`, 35, 60_000);
  if (rate && !rate.allowed) {
    return NextResponse.json({ error: "Too many searches. Please pause for a moment." }, { status: 429 });
  }

  const payload = await request.json();
  const requestedProvider =
    request.headers.get("x-hotel-provider-mode")?.trim() ||
    new URL(request.url).searchParams.get("provider");
  const providerMode: HotelProviderMode | null =
    requestedProvider === "kayak-sandbox" ? requestedProvider : null;
  if (requestedProvider && (!providerMode || bot)) {
    return NextResponse.json(
      { error: "Unsupported Hotel provider mode." },
      { status: 400 },
    );
  }
  if (providerMode === "kayak-sandbox" && !isKayakSandboxEnabled()) {
    return NextResponse.json(
      { error: "Hotel provider mode is unavailable." },
      { status: 404 },
    );
  }

  const rawDestinationId =
    payload && typeof payload === "object" && "destinationId" in payload
      ? String((payload as { destinationId?: unknown }).destinationId ?? "").trim()
      : "";
  const providerDestinationId =
    providerMode === "kayak-sandbox" && /^kplace:\d+$/.test(rawDestinationId)
      ? rawDestinationId
      : undefined;
  const validationPayload = providerDestinationId
    ? { ...(payload as Record<string, unknown>), destinationId: undefined }
    : payload;
  const parsed = hotelSearchSchema.safeParse(validationPayload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Search needs a little more detail.", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const search = providerDestinationId
    ? { ...parsed.data, destinationId: providerDestinationId }
    : parsed.data;
  // Display currency is analytics-only. KAYAK's hotel provider criteria
  // require USD and must not depend on the customer's display preference.
  const providerSearch = { ...search };
  delete providerSearch.currency;
  const searchStartedAt = Date.now();
  const operationalSession = crawler ? null : prepareOperationalSearchSession(request, searchStartedAt);
  const network = searchNetworkObservation(request, new Date(searchStartedAt));
  const recordedSearch = { ...search,
    ...(operationalSession ? operationalSessionMetadata(operationalSession.reference, request) : {}),
    ...searchCrawlerMetadata(crawler) };
  // Reuse the same identity result for the private binding and history write.
  let searchIdentity: ReturnType<typeof resolveRequestActivityIdentity> | undefined;
  const resolveSearchIdentity = () => searchIdentity ??= (crawler
    ? Promise.resolve({ userId: null, visitorId: null, applicationSource: "BOT" as const })
    : resolveRequestActivityIdentity(request, undefined, operationalSession));
  const eligibleSession = !productionSandboxHost() && operationalSession?.reference.environment === "staging" ? operationalSession : null;
  if (eligibleSession) void resolveSearchIdentity();
  let bindingAttempt: Promise<HotelSnapshotHandoffOrigin | undefined> | undefined;
  const bindSnapshot = eligibleSession ? (snapshot: string) => bindingAttempt ??= (async () => {
    const owner = await resolveSearchIdentity();
    const candidate = createHandoffSearchBinding({ requestId, originProduct: "hotel", identity: owner,
      session: eligibleSession, request, now: searchStartedAt });
    if (candidate) return rememberHotelSnapshotHandoffOrigin(snapshot, candidate, eligibleSession.reference);
    await rememberHotelOperationalBinding(snapshot, requestId, eligibleSession.reference, owner.userId);
  })() : undefined;

  const kayakContext = {
    requestId,
    trackId: operationalSession?.reference.id,
    clientIp: getKayakClientIp(request),
    userAgent: request.headers.get("user-agent") || undefined,
    signal: request.signal,
  };
  const botDenial = await bot?.reserve();
  if (botDenial) return botDenial;
  const aggregate = await withSearchDiagnosticContext("hotel", requestId, async () => providerMode
    ? await searchHotelsByProvider(providerSearch, providerMode, { kayak: kayakContext, requestId, signal: request.signal, defer: after, bindSnapshot })
    : await searchHotels(providerSearch, { kayak: kayakContext, defer: after, requestId, bindSnapshot, ...(bot ? { signal: request.signal } : {}) }), undefined, request);
  if (aggregate.unavailableMessage) {
    bot?.outcome("FAILED");
    after(async () => {
      try {
        const { userId, visitorId, ...application } = await resolveSearchIdentity();
        await Promise.all([
          logSearchHistory({ ...application, ...network,
            userId, visitorId, requestId, type: "HOTEL", destination: search.destination,
            checkIn: new Date(search.checkIn), checkOut: new Date(search.checkOut),
            query: { ...recordedSearch, hotelResultAccounting: countHotelInventory([]) }, resultCount: 0, latencyMs: aggregate.latencyMs, status: "FAILED",
          }),
          ...aggregate.providerStatuses.map((provider) =>
            logProviderCall({
              provider: provider.provider,
              service: "hotel-search",
              status:
                provider.status === "success" ? "SUCCESS" : provider.status === "skipped" ? "DISABLED" : "FAILED",
              latencyMs: provider.latencyMs,
              errorMessage: provider.error,
              metadata: { ...application, requestId },
            }),
          ),
        ]);
      } catch (error) { console.error("[hotel-search:logging]", error); }
    });

    return attachOperationalSearchSession(NextResponse.json(
      {
        error: "Hotel search is temporarily unavailable. Please try again.",
        results: [],
        status: "unavailable",
        source: providerMode || "kayak-sandbox",
        warnings: [],
        partial: false,
        requestId,
        warningCategory: deriveHotelWarningCategory(aggregate),
      },
      { status: 503 },
    ), operationalSession);
  }

  const publicResults = aggregate.results.map(toPublicHotel);
  const classified = classifyHotels(publicResults, aggregate.warnings, requestId);
  // Count only the inventory actually admitted to the public response.
  const returnedResults = classified.results;
  const hotelResultAccounting = countHotelInventory(returnedResults);
  // Server-side offer membership, independent of client memory/consent. Only
  // current staging KAYAK snapshots have this inventory identity contract.
  const operationalHotelSnapshotId = eligibleSession ? returnedKayakHotelSnapshot(returnedResults) : undefined;
  const binding = operationalHotelSnapshotId ? (await bindSnapshot?.(operationalHotelSnapshotId))?.binding : undefined;
  const publication = aggregate.hotelHandoffPublication;
  const authorization = publication && publication.snapshot === operationalHotelSnapshotId
    && publication.binding.bindingId === binding?.bindingId
    ? await issueResultHandoffAuthorization(binding, "search", publication.expiresAt, request) : {};
  console.info("[hotel-search-summary]", {
    requestId,
    searchFingerprint: createHash("sha256").update(JSON.stringify(providerSearch)).digest("hex"),
    offerCount: returnedResults.length,
    propertyCount: hotelResultAccounting?.propertyCount ?? null,
    latencyMs: aggregate.latencyMs,
    providers: aggregate.providerStatuses.map(provider => ({
      provider: provider.provider, status: provider.status, offerCount: provider.results.length,
      latencyMs: provider.latencyMs, error: sanitizeProviderError(provider.error),
    })),
  });
  const status = hotelSearchRecordedStatus(aggregate.providerStatuses, returnedResults.length);
  bot?.outcome(returnedResults.length === 0 && status === "SUCCESS" ? "EMPTY" : status);

  const publishedAt = new Date();
  after(async () => {
    const { userId, visitorId, ...application } = await resolveSearchIdentity();
    await Promise.all([
    logSearchHistory({ ...application, ...network,
      userId,
      visitorId,
      requestId,
      type: "HOTEL",
      destination: search.destination,
      checkIn: new Date(search.checkIn),
      checkOut: new Date(search.checkOut),
      query: { ...recordedSearch, hotelResultAccounting, ...handoffSearchHistoryMetadata(binding), ...(operationalHotelSnapshotId ? {
        operationalHotelSnapshotId, operationalHotelSnapshotOwner: userId ? "registered" : "guest",
      } : {}) },
      resultCount: returnedResults.length,
      latencyMs: aggregate.latencyMs,
      status,
      ...(userId && visitorId ? { savedResultPublication: {
        results: returnedResults.filter(result => !("sandboxDisplayOnly" in result && result.sandboxDisplayOnly === true)), publishedAt,
      } } : {}),
    }),
    ...(crawler || !visitorId ? [] : [trackAnalyticsEvent({ ...application,
      userId,
      visitorId,
      type: "SEARCH",
      name: "hotel_search",
      metadata: {
        destination: search.destination,
        resultCount: returnedResults.length,
      },
    })]),
    ...aggregate.providerStatuses.map((provider) =>
      logProviderCall({
        provider: provider.provider,
        service: "hotel-search",
        status:
          provider.status === "success" ? "SUCCESS" : provider.status === "skipped" ? "DISABLED" : "FAILED",
        latencyMs: provider.latencyMs,
        errorMessage: provider.error,
        metadata: { ...application, requestId },
      }),
    ),
    ]);
  });

  return attachOperationalSearchSession(diagnosticSearchResponse("hotel", requestId, {
    ...classified,
    ...handoffSearchProof(binding),
    ...authorization,
    source: providerMode || classified.source,
    warningCategory: deriveHotelWarningCategory(aggregate),
    latencyMs: aggregate.latencyMs,
  }, binding ? { headers: { "Cache-Control": "private, no-store" } } : undefined), operationalSession);

 });
 });
}

function sanitizeProviderError(error?: string) {
  if (!error) return undefined;
  if (error === "unsupported_destination") return "unsupported_destination";
  return "provider_unavailable";
}

function deriveHotelWarningCategory(
  aggregate: Pick<
    Awaited<ReturnType<typeof searchHotels>>,
    "providerStatuses" | "results"
  >,
) {
  if (!aggregate.results.length && isUnsupportedProviderSearch(aggregate.providerStatuses)) {
    return "unsupported_search";
  }
  if (aggregate.providerStatuses.some((provider) => provider.error === "unsupported_destination")) {
    return "unsupported_destination";
  }
  if (aggregate.results.length > 0) return undefined;
  if (aggregate.providerStatuses.some((provider) => provider.status === "failed")) return "provider_unavailable";
  return "no_results";
}
