import { packageSearchStatus, readPackageComponents } from "@/lib/deals/packageSearchRecord";
import type { PackageHistoryContinuity } from "@/lib/deals/packageContinuity";
import type { HandoffSearchBinding } from "@/services/handoffSearchBinding";
import { advanceHotelResultAccounting } from "@/lib/hotels/hotelResultAccounting";
import type { Prisma, PrismaClient, SearchHistory } from "@/generated/prisma/client";
import { getOptionalPrisma } from "@/lib/prisma";
import {
  clientJourneyDecisionTypes,
  clientJourneyEventTypes,
  getJourneyActivityCutoff,
  isFlightDetailsRouteOpening,
  journeyDecisionSourceProduct,
  journeyEventKey,
  safeJourneySearchEditFields,
  type ClientJourneyEventType,
  type JourneyEventReceipt,
  type JourneyFilterGroup,
  type JourneySortMode,
  type JourneySortChoice,
  type JourneyFilterSelection,
  type JourneyObservedResult,
  type JourneySearchEditField,
} from "@/lib/search-journey";
import { getPublicEnvironment, withEnvironmentMetadata } from "@/lib/stagingSafety";
import { lockConsentedVisitor } from "@/services/visitorActivityIdentity";
import { drainPendingSavedInteractions } from "@/services/savedActivityCorrelationService";
import { drainPendingPriceAlertActivity } from "@/services/priceAlertJourneyLinkService";
import { applicationMetadata, type ApplicationAttribution } from "@/lib/application-source";
import { publicVisitorIp } from "@/lib/geo/ipinfo";
import {
  hasPackageStageLocationCapture, recordedPackageStageLocation, recordedSearchLocation, recordedSearchNetwork,
  searchNetworkMetadata, withPackageStageLocation, type PackageStageLocationCapture,
} from "@/lib/searchNetworkObservation";
import { resolveNetworkLocation, type NetworkLocationEvidence } from "@/lib/networkLocationResolution";
import { recordNetworkLocationAvailability } from "@/lib/networkLocationDiagnostics";
import { safeJourneyFilterSelections } from "@/lib/journeyFilterEvidence";
import { customerPageProvenance, optionalAnalyticsPurpose, type customerObservedPlatform } from "@/lib/activityTrackingContract";
import { customerJourneySourcePath, type PageViewTransport } from "@/lib/pageViewCatalog";
import { createActivityDiagnostics, type ActivityDiagnostic } from "@/shared/activityDiagnostics";
import { writeSavedSearchResultPublication, type SavedResultPublication } from "@/services/savedSearchResultPublication";

export { clientJourneyEventTypes, journeyEventKey, type ClientJourneyEventType };
export type SearchJourneyDatabase = Pick<PrismaClient, "$transaction">;
const diagnoseJourneyStore = createActivityDiagnostics("journey_store");

type JourneyEventType = ClientJourneyEventType | "SEARCH_COMPLETED" | "PROVIDER_HANDOFF_STARTED";
export type JourneyEventInput = {
  visitorId?: string | null;
  userId?: string | null;
  type: JourneyEventType;
  eventKey: string;
  product?: "FLIGHT" | "HOTEL" | "CAR" | "PACKAGE";
  provider?: string | null;
  searchHistoryId?: string | null;
  redirectLogId?: string | null;
  metadata?: Record<string, unknown>;
};
export type ClientJourneyEventInput = ApplicationAttribution & {
  visitorId?: string | null;
  userId?: string | null;
  eventId: string;
  type: ClientJourneyEventType;
  requestId: string;
  provider?: string;
  sourcePage?: string;
  sourceTransport?: PageViewTransport;
  /** A committed Flight route. Any observed quote came from its results card. */
  flightDetailsRouteOpened?: true;
  platform?: ReturnType<typeof customerObservedPlatform>;
  /** Canonical offer reference from the validated search response. Not an arbitrary URL. */
  offerId?: string;
  filterGroup?: JourneyFilterGroup;
  sortMode?: JourneySortMode;
  sortChoice?: JourneySortChoice;
  filterSelections?: JourneyFilterSelection[];
  editFields?: JourneySearchEditField[];
  observedResult?: JourneyObservedResult;
};
export type SearchHistoryInput = ApplicationAttribution & {
  userId?: string | null;
  visitorId?: string | null;
  requestId?: string | null;
  type: "FLIGHT" | "HOTEL" | "CAR" | "PACKAGE";
  origin?: string | null;
  destination?: string | null;
  checkIn?: Date | null;
  checkOut?: Date | null;
  query: Record<string, unknown>;
  searchNetworkEvidence?: NetworkLocationEvidence;
  searchNetworkWebPlatform?: "desktop" | "mobile";
  packageStageLocation?: PackageStageLocationCapture;
  /** Start time from the signed cursor. Continuations cannot supply initial location. */
  progressiveContinuationStartedAt?: number;
  resultCount: number;
  latencyMs: number;
  status: "SUCCESS" | "PARTIAL" | "FAILED";
  /** Package accounting does not create new anonymous operational histories. */
  requiresActivityOwner?: boolean;
  countAsSearch?: false;
  /** Private request scope backed by the counted Package write's receipt. */
  packageComponent?: NonNullable<HandoffSearchBinding["packageComponent"]> & { parentSearchHistoryId: string };
  packageContinuity?: PackageHistoryContinuity;
  progressive?: boolean;
  completed?: boolean;
  savedResultPublication?: SavedResultPublication;
};

/** Keep optional evidence off the response and outside the operational history
 * transaction. Serialize accepted pages on the original history request. */
async function publishSavedResults(
  db: SearchJourneyDatabase, history: SearchHistory, input: SearchHistoryInput, initial: boolean, clock: () => Date,
) {
  const { id: searchHistoryId, requestId, type: product, userId, visitorId } = history;
  const publication = input.savedResultPublication;
  if (!publication || !requestId || !userId || !visitorId || !history.countAsSearch || product === "PACKAGE"
    || userId !== input.userId || visitorId !== input.visitorId || input.status === "FAILED"
    || Boolean(publication.generation) !== Boolean(input.progressive)) return false;
  const environment = getPublicEnvironment();
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('search-history-request'), hashtext(${requestId}))`;
    if (!await lockConsentedVisitor(tx, visitorId, userId, { requireExclusiveLink: true })) return false;
    const canonical = await tx.searchHistory.findUnique({ where: { id: searchHistoryId }, select: {
      requestId: true, userId: true, visitorId: true, type: true, status: true, countAsSearch: true, query: true,
    } });
    if (!canonical || canonical.userId !== userId || canonical.visitorId !== visitorId || canonical.type !== product
      || canonical.requestId !== requestId || canonical.status === "FAILED" || !canonical.countAsSearch
      || !canonical.query || typeof canonical.query !== "object" || Array.isArray(canonical.query)
      || canonical.query.environment !== environment) return false;
    // A snapshot already verified by the existing writer may initialize the
    // same optional generation while its first callback is still in flight.
    const sameSnapshot = publication.generation !== undefined && canonical.query.operationalHotelSnapshotId === publication.generation
      && input.query.operationalHotelSnapshotId === publication.generation;
    return writeSavedSearchResultPublication(tx, { searchHistoryId, requestId, product, environment, userId, visitorId },
      publication, { initialize: initial || sameSnapshot, completed: input.completed !== false, now: clock() });
  }, { maxWait: 400, timeout: 1_500 }).catch(() => false);
}

function matchesPackageContinuitySource(proof: PackageHistoryContinuity, source: unknown, originalSessionId: unknown) {
  if (!proof.native) return source === "WEB";
  return source === (proof.native.platform === "ios" ? "IOS" : "ANDROID") &&
    originalSessionId === proof.native.originalSessionId;
}

function matchesPackageContinuity(
  parent: { requestId: string | null; userId: string | null }, query: Prisma.JsonObject,
  input: SearchHistoryInput, userId: string | null, now: number,
) {
  const proof = input.packageContinuity;
  return proof?.verified === true && proof.verifiedAt <= now && proof.verifiedAt < proof.expiresAt &&
    proof.parentRequestId === parent.requestId && parent.userId === userId &&
    query.applicationSource === input.applicationSource && matchesPackageContinuitySource(proof, input.applicationSource, query.operationalSessionId) &&
    query.environment === getPublicEnvironment() &&
    query.packageScope === "staged" && query.packageOwnerKind === (userId ? "registered" : "guest") &&
    query.packageContinuityAnchor === proof.anchor && query.packageContinuityExpiresAt === proof.expiresAt;
}

async function verifiedPackageComponent(tx: Prisma.TransactionClient, input: SearchHistoryInput, userId: string | null, now: number) {
  const component = input.packageComponent;
  const sessionId = input.query.operationalSessionId;
  const source = input.applicationSource;
  if (!component || input.countAsSearch !== false || input.type !== component.stage.toUpperCase() ||
      !input.requestId || input.requestId === component.parentRequestId || typeof input.query.handoffBindingId !== "string" ||
      typeof sessionId !== "string" || !sessionId || (source !== "WEB" && source !== "IOS" && source !== "ANDROID")) return;

  const parent = await tx.searchHistory.findUnique({ where: { id: component.parentSearchHistoryId } });
  if (!parent || parent.type !== "PACKAGE" || !parent.countAsSearch || parent.requestId !== component.parentRequestId ||
      parent.userId !== userId || !parent.query || typeof parent.query !== "object" || Array.isArray(parent.query)) return;
  const query = parent.query;
  if (query.environment !== getPublicEnvironment() || query.applicationSource !== source || query.packageScope !== "staged" ||
      query.packageOwnerKind !== (userId ? "registered" : "guest") ||
      (query.operationalSessionId !== sessionId && !matchesPackageContinuity(parent, query, input, userId, now)) ||
      !readPackageComponents(query.packageComponents).some(part => part.product === component.stage)) return;

  // The parent's latest component request may advance on retry. Each accepted
  // child retains its own parent and stage without rewriting earlier children.
  return { parentRequestId: component.parentRequestId, parentSearchHistoryId: component.parentSearchHistoryId, stage: component.stage };
}

function matchesPackageActivitySource(
  search: Pick<SearchHistory, "type" | "countAsSearch">,
  query: Prisma.JsonObject,
  sourcePage: string | undefined,
  type: ClientJourneyEventType,
) {
  const nativeResults = sourcePage === "/package-results";
  const webResults = sourcePage === "/packages/results";
  if (search.type === "PACKAGE") return search.countAsSearch && type === "RESULTS_VIEWED" && (nativeResults || webResults);

  const guided = sourcePage?.startsWith("/packages/journey/");
  if (!guided && !nativeResults) return search.countAsSearch && !webResults;
  if (guided && (journeyDecisionSourceProduct(sourcePage) !== search.type || query.applicationSource !== "WEB")) return false;
  if (nativeResults && (type !== "OFFER_SELECTED" || (query.applicationSource !== "IOS" && query.applicationSource !== "ANDROID"))) return false;

  // Only the verified child writer supplies this durable lineage. The current
  // Package stage pointer may advance when another search of that stage runs.
  const component = query.packageComponent;
  return !search.countAsSearch && component !== null && typeof component === "object" && !Array.isArray(component)
    && component.stage === search.type.toLowerCase()
    && typeof component.parentRequestId === "string" && typeof component.parentSearchHistoryId === "string";
}

/** The observation can only complete the exact accepted search or stage. */
async function enrichRecordedSearchLocation(
  db: SearchJourneyDatabase,
  history: SearchHistory,
  evidence: NetworkLocationEvidence,
  resolve: (evidence: NetworkLocationEvidence) => ReturnType<typeof resolveNetworkLocation>,
  searchAccepted: boolean,
  stage?: PackageStageLocationCapture,
  platform?: string | null,
) {
  if (!evidence.publicIp || (!searchAccepted && !stage)) return;
  try {
    const observation = await resolve(evidence);
    if (!observation?.resolvedAt || observation.observedAt !== evidence.observedAt) return;
    if (evidence.observation && observation.countryCode !== evidence.observation.countryCode) return;
    const written = await db.$transaction(async tx => {
      // The query also holds the cumulative hotel counts. Share the existing
      // search request lock so enrichment cannot overwrite a newer batch.
      if (history.requestId) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('search-history-request'), hashtext(${history.requestId}))`;
      const current = await tx.searchHistory.findUnique({
        where: { id: history.id },
        select: { userId: true, visitorId: true, query: true },
      });
      if (!current || current.userId !== history.userId || current.visitorId !== history.visitorId ||
          !current.query || typeof current.query !== "object" || Array.isArray(current.query) ||
          current.query.environment !== getPublicEnvironment()) return;
      const currentNetwork = recordedSearchNetwork(current.query);
      const currentLocation = recordedSearchLocation(current.query);
      const enriched = { ...evidence, observation };
      let query: Record<string, unknown> = current.query;
      if (searchAccepted && !currentLocation?.resolvedAt &&
          currentLocation?.observedAt === evidence.observation?.observedAt &&
          currentNetwork.ipAddress === (history.countAsSearch ? evidence.publicIp : null) &&
          currentNetwork.countryCode === (evidence.observation?.countryCode ?? null)) {
        query = { ...query, ...searchNetworkMetadata(enriched, history.countAsSearch) };
      }
      if (stage && hasPackageStageLocationCapture(current.query, stage) && !recordedPackageStageLocation(current.query, stage.product)?.resolvedAt) {
        query = withPackageStageLocation(query, stage, enriched);
      }
      if (query === current.query) return;
      await tx.searchHistory.update({
        where: { id: history.id },
        data: { query: query as Prisma.InputJsonValue },
      });
      return true;
    }, { maxWait: 500, timeout: 1_000 });
    recordNetworkLocationAvailability("search", platform, observation, written ? "observed" : "write-conflict");
  } catch {
    // Search history was already committed. Keep any verified partial observation.
  }
}

/**
 * Only a later, server-attributed native guest search can justify a bounded
 * correction to one earlier unknown search on the exact same signed operational
 * session. This is transport correlation, NOT device attestation or user identity.
 */
export function verifiedNativeGuestSessionEvidence(input: Pick<SearchHistoryInput, "userId" | "visitorId" | "applicationSource" | "query" | "searchNetworkEvidence">,
  environment: string = getPublicEnvironment()) {
  if (environment !== "staging" || input.userId || input.visitorId
    || (input.applicationSource !== "ANDROID" && input.applicationSource !== "IOS")) return null;
  const sessionId = input.query.operationalSessionId;
  const expiryMs = input.query.operationalSessionExpiresAtMs;
  const ipAddress = input.searchNetworkEvidence ? publicVisitorIp(input.searchNetworkEvidence.publicIp)
    : recordedSearchNetwork(input.query).ipAddress;
  if (typeof sessionId !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)
    || typeof expiryMs !== "number" || !Number.isSafeInteger(expiryMs)
    || !ipAddress) return null;
  return { source: input.applicationSource, sessionId, expiryMs, ipAddress };
}

/**
 * An Android progressive hotel search can initially be written as UNKNOWN and
 * later continue under the same request ID with verified signed continuity.
 * Keep original owner/network/search evidence; upgrade the *source only*.
 */
export function promoteSameProgressiveNativeSource(
  original: Record<string, unknown>, input: SearchHistoryInput, environment: string = getPublicEnvironment(),
) {
  const evidence = verifiedNativeGuestSessionEvidence(input, environment);
  if (!evidence || original.environment !== "staging" || original.applicationSource !== "UNKNOWN"
    || original.operationalSessionId !== evidence.sessionId
    || original.operationalSessionExpiresAtMs !== evidence.expiryMs
    || recordedSearchNetwork(original).ipAddress !== evidence.ipAddress
    || original.historicalSearchReconciliation !== undefined) return original;
  return { ...original, applicationSource: evidence.source,
    historicalSearchReconciliation: {
      version: "native-progressive-signed-continuity-v1",
      originalApplicationSource: "UNKNOWN",
      sourceEvidence: "SAME_REQUEST_LATER_SERVER_ATTRIBUTED_SIGNED_NATIVE_SESSION",
      attributionConfidence: "CORRELATED_NOT_DEVICE_ATTESTED",
      countingRule: "SAME_SEARCH_REQUEST_ID_NO_ADDITIONAL_ROWS",
    },
  };
}

async function reconcileEarlierNativeGuestSource(db: SearchJourneyDatabase, history: { id: string; requestId: string | null },
  input: SearchHistoryInput) {
  const evidence = verifiedNativeGuestSessionEvidence(input);
  if (!history.requestId || !evidence) return;
  const { source, sessionId, expiryMs, ipAddress } = evidence;
  try {
    // The canonical search has already committed. Never block, duplicate or
    // change a search outcome if this optional reconciliation is unavailable.
    const changed = await db.$transaction(tx => tx.$executeRaw`
      WITH verified AS (
        SELECT s.id, s."createdAt"
        FROM "SearchHistory" s
        WHERE s.id = ${history.id} AND s."requestId" = ${history.requestId}
          AND s."userId" IS NULL AND s."visitorId" IS NULL
          AND s.query->>'environment' = 'staging'
          AND s.query->>'applicationSource' = ${source}
          AND s.query->>'operationalSessionId' = ${sessionId}
          AND s.query->>'operationalSessionExpiresAtMs' = ${String(expiryMs)}
          AND s.query->'searchNetwork'->>'ipAddress' = ${ipAddress}
          AND s."createdAt" < to_timestamp(${expiryMs}::double precision / 1000.0)
      ),
      eligible AS (
        SELECT earlier.id
        FROM "SearchHistory" earlier
        JOIN verified v ON TRUE
        WHERE earlier."userId" IS NULL AND earlier."visitorId" IS NULL
          AND earlier."countAsSearch" = TRUE
          AND earlier."type" <> 'PACKAGE'
          AND earlier.query->>'environment' = 'staging'
          AND earlier.query->>'applicationSource' = 'UNKNOWN'
          AND earlier.query->>'operationalSessionId' = ${sessionId}
          AND earlier.query->>'operationalSessionExpiresAtMs' = ${String(expiryMs)}
          AND earlier.query->'searchNetwork'->>'ipAddress' = ${ipAddress}
          AND NOT (earlier.query ? 'historicalSearchReconciliation')
          AND earlier."createdAt" < v."createdAt"
          AND earlier."createdAt" >= v."createdAt" - INTERVAL '30 minutes'
          AND earlier."createdAt" >= to_timestamp(${expiryMs}::double precision / 1000.0)
            - INTERVAL '30 minutes' - INTERVAL '2 seconds'
          AND NOT EXISTS (
            SELECT 1 FROM "SearchHistory" other
            WHERE other."createdAt" >= v."createdAt" - INTERVAL '30 minutes'
              AND other."createdAt" <= v."createdAt"
              AND other.query->>'environment' = 'staging'
              AND other.query->>'operationalSessionId' = ${sessionId}
              AND other.query->>'applicationSource' IN ('WEB', 'IOS', 'ANDROID', 'BOT')
              AND other.query->>'applicationSource' <> ${source}
          )
      )
      UPDATE "SearchHistory" earlier
      SET query = jsonb_set(earlier.query, '{applicationSource}', to_jsonb(${source}::text), true)
        || jsonb_build_object('historicalSearchReconciliation', jsonb_build_object(
          'version', 'native-guest-signed-continuity-v1',
          'originalApplicationSource', 'UNKNOWN',
          'sourceEvidence', 'SAME_SERVER_ISSUED_SESSION_EXPIRY_AND_TRUSTED_INGRESS_IP',
          'verifiedLaterSearchId', ${history.id},
          'attributionConfidence', 'CORRELATED_NOT_DEVICE_ATTESTED',
          'countingRule', 'NO_SEARCH_ROWS_OR_COUNTS_CHANGED'
        ))
      WHERE earlier.id = (SELECT id FROM eligible WHERE (SELECT COUNT(*) FROM eligible) = 1)
        AND earlier.query->>'applicationSource' = 'UNKNOWN'
    `);
    if (changed === 1) console.info("[search:platform-reconciliation] one earlier native guest search was reconciled");
  } catch {
    // Best-effort evidence maintenance must never reject a provider search.
  }
}

type OwnedActivity = { visitorId: string | null; userId: string | null };
function ownsActivity(activity: OwnedActivity, visitorId: string, userId: string | null) {
  return activity.visitorId === visitorId && (!activity.userId || activity.userId === userId);
}

async function appendEvent(tx: Prisma.TransactionClient, input: JourneyEventInput & { visitorId: string }, now: Date) {
  const existing = await tx.journeyEvent.findUnique({
    where: { eventKey: input.eventKey },
    select: { journeyId: true, type: true, searchHistoryId: true, redirectLogId: true, provider: true, metadata: true, journey: { select: { visitorId: true } } },
  });
  if (existing) {
    // A reused key is an acknowledgement only for the same owner and activity;
    // retries must never extend a session or touch another visitor's journey.
    if (existing.journey.visitorId !== input.visitorId || existing.type !== input.type
      || existing.redirectLogId !== (input.redirectLogId ?? null)
      || existing.provider !== (input.provider ?? null)) return null;
    if (input.metadata?.recordPurpose === optionalAnalyticsPurpose && existing.metadata
      && typeof existing.metadata === "object" && !Array.isArray(existing.metadata)) {
      if (existing.metadata.environment !== getPublicEnvironment()) return null;
      if (existing.metadata.originalIdentity !== undefined && existing.metadata.originalIdentity !== input.metadata.originalIdentity) return null;
    }
    if (existing.searchHistoryId !== (input.searchHistoryId ?? null)) {
      // A deferred history row can enrich the same verified handoff on retry.
      // It cannot replace a known search or move/extend the original journey.
      if (input.type !== "PROVIDER_HANDOFF_STARTED" || !input.redirectLogId
        || existing.searchHistoryId || !input.searchHistoryId) return null;
      await tx.journeyEvent.update({ where: { eventKey: input.eventKey }, data: { searchHistoryId: input.searchHistoryId } });
    }
    return { journeyId: existing.journeyId, created: false };
  }

  const activeJourney = await tx.searchJourney.findFirst({
    where: { visitorId: input.visitorId, lastActivityAt: { gte: getJourneyActivityCutoff(now) } },
    orderBy: { lastActivityAt: "desc" },
    select: { id: true },
  });
  const journey = activeJourney
    ? await tx.searchJourney.update({ where: { id: activeJourney.id }, data: { lastActivityAt: now }, select: { id: true } })
    : await tx.searchJourney.create({ data: { visitorId: input.visitorId, startedAt: now, lastActivityAt: now }, select: { id: true } });
  await tx.journeyEvent.create({
    data: {
      journeyId: journey.id,
      type: input.type,
      eventKey: input.eventKey,
      product: input.product,
      provider: input.provider || undefined,
      searchHistoryId: input.searchHistoryId || undefined,
      redirectLogId: input.redirectLogId || undefined,
      metadata: withEnvironmentMetadata(input.metadata) as Prisma.InputJsonValue,
    },
  });
  return { journeyId: journey.id, created: true };
}

/** The same transactional implementation is used by production and lifecycle tests. */
export function createSearchJourneyService(
  getDatabase: () => SearchJourneyDatabase | null,
  now = () => new Date(),
  locationLookup = (evidence: NetworkLocationEvidence) => resolveNetworkLocation(evidence, { allowMaxMind: true, allowIpinfo: true }),
  diagnoseClientEvent: ActivityDiagnostic = diagnoseJourneyStore,
) {
  // A Package stage and its child may use this same capture. Resolve it once.
  const locationLookups = new WeakMap<NetworkLocationEvidence, ReturnType<typeof resolveNetworkLocation>>();
  function resolveSearchLocation(evidence: NetworkLocationEvidence) {
    const pending = locationLookups.get(evidence) ?? Promise.resolve().then(() => locationLookup(evidence));
    locationLookups.set(evidence, pending);
    return pending;
  }

  async function recordJourneyEvent(input: JourneyEventInput) {
    const visitorId = input.visitorId;
    if (!visitorId) return null;
    try {
      const db = getDatabase();
      if (!db) return null;
      return await db.$transaction(async tx => {
        if (!(await lockConsentedVisitor(tx, visitorId, input.userId ?? null))) return null;
        let searchRequestId: string | null = null;
        if (input.searchHistoryId) {
          const search = await tx.searchHistory.findUnique({ where: { id: input.searchHistoryId }, select: { visitorId: true, userId: true, requestId: true, type: true } });
          if (!search || !ownsActivity(search, visitorId, input.userId ?? null)) return null;
          if (input.product && search.type !== input.product) return null;
          searchRequestId = search.requestId;
        }
        if (input.redirectLogId) {
          const redirect = await tx.redirectLog.findUnique({ where: { id: input.redirectLogId }, select: { visitorId: true, userId: true, metadata: true, type: true, provider: true } });
          if (!redirect || !ownsActivity(redirect, visitorId, input.userId ?? null)) return null;
          if ((input.product && redirect.type !== input.product) || redirect.provider !== input.provider) return null;
          if (input.searchHistoryId) {
            const metadata = redirect.metadata && typeof redirect.metadata === "object" && !Array.isArray(redirect.metadata)
              ? redirect.metadata : {};
            if (!searchRequestId || metadata.requestId !== searchRequestId) return null;
          }
        }
        return appendEvent(tx, { ...input, visitorId }, now());
      });
    } catch {
      // Optional analytics cannot reject searches or expose database/identity data.
      return null;
    }
  }

  async function recordClientJourneyEvent(input: ClientJourneyEventInput): Promise<JourneyEventReceipt> {
    const visitorId = input.visitorId;
    if (!visitorId) {
      diagnoseClientEvent("skipped", "identity_unavailable");
      return { accepted: false };
    }
    try {
      const db = getDatabase();
      if (!db) {
        diagnoseClientEvent("unavailable", "storage_unavailable");
        return { accepted: false, retryable: true };
      }
      const outcome = await db.$transaction(async tx => {
        if (!(await lockConsentedVisitor(tx, visitorId, input.userId ?? null, { requireExclusiveLink: true }))) return "identity_unavailable";
        const search = await tx.searchHistory.findUnique({
          where: { requestId: input.requestId },
          select: { id: true, type: true, countAsSearch: true, visitorId: true, userId: true, query: true },
        });
        // Search responses are deliberately sent before optional history writes.
        // Retry this race, but never retry an already-known ownership mismatch.
        if (!search) return "history_pending";
        if (!ownsActivity(search, visitorId, input.userId ?? null)) return "ownership_mismatch";
        const query = search.query;
        if (!query || typeof query !== "object" || Array.isArray(query) || query.environment !== getPublicEnvironment()) return "environment_mismatch";
        const sourcePage = input.sourcePage && (input.sourceTransport
          ? customerJourneySourcePath(input.sourcePage, input.sourceTransport)
          : customerJourneySourcePath(input.sourcePage, "web") ?? customerJourneySourcePath(input.sourcePage, "native"));
        if (!sourcePage && input.sourcePage && input.sourceTransport) {
          const otherTransport = input.sourceTransport === "web" ? "native" : "web";
          const otherSource = customerJourneySourcePath(input.sourcePage, otherTransport);
          if (otherSource === "/package-results" || otherSource?.startsWith("/packages/")) return "product_mismatch";
        }
        if (!matchesPackageActivitySource(search, query, sourcePage, input.type)) return "product_mismatch";
        const flightDetailsRouteOpened = isFlightDetailsRouteOpening(input.type, sourcePage, input.flightDetailsRouteOpened);
        if (input.flightDetailsRouteOpened !== undefined && !flightDetailsRouteOpened) return "invalid_request";
        if ((clientJourneyDecisionTypes as readonly string[]).includes(input.type)
          && journeyDecisionSourceProduct(sourcePage) !== search.type) return "product_mismatch";
        const editFields = safeJourneySearchEditFields(input.editFields, search.type);
        if (input.editFields && editFields.length !== input.editFields.length) return "invalid_request";
        const filterSelections = safeJourneyFilterSelections(input.filterSelections, search.type);
        if (search.type === "CAR" && input.filterSelections && !filterSelections) return "invalid_request";
        // These stages are specific to native flight navigation. Do not allow
        // other product searches to be recast as a flight action.
        if ((input.type === "FLIGHT_DETAILS_VIEWED" || input.type === "PROVIDER_DEAL_SELECTED")
          && search.type !== "FLIGHT") return "product_mismatch";
        const result = await appendEvent(tx, {
          visitorId,
          userId: input.userId,
          type: input.type,
          eventKey: journeyEventKey("client", `${visitorId}:${input.eventId.toLowerCase()}`),
          product: search.type,
          provider: input.provider,
          searchHistoryId: search.id,
          metadata: { recordPurpose: optionalAnalyticsPurpose, ...customerPageProvenance(input.userId ?? null),
            ...applicationMetadata(input), ...(sourcePage ? { sourcePage } : {}),
            ...(flightDetailsRouteOpened ? { flightDetailsRouteOpened: true } : {}),
            ...(input.platform ? { platform: input.platform } : {}),
            ...(input.offerId ? { resultId: input.offerId } : {}),
            ...(input.filterGroup ? { filterGroup: input.filterGroup } : {}),
            ...(input.sortMode ? { sortMode: input.sortMode } : {}),
            ...(input.sortChoice ? { sortChoice: input.sortChoice } : {}),
            ...(filterSelections ? { filterSelections } : {}),
            ...(input.type === "SEARCH_EDIT_APPLIED" && editFields.length ? { editFields } : {}),
            ...(input.observedResult ? { observedResult: input.observedResult, observedSource: "customer_display" } : {}) },
        }, now());
        if (!result) return "event_conflict";
        return result.created ? "accepted" : "replay";
      });
      if (outcome === "accepted" || outcome === "replay") {
        // A transaction callback can complete before its database commit fails.
        diagnoseClientEvent("persisted", outcome);
        return { accepted: true };
      }
      if (outcome === "history_pending") {
        diagnoseClientEvent("unavailable", outcome);
        return { accepted: false, retryable: true };
      }
      diagnoseClientEvent("rejected", outcome);
      return { accepted: false };
    } catch {
      diagnoseClientEvent("unavailable", "storage_unavailable");
      return { accepted: false, retryable: true };
    }
  }

  async function recordSearchHistory(input: SearchHistoryInput, deferCompletion?: (complete: () => Promise<void>) => void) {
    try {
      const db = getDatabase();
      if (!db) return null;
      const userId = input.userId ?? null;
      let initial = false;
      let searchLocationAccepted = false;
      let acceptedStageLocation: PackageStageLocationCapture | undefined;
      const { searchNetworkEvidence, packageStageLocation, progressiveContinuationStartedAt } = input;
      const history = await db.$transaction(async tx => {
        // The request key is unique globally. A duplicate may never overwrite a
        // different identity's search; progressive pages update the same row.
        if (input.requestId) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('search-history-request'), hashtext(${input.requestId}))`;
        }
        const visitorId = input.visitorId && await lockConsentedVisitor(tx, input.visitorId, userId,
          input.requiresActivityOwner ? { requireExclusiveLink: true } : undefined) ? input.visitorId : null;
        if (input.requiresActivityOwner && !userId && !visitorId) return null;
        const existing = input.requestId ? await tx.searchHistory.findUnique({ where: { requestId: input.requestId } }) : null;
        if (existing) {
          const sameOwner = existing.visitorId === visitorId
            && (existing.userId === userId || (!existing.userId && Boolean(visitorId)));
          if (existing.type !== input.type) return null;
          if (input.type === "PACKAGE") {
            const previous = existing.query && typeof existing.query === "object" && !Array.isArray(existing.query) ? existing.query : {};
            if (previous.packageOwnerKind === "registered" && !existing.userId) return null;
            const oldParts = readPackageComponents(previous.packageComponents);
            const newParts = readPackageComponents(input.query.packageComponents);
            // Older writers retried without component evidence. Acknowledge the
            // existing record for the same owner without changing its outcome.
            if (!oldParts.length && !newParts.length) return sameOwner ? existing : null;
            const sameSession = typeof previous.operationalSessionId === "string"
              && previous.operationalSessionId === input.query.operationalSessionId && existing.userId === userId;
            const verifiedContinuation = typeof input.query.operationalSessionId === "string" &&
              matchesPackageContinuity(existing, previous, input, userId, now().getTime());
            if ((!sameOwner && !sameSession && !verifiedContinuation) || !oldParts.length || previous.environment !== getPublicEnvironment()
              || previous.applicationSource !== input.applicationSource
              || (!verifiedContinuation && previous.operationalSessionId !== input.query.operationalSessionId)
              || previous.mode !== input.query.mode || previous.packageScope !== input.query.packageScope
              || oldParts.length !== newParts.length
              || oldParts.some((part, index) => {
                const next = newParts[index];
                return part.product !== next.product || part.origin !== next.origin || part.destination !== next.destination
                  || part.start !== next.start || part.end !== next.end;
              })) return null;
            const parts = oldParts.map((part, index) => {
              const next = newParts[index];
              return next.outcome === "not_run" || (next.observedAtMs ?? 0) < (part.observedAtMs ?? 0) ? part : next;
            });
            let query: Record<string, unknown> = { ...previous, packageComponents: Object.fromEntries(parts.map(part => [part.product, part])) };
            if (packageStageLocation && previous.packageScope === "staged" &&
                parts.some((part, index) => part.product === packageStageLocation.product && part === newParts[index])) {
              acceptedStageLocation = packageStageLocation;
              query = withPackageStageLocation(query, packageStageLocation, searchNetworkEvidence);
            }
            return tx.searchHistory.update({
              where: { id: existing.id },
              data: {
                query: query as Prisma.InputJsonValue,
                resultCount: parts.reduce((sum, part) => sum + (part.resultCount ?? 0), 0),
                status: packageSearchStatus(parts),
                latencyMs: input.query.packageScope === "staged"
                  ? parts.reduce((sum, part) => sum + (part.latencyMs ?? 0), 0)
                  : input.latencyMs,
              },
            });
          }
          if (!sameOwner) return null;
          // Snapshot-bound progressive rows may only be advanced by the same
          // operational owner and snapshot. A replayed cursor cannot rebind them.
          const original = existing.query && typeof existing.query === "object" && !Array.isArray(existing.query) ? existing.query : {};
          if (original.operationalHotelSnapshotId && (existing.userId !== userId ||
              original.environment !== getPublicEnvironment() || original.operationalSessionId !== input.query.operationalSessionId ||
              original.operationalHotelSnapshotId !== input.query.operationalHotelSnapshotId)) return null;
          let query: Record<string, unknown> = original;
          // A continuation callback can commit before the first batch's callback.
          // Admit only the first request's capture for that exact signed start.
          if (input.type === "HOTEL" && input.progressive && progressiveContinuationStartedAt === undefined && searchNetworkEvidence &&
              original.environment === getPublicEnvironment() && existing.userId === userId &&
              original.pendingSearchLocationAt === Date.parse(searchNetworkEvidence.observedAt)) {
            query = { ...original, ...searchNetworkMetadata(searchNetworkEvidence, true) };
            delete query.pendingSearchLocationAt;
            searchLocationAccepted = true;
          }
          // A completed success wins over delayed partial/failure callbacks.
          // A completed failure also cannot be reopened by an earlier page.
          if (input.progressive && existing.status !== "SUCCESS"
            && !(existing.status === "FAILED" && input.completed === false)) {
            const sourceAwareOriginal = input.type === "HOTEL"
              ? promoteSameProgressiveNativeSource(query, input) : query;
            return tx.searchHistory.update({
              where: { id: existing.id },
              data: {
                resultCount: Math.max(existing.resultCount, input.resultCount),
                ...(input.type === "HOTEL" ? { query: advanceHotelResultAccounting(sourceAwareOriginal, existing.resultCount, input.query, input.resultCount) as Prisma.InputJsonValue } : {}),
                latencyMs: Math.max(existing.latencyMs ?? 0, input.latencyMs),
                status: input.completed === false ? "PARTIAL" : input.status,
              },
            });
          }
          if (query !== original) return tx.searchHistory.update({
            where: { id: existing.id }, data: { query: query as Prisma.InputJsonValue },
          });
          return existing;
        }
        let query = { ...input.query };
        delete query.packageComponent;
        delete query.packageOwnerKind;
        delete query.packageContinuityAnchor;
        delete query.packageContinuityExpiresAt;
        // Account retirement can detach userId later. Preserve the original
        // owner class so a formerly registered parent cannot become a guest parent.
        if (input.type === "PACKAGE" && query.packageScope === "staged") {
          query.packageOwnerKind = userId ? "registered" : "guest";
          const authority = input.packageContinuity;
          // A returned continuation credential must find its original parent.
          if (authority?.verified) return null;
          if (authority && authority.parentRequestId === input.requestId && typeof query.operationalSessionId === "string" &&
              matchesPackageContinuitySource(authority, input.applicationSource, query.operationalSessionId) && authority.expiresAt > now().getTime()) {
            query.packageContinuityAnchor = authority.anchor;
            query.packageContinuityExpiresAt = authority.expiresAt;
          }
          if (packageStageLocation && readPackageComponents(query.packageComponents).some(
            part => part.product === packageStageLocation.product && part.outcome !== "not_run",
          )) {
            acceptedStageLocation = packageStageLocation;
            query = withPackageStageLocation(query, packageStageLocation, searchNetworkEvidence);
          }
        }
        if (input.type === "HOTEL" && input.progressive && progressiveContinuationStartedAt !== undefined) {
          query.pendingSearchLocationAt = progressiveContinuationStartedAt;
        } else if (searchNetworkEvidence) {
          query = { ...query, ...searchNetworkMetadata(searchNetworkEvidence, input.countAsSearch !== false) };
          searchLocationAccepted = true;
        }
        const packageComponent = await verifiedPackageComponent(tx, input, userId, now().getTime());
        const created = await tx.searchHistory.create({ data: {
          userId,
          visitorId,
          requestId: input.requestId || undefined,
          type: input.type,
          countAsSearch: input.countAsSearch,
          origin: input.origin || undefined,
          destination: input.destination || undefined,
          checkIn: input.checkIn || undefined,
          checkOut: input.checkOut || undefined,
          query: withEnvironmentMetadata({ ...query, ...applicationMetadata(input), ...(packageComponent ? { packageComponent } : {}) }) as Prisma.InputJsonValue,
          resultCount: input.resultCount,
          latencyMs: input.latencyMs,
          status: input.completed === false ? "PARTIAL" : input.status,
        } });
        initial = true;
        return created;
      }, deferCompletion ? { maxWait: 500, timeout: 1_000 } : undefined);
      if (!history) return null;
      const complete = async () => {
        const published = await publishSavedResults(db, history, input, initial, now);
        let completed: Awaited<ReturnType<typeof recordJourneyEvent>> = null;
        if (history.visitorId && input.countAsSearch !== false && input.completed !== false) {
          completed = await recordJourneyEvent({
            visitorId: history.visitorId,
            userId,
            type: "SEARCH_COMPLETED",
            eventKey: journeyEventKey("search", history.id),
            product: history.type,
            searchHistoryId: history.id,
            metadata: { requestId: input.requestId || undefined, resultCount: history.resultCount, status: history.status, ...applicationMetadata(input) },
          });
        }
        // A prior page's deferred callback may supply the missing membership
        // after the terminal callback has published the completed journey.
        if ((completed || published) && userId && history.visitorId && history.requestId && history.type !== "PACKAGE" && history.status !== "FAILED") {
          const exactSearch = { requestId: history.requestId, searchHistoryId: history.id,
            userId, visitorId: history.visitorId, product: history.type };
          await drainPendingSavedInteractions(db, exactSearch, now).catch(() => undefined);
          await drainPendingPriceAlertActivity(db, exactSearch, now).catch(() => undefined);
        }
        if (initial || searchLocationAccepted || acceptedStageLocation) {
          const platform = input.applicationSource === "WEB" ? input.searchNetworkWebPlatform : input.applicationSource;
          const observation = acceptedStageLocation ? recordedPackageStageLocation(history.query, acceptedStageLocation.product)
            : recordedSearchLocation(history.query);
          recordNetworkLocationAvailability("search", platform, observation);
          if (searchNetworkEvidence) await enrichRecordedSearchLocation(
            db, history, searchNetworkEvidence, resolveSearchLocation, searchLocationAccepted, acceptedStageLocation, platform,
          );
        }
        if (input.countAsSearch !== false && input.type !== "PACKAGE") await reconcileEarlierNativeGuestSource(db, history, input);
      };
      if (deferCompletion) deferCompletion(complete);
      else await complete();
      const authority = input.packageContinuity;
      const stored = history.query && typeof history.query === "object" && !Array.isArray(history.query) ? history.query : {};
      const continuityIssued = authority?.verified === false && stored.packageContinuityAnchor === authority.anchor &&
        stored.packageContinuityExpiresAt === authority.expiresAt;
      return { id: history.id, ...(continuityIssued ? { continuityIssued: true as const } : {}) };
    } catch {
      return null;
    }
  }

  return { recordJourneyEvent, recordClientJourneyEvent, recordSearchHistory };
}

export const { recordJourneyEvent, recordClientJourneyEvent, recordSearchHistory } = createSearchJourneyService(getOptionalPrisma);
