import { recordedHotelPropertyCount } from "@/lib/hotels/hotelResultAccounting";
import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { guestOperationalIdPattern, guestSessionOwnersSql, operationalGuestRowSql, type GuestSessionOwner } from "@/lib/adminGuestSessionOwnership";
import { countTrackedSearchJourneys } from "./adminJourneyCore";
import { eligibleGuestVisitorWhere, eligibleJourneyLinkedVisitorWhere, eligibleJourneyEventCandidateWhere, eligibleLinkedVisitorWhere, journeyActivityLabels, mergeAdminActivity, recordedSearchContext, sharedJourneyActionLabels, toAdminJourneyActivity, type ActivityRow, type IdentityKind, type JourneyEventRecord } from "@/lib/adminIdentityJourney";
import {
  ACTIVITY_OVERVIEW_LIMIT, ACTIVITY_PAGE_SIZE, activityEnvironmentScope, activityWindow, allowedActivityStages,
  activityJourneyStages, decodeActivityCursor, encodeActivityCursor, excludeCanonicalLegacyRows, latestVisibleActivityAt, legacyStageLabelMatchesQuery, sourceActivitySeek,
  type ActivityCursor, type ActivityFilters,
} from "@/lib/adminIdentityActivity";
import { completeActivityReadTimeout, countEligibleActivitySource, readCompleteActivitySource, readEligibleActivitySource, type ActivitySourcePrefix, type ActivitySourceRow } from "@/lib/adminIdentityActivityComplete";
import { visitorFreeAccountAnalyticsWhere } from "@/lib/adminAnalyticsVisibility";
import { essentialAccountAuditPurpose, optionalAnalyticsPurpose } from "@/lib/activityTrackingContract";
import { adminRegisteredLastSeenSql, escapePrismaContainsQuery } from "@/lib/adminIdentityDirectory";
import { getOptionalPrisma } from "@/lib/prisma";
import { getPublicEnvironment, type PublicEnvironment } from "@/lib/stagingSafety";
import { pageViewCatalog, pageViewInfo, type PageViewKey } from "@/lib/pageViewCatalog";
import { toAdminPageView } from "@/lib/adminPageView";
import { recordedOperationalWebPlatform } from "@/lib/adminDevicePlatform";
import { candidateGuestHandoffSessionSql, guestHandoffOwnershipChangesSql, handoffEvidenceForActivitySql, verifiedHandoffSearchJoin } from "@/services/adminHandoffEvidence";
import { isPageHistoryPlatform, pageHistoryPlatformValues, pageHistoryTransport, validPageHistoryPage, type PageHistoryPlatform } from "@/lib/adminPageHistory";
import { adminSecurityAuditActivityWhere, toAdminSecurityAuditActivity } from "@/lib/adminSecurityAuditActivity";
import { safeObservedResult } from "@/lib/adminObservedResult";
import { adminBehavioralHistoryWhere, toAdminBehavioralHistoryRow, type AdminBehavioralHistoryScope } from "@/lib/adminBehavioralHistory";
import { customerAccountActionLabels, isCustomerAccountAction } from "@/lib/customerAccountActivity";
import { customerPageOwnerHistorySql } from "@/lib/adminCustomerPageHistorySql";
import { isPriceAlertJourneyStage, priceAlertActionPlatform, priceAlertJourneyStage } from "@/lib/adminPriceAlertActivity";
import { isSavedMutationReceipt } from "@/shared/savedMutationProtocol";
import { countryCodeToCountryName } from "@/lib/geo/context";
import { formatNetworkLocation, networkLocationRecordedIp, readNetworkLocationObservation } from "@/lib/networkLocationObservation";
import { recordedSearchGeography } from "@/lib/searchNetworkObservation";

const journeySelect = {
  id: true, type: true, product: true, provider: true, createdAt: true, metadata: true,
  searchHistoryId: true, redirectLogId: true,
  journey: { select: { id: true, visitorId: true, startedAt: true } },
  searchHistory: { select: { visitorId: true, userId: true, requestId: true, type: true, origin: true, destination: true, status: true, resultCount: true, query: true } },
  redirectLog: { select: { visitorId: true, userId: true, type: true, provider: true, route: true, metadata: true } },
} as const;

function exactTravelNetwork(kind: "search" | "handoff", id: string, value: unknown, environment: PublicEnvironment): Pick<ActivityRow, "network"> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  if (record.environment !== environment) return {};
  if (kind === "search") {
    const { observation, countryCode, ipReference } = recordedSearchGeography(record, { id, environment });
    if (!countryCode && !ipReference) return {};
    return { network: { label: countryCodeToCountryName(countryCode) ?? null,
      observedAt: observation?.observedAt ?? null, ...(ipReference ? { ipReference } : {}) } };
  }
  const observation = readNetworkLocationObservation(record.networkLocation);
  if (!observation) return {};
  const label = formatNetworkLocation(observation);
  const hasIp = Boolean(networkLocationRecordedIp(record.networkLocation));
  if (!label && !hasIp) return {};
  return { network: { label, observedAt: observation.observedAt,
    ...(hasIp ? { ipReference: { kind, id, environment, observedAt: observation.observedAt } } : {}) } };
}

const safeAnalyticsLabels = {
  SAVE: "Saved item",
  SHARE: "Shared result",
  ALERT_CREATED: "Price alert activity",
  SIGNUP: "Account signup",
  SUPPORT_TICKET: "Support ticket",
  PROVIDER_FAILURE: "Provider issue",
} as const;
const safeInteractionNames: Record<string, string> = {
  ...customerAccountActionLabels,
  saved_item_confirmed: "Save confirmed",
  saved_item_removed: "Unsaved item",
  local_saved: "Saved locally",
  local_unsaved: "Removed local save",
  ...sharedJourneyActionLabels,
  price_alert_created: "Price alert enabled",
  price_alert_paused: "Price alert paused",
  price_alert_reactivated: "Price alert resumed",
  price_alert_deleted: "Price alert deleted",
  package_search_submitted: "Package search submitted",
};
function safeSearchPlatform(value: unknown): "WEB" | "IOS" | "ANDROID" | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = (value as Record<string, unknown>).applicationSource;
  return source === "WEB" || source === "IOS" || source === "ANDROID" ? source : null;
}

function safeReportedActionPlatform(value: unknown): ActivityRow["reportedActionPlatform"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const platform = (value as Record<string, unknown>).platform;
  if (platform === "Desktop web (reported)" || platform === "Mobile web (reported)"
    || platform === "iOS app (reported)" || platform === "Android app (reported)") return platform;
}

function reportedPriceAlertWebPlatform(value: unknown): ActivityRow["reportedActionPlatform"] {
  const platform = priceAlertActionPlatform(value);
  if (platform === "Desktop web (reported)" || platform === "Mobile web (reported)") return platform;
}

function safeActivityMetadata(value: unknown): { product: string | null; detail: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { product: null, detail: "Recorded account activity" };
  const item = value as Record<string, unknown>;
  // Legacy Save/Unsave rows may contain savedType without product.
  // Display that verified stored product without altering historical records.
  // Search-only saves need their original searchType; never guess it.
  const stored = typeof item.product === "string" ? item.product : null;
  const inferred = stored ?? (typeof item.savedType === "string" && ["flight", "hotel", "car"].includes(item.savedType)
    ? item.savedType.toUpperCase() : null);
  const product = inferred && ["FLIGHT", "HOTEL", "CAR", "PACKAGE"].includes(inferred) ? inferred : null;
  const ref = [item.resultId, item.savedItemId, item.alertId].find(id => typeof id === "string"
    && id.length <= 128 && /^[a-zA-Z0-9._:-]+$/.test(id)) as string | undefined;
  const source = item.applicationSource === "WEB" ? "Web"
    : item.applicationSource === "IOS" ? "iOS"
      : item.applicationSource === "ANDROID" ? "Android" : null;
  return { product, detail: [product ? product.charAt(0) + product.slice(1).toLowerCase() : null,
    source, ref ? "Reference: " + ref : null].filter(Boolean).join(" · ") || "Recorded account activity" };
}
type SafeAnalyticsType = keyof typeof safeAnalyticsLabels;
type AnalyticsActivityRecord = ActivitySourceRow & {
  type: string; name: string; metadata: unknown; userId: string | null; visitorId: string | null;
  /** Snapshot-only proof for current direct-owner Essential audits; never stored. */
  essentialAuditReplacement?: boolean;
};

function essentialAuditLink(event: AnalyticsActivityRecord, kind: IdentityKind, id: string, environment: PublicEnvironment) {
  // Purpose is not authorization. Only the current account mutation writer's
  // direct-owner, visitor-free records can use this fallback. Retain the
  // existing suppression policy for optional and unclassified historical rows.
  if (kind !== "user" || event.userId !== id || event.visitorId !== null
    || !event.metadata || typeof event.metadata !== "object" || Array.isArray(event.metadata)) return null;
  const metadata = event.metadata as Record<string, unknown>;
  if (metadata.recordPurpose !== essentialAccountAuditPurpose || metadata.outcome !== "confirmed") return null;
  const alertStage = event.type === "ALERT_CREATED" ? priceAlertJourneyStage(event.name) : undefined;
  const type = event.type === "SAVE" && event.name === "saved_item_confirmed" ? "RESULT_SAVED"
    : event.type === "SAVE" && event.name === "saved_item_removed" ? "RESULT_UNSAVED"
      : alertStage;
  if (!type) return null;
  const eventKey = (alertStage ? "price-alert:" : "saved-audit:") + event.id;
  if ((!alertStage || alertStage === "PRICE_ALERT_CREATED")
    && typeof metadata.linkedJourneyId === "string" && typeof metadata.linkedSearchHistoryId === "string") {
    return { kind: "legacy", type, eventKey, journeyId: metadata.linkedJourneyId, searchHistoryId: metadata.linkedSearchHistoryId } as const;
  }
  // Current writers keep the Essential row unchanged. Its exact key
  // can replace the audit only when the optional event matches the mutation.
  const { product, savedType } = metadata;
  const referenceField = alertStage ? "alertId" : "resultId";
  const reference = metadata[referenceField];
  if (!isSavedMutationReceipt(event.id) || metadata.linkedJourneyId !== undefined || metadata.linkedSearchHistoryId !== undefined
    || metadata.environment !== environment || (product !== "FLIGHT" && product !== "HOTEL" && product !== "CAR")
    || (!alertStage && savedType !== product.toLowerCase()) || typeof reference !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(reference)) return null;
  return { kind: "immutable", type, eventKey, auditEventId: event.id, product, referenceField, reference,
    action: event.name, createdAt: event.createdAt, userId: id, alertPlatform: alertStage ? priceAlertActionPlatform(metadata) : undefined } as const;
}

function matchesImmutableAccountAudit(
  event: JourneyEventRecord,
  audit: Extract<NonNullable<ReturnType<typeof essentialAuditLink>>, { kind: "immutable" }>,
  environment: PublicEnvironment,
) {
  if (event.product !== audit.product || event.searchHistory?.type !== audit.product || !event.searchHistoryId
    || event.redirectLogId !== null || event.createdAt.getTime() !== audit.createdAt.getTime()) return false;
  const metadata = event.metadata as Record<string, unknown> | null;
  return metadata?.recordPurpose === optionalAnalyticsPurpose && metadata.environment === environment
    && metadata.auditEventId === audit.auditEventId && metadata.action === audit.action && metadata[audit.referenceField] === audit.reference
    && Boolean(event.searchHistory.requestId) && metadata.requestId === event.searchHistory.requestId
    && (audit.referenceField !== "alertId" || (event.searchHistory.userId === audit.userId && metadata.originalIdentity === "registered"
      && priceAlertActionPlatform(metadata) === audit.alertPlatform));
}

/** One projection is shared by page filling, exact counts and final output. */
function analyticsActivityRow(event: AnalyticsActivityRecord, environment: PublicEnvironment, scopedGuestAccess = false): ActivityRow | null {
  if (event.type === "PAGE_VIEW") return toAdminPageView(event, environment, scopedGuestAccess);
  // A current Essential audit is replaced only by its exact eligible canonical
  // event in this view. Withdrawal can hide optional journey evidence without
  // erasing the account operation. Other historical suppression is unchanged.
  const meta = event.metadata && typeof event.metadata === "object" && !Array.isArray(event.metadata)
    ? event.metadata as Record<string, unknown> : null;
  if (event.type === "ACCOUNT_ACTION") {
    if (!event.userId || !event.visitorId || !isCustomerAccountAction(event.name) || meta?.outcome !== "confirmed"
      || meta.recordPurpose !== optionalAnalyticsPurpose || meta.interface !== "customer" || meta.originalIdentity !== "registered") return null;
    const reportedActionPlatform = safeReportedActionPlatform(meta);
    return {
      id: "e-" + event.id, stage: "ACCOUNT_ACTIVITY", label: customerAccountActionLabels[event.name], at: event.createdAt,
      interface: "customer", originalIdentity: "registered", outcome: "succeeded", detail: "Confirmed account action",
      platform: safeSearchPlatform(meta), platformSource: "action", ...(reportedActionPlatform ? { reportedActionPlatform } : {}),
    };
  }
  if (event.essentialAuditReplacement === true
    || (typeof meta?.linkedJourneyId === "string" && typeof meta?.linkedSearchHistoryId === "string"
      && event.essentialAuditReplacement !== false)) return null;
  const isPackageSubmission = event.type === "SEARCH" && event.name === "package_search_submitted";
  const baseLabel = isPackageSubmission ? safeInteractionNames.package_search_submitted : safeAnalyticsLabels[event.type as SafeAnalyticsType];
  if (!baseLabel) return null;
  const safe = safeActivityMetadata(event.metadata);
  const observedResult = meta?.observedSource === "customer_display" ? safeObservedResult(meta.observedResult) : null;
  const reportedActionPlatform = event.type === "ALERT_CREATED" ? reportedPriceAlertWebPlatform(meta) : safeReportedActionPlatform(meta);
  return {
    id: "e-" + event.id, stage: isPackageSubmission ? "PACKAGE_SEARCH_SUBMITTED" : "ACCOUNT_ACTIVITY",
    label: safeInteractionNames[event.name] ?? baseLabel,
    detail: safe.detail, product: safe.product, at: event.createdAt,
    platform: safeSearchPlatform(event.metadata), platformSource: "action",
    ...(meta?.interface === "customer" || event.type !== "PROVIDER_FAILURE" ? { interface: "customer" as const } : {}),
    ...(event.userId ? { originalIdentity: "registered" as const } : event.visitorId ? { originalIdentity: "guest" as const } : {}),
    ...(observedResult ? { observedResult } : {}),
    ...(reportedActionPlatform ? { reportedActionPlatform } : {}),
  };
}

export type IdentityActivitySummary = {
  searches: number;
  /** Exact eligible action count, including pages; excludes passive access observations. */
  recordedActions?: number;
  /** Exact page-view total under the selected filters. */
  pagesVisited?: number;
  /** Available on complete and summary reads; uses the same authorized records. */
  searchProducts?: { flights: number; hotels: number; cars: number; packages?: number; other: number };
  resultsViewed: number;
  offersSelected: number;
  providerHandoffs: number;
  /** Distinct searches with verified consented journey evidence. */
  journeysTracked: number;
};

export type IdentityActivityRecord = {
  id: string;
  kind: IdentityKind;
  title: string;
  email: string | null;
  role: string | null;
  status: string;
  firstSeenAt: Date;
  lastSeenAt: Date | null;
  /** False only when the separate recorded-observation read fails. */
  lastSeenAvailable?: boolean;
  events: ActivityRow[];
  /** Exact matching record counts across all pages, never the current cursor page. */
  summary: IdentityActivitySummary;
  nextCursor: string | null;
  environment: PublicEnvironment;
  adminNavigationAvailable?: boolean;
  /** Operational search records do not imply a consented analytics identity. */
  source: "account" | "visitor" | "operational";
};
export type ActivityReadResult =
  | { status: "ok"; data: IdentityActivityRecord }
  | { status: "not_found" | "unavailable" | "invalid_cursor" };

/** Re-authorize before calling. Never expose token hashes or raw analytics metadata. */
export async function loadAdminIdentityActivity(
  kind: IdentityKind, id: string, filters: ActivityFilters, cursorInput?: string,
  readMode: "page" | "all" | "summary" = "page",
  pageHistory?: { page: number; platform: PageHistoryPlatform },
  authorizeSecurityAudit?: () => Promise<boolean>,
  resolveBehavioralViewer?: (actorUserId: string) => Promise<AdminBehavioralHistoryScope | null>,
): Promise<ActivityReadResult> {
  const environment = getPublicEnvironment();
  const complete = readMode === "all";
  const overview = readMode === "summary";
  const includeSearchProducts = complete || overview;
  const sourceLimit = overview ? ACTIVITY_OVERVIEW_LIMIT : ACTIVITY_PAGE_SIZE + 1;
  if (pageHistory && (readMode !== "page" || filters.tab !== "pages" || cursorInput || !validPageHistoryPage(pageHistory.page) || !isPageHistoryPlatform(pageHistory.platform))) return { status: "invalid_cursor" };
  const startedAt = Date.now();
  let phase = "identity_lookup";
  let preflightMilliseconds = 0;
  let candidateMilliseconds = 0;
  let snapshotMilliseconds = 0;
  let candidateBatches = 0;
  const cursor = complete || overview ? undefined : decodeActivityCursor(cursorInput, kind, id, filters, environment);
  if (cursor === null) return { status: "invalid_cursor" };
  try {
    const db = getOptionalPrisma();
    if (!db) return { status: "unavailable" };
    const environmentScope = activityEnvironmentScope(environment);
    const account = kind === "user" ? await db.user.findUnique({
      where: { id },
      select: { id: true, name: true, email: true, role: true, status: true, createdAt: true },
    }) : null;
    const visitor = kind === "guest" ? await db.visitor.findFirst({
      where: eligibleGuestVisitorWhere(id),
      select: { id: true, firstSeenAt: true, lastSeenAt: true },
    }) : null;
    if (kind === "user" && !account) return { status: "not_found" };
    // A withdrawn or account-linked Visitor must never be reinterpreted as an
    // operational session with the same imported ID. Recheck on the canonical
    // page even when navigation previously verified a current guest owner.
    if (kind === "guest" && !visitor && await db.visitor.findUnique({ where: { id }, select: { id: true } })) {
      return { status: "not_found" };
    }
    const isOperationalGuest = kind === "guest" && !visitor;
    const canonicalSessions = async (database: Pick<Prisma.TransactionClient, "$queryRaw">) => visitor
      ? (await database.$queryRaw<GuestSessionOwner[]>(guestSessionOwnersSql(environment, { visitorId: id })))
        .filter(row => row.canonicalVisitorId === id && row.hasOperational && typeof row.id === "string" && guestOperationalIdPattern.test(row.id))
        .map(row => row.id).sort()
      : [];
    const associatedSessions = await canonicalSessions(db);
    let retiredSearchIds: string[] = [], retiredHandoffIds: string[] = [];
    // One guest activity reader serves both consented visitor IDs and the
    // short-lived operational session IDs. The history rows themselves persist
    // after the signed credential expires. Never interpret either as a person.
    let operationalFirstSeen: Date | null = null;
    let operationalLastSeen: Date | null = null;
    if (isOperationalGuest) {
      if (!guestOperationalIdPattern.test(id)) return { status: "not_found" };
      // Only the independent operational session is accessible after withdrawal.
      // The former Visitor ID and all optional activity remain ineligible.
      const [times] = await db.$queryRaw<Array<{
        firstSeenAt: Date | null; lastSeenAt: Date | null;
        retiredSearchIds?: string[]; retiredHandoffIds?: string[];
      }>>(Prisma.sql`
        SELECT MIN(activity."firstAt") AS "firstSeenAt",
          MAX(activity."createdAt") AS "lastSeenAt",
          ARRAY_AGG(activity."id") FILTER (WHERE activity."source" = 'search' AND activity."retired") AS "retiredSearchIds",
          ARRAY_AGG(activity."id") FILTER (WHERE activity."source" = 'handoff' AND activity."retired") AS "retiredHandoffIds"
        FROM (
          SELECT s."createdAt", s."createdAt" AS "firstAt", s."id", 'search' AS "source", s."visitorId" IS NOT NULL AS "retired"
          FROM "SearchHistory" s
          WHERE ${operationalGuestRowSql(Prisma.sql`s."query"`, Prisma.sql`s."createdAt"`, Prisma.sql`s."userId"`, Prisma.sql`s."visitorId"`)}
            AND s."query"->>'operationalSessionId' = ${id}
            AND s."query"->>'environment' = ${environment}
          UNION ALL
          SELECT r."createdAt", LEAST(r."createdAt", correlation."originSearchAt"), r."id", 'handoff' AS "source", r."visitorId" IS NOT NULL AS "retired"
          FROM "RedirectLog" r ${verifiedHandoffSearchJoin(false, true)}
          WHERE r."metadata"->>'environment' = ${environment} AND ${candidateGuestHandoffSessionSql([id], environment)}
            AND (correlation."originatingGuestSessionId" = ${id} OR (
              correlation."originatingGuestSessionId" IS NULL AND NOT correlation."suppressObservedGuest"
              AND r."metadata"->>'operationalSessionId' = ${id}
              AND ${operationalGuestRowSql(Prisma.sql`r."metadata"`, Prisma.sql`r."createdAt"`, Prisma.sql`r."userId"`, Prisma.sql`r."visitorId"`)}
            ))
        ) activity
      `);
      if (!times?.firstSeenAt || !times.lastSeenAt) return { status: "not_found" };
      operationalFirstSeen = times.firstSeenAt;
      operationalLastSeen = times.lastSeenAt;
      retiredSearchIds = times.retiredSearchIds ?? [];
      retiredHandoffIds = times.retiredHandoffIds ?? [];
    }
    const retiredVisitor = { consentStatus: "WITHDRAWN" as const, trackingDisabledAt: { not: null }, currentUserId: null, identityLinks: { none: {} } };
    const operationalSearchOwner: Prisma.SearchHistoryWhereInput = {
      AND: [
        { userId: null, ...(retiredSearchIds.length ? { OR: [{ visitorId: null }, { id: { in: retiredSearchIds }, visitor: { is: retiredVisitor } }] } : { visitorId: null }) },
        { query: { path: ["operationalSessionId"], equals: id } },
        environmentScope.search,
      ],
    };
    const operationalRedirectOwner: Prisma.RedirectLogWhereInput = {
      AND: [
        { userId: null, ...(retiredHandoffIds.length ? { OR: [{ visitorId: null }, { id: { in: retiredHandoffIds }, visitor: { is: retiredVisitor } }] } : { visitorId: null }) },
        { metadata: { path: ["operationalSessionId"], equals: id } },
        environmentScope.handoff,
      ],
    };

    // Account-owned history is explicit. Formerly anonymous records are visible only if
    // the visitor has ongoing consent and an exclusive link to this verified identity.
    const linked = eligibleLinkedVisitorWhere(id);
    const searchOwner: Prisma.SearchHistoryWhereInput = isOperationalGuest ? operationalSearchOwner : kind === "guest"
      ? associatedSessions.length ? { userId: null, OR: [{ visitorId: id, visitor: { is: eligibleGuestVisitorWhere(id) } }, ...associatedSessions.map(sessionId => ({ visitorId: null, query: { path: ["operationalSessionId"], equals: sessionId } }))] }
        : { userId: null, visitorId: id, visitor: { is: eligibleGuestVisitorWhere(id) } }
      : { OR: [{ userId: id }, { userId: null, visitor: { is: linked } }] };
    const redirectOwner: Prisma.RedirectLogWhereInput = isOperationalGuest ? operationalRedirectOwner : kind === "guest"
      ? associatedSessions.length ? { userId: null, OR: [{ visitorId: id, visitor: { is: eligibleGuestVisitorWhere(id) } }, ...associatedSessions.map(sessionId => ({ visitorId: null, metadata: { path: ["operationalSessionId"], equals: sessionId } }))] }
        : { userId: null, visitorId: id, visitor: { is: eligibleGuestVisitorWhere(id) } }
      : { OR: [{ userId: id }, { userId: null, visitor: { is: linked } }] };
    // Direct account ownership only suffices for visitor-free account
    // activity. Any Visitor-backed row remains subject to current consent
    // and the same exclusive linkage as page and journey records.
    const accountVisitor = eligibleJourneyLinkedVisitorWhere(id);
    const analyticsOwner: Prisma.AnalyticsEventWhereInput = kind === "guest"
      ? { userId: null, visitorId: id, visitor: { is: eligibleGuestVisitorWhere(id) } }
      : { OR: [
          { userId: id, ...visitorFreeAccountAnalyticsWhere() },
          { OR: [{ userId: id }, { userId: null }], visitor: { is: accountVisitor } },
        ] };
    const journeyOwner: Prisma.JourneyEventWhereInput = {
      journey: { visitor: kind === "guest" ? eligibleGuestVisitorWhere(id) : eligibleJourneyLinkedVisitorWhere(id) },
    };

    const allowed = allowedActivityStages(filters);
    const stages = activityJourneyStages.filter(stage => allowed.has(stage));
    const readPages = allowed.has("PAGE_VIEW") && !isOperationalGuest;
    const readDirectShares = filters.stage === "RESULT_SHARED" && allowed.has("RESULT_SHARED");
    const readAccountActivity = (allowed.has("ACCOUNT_ACTIVITY") || allowed.has("PACKAGE_SEARCH_SUBMITTED") || readDirectShares) && !isOperationalGuest;
    const product = filters.product === "all" ? null : filters.product;
    const q = filters.q ? escapePrismaContainsQuery(filters.q) : "";
    const ci = (value: string) => ({ contains: value, mode: "insensitive" as const });
    const window = activityWindow(filters);
    const auditWhere = kind === "user" && !product && allowed.has("ADMIN_SECURITY_AUDIT") && await authorizeSecurityAudit?.()
      ? adminSecurityAuditActivityWhere(id, environment, window, filters.q) : null;
    const behavioralScope = kind === "user" && !product && !pageHistory && allowed.has("ADMIN_NAVIGATION")
      ? await resolveBehavioralViewer?.(id) : null;
    const behavioralWhere = behavioralScope ? adminBehavioralHistoryWhere(id, behavioralScope, environment, window, filters.q) : null;
    const order = !overview && filters.order === "oldest" ? "oldest" : "newest";
    const createdAtDirection = order === "oldest" ? "asc" : "desc";
    const scopedJourneyOwner: Prisma.JourneyEventWhereInput = { AND: [journeyOwner, environmentScope.journey] };

    const productEventFilter: Prisma.JourneyEventWhereInput = product
      ? { OR: [
          { product },
          { searchHistory: { is: { type: product } } },
          ...(["FLIGHT", "HOTEL", "CAR"].includes(product)
            ? [{ redirectLog: { is: { type: product as "FLIGHT" | "HOTEL" | "CAR" } } }] : []),
        ] } : {};
    const eventQ: Prisma.JourneyEventWhereInput = q ? {
      OR: [
        { provider: ci(q) },
        { searchHistory: { is: { origin: ci(q) } } },
        { searchHistory: { is: { destination: ci(q) } } },
        { redirectLog: { is: { provider: ci(q) } } },
        { redirectLog: { is: { route: ci(q) } } },
        ...stages.filter(stage => stage.replaceAll("_", " ").toLowerCase().includes(q.toLowerCase())
          || journeyActivityLabels[stage].toLowerCase().includes(q.toLowerCase()))
          .map(type => ({ type })),
        ...(stages.includes("RESULT_SHARED") ? Object.entries(sharedJourneyActionLabels)
          .filter(([, label]) => label.toLowerCase().includes(filters.q.toLowerCase()))
          .map(([action]) => ({ type: "RESULT_SHARED" as const, metadata: { path: ["action"], equals: action } })) : []),
      ],
    } : {};

    // Complete timelines and summary aggregates share these unpaginated predicates.
    // Legacy paged callers add a seek only when reading their requested page.
    const journeyWhereFor = (owner: Prisma.JourneyEventWhereInput): Prisma.JourneyEventWhereInput => ({
      AND: [owner, { type: { in: stages } }, { createdAt: window }, productEventFilter, eventQ],
    });
    const canonicalForVisitor = (visitorId: string): Prisma.JourneyEventWhereInput => {
      const searchReference: Prisma.SearchHistoryWhereInput = kind === "guest"
        ? { visitorId, userId: null }
        : { visitorId, OR: [{ userId: null }, { userId: id }] };
      const handoffReference: Prisma.RedirectLogWhereInput = kind === "guest"
        ? { visitorId, userId: null }
        : { visitorId, OR: [{ userId: null }, { userId: id }] };
      return {
        AND: [
          { journey: { visitorId } },
          { OR: [{ searchHistoryId: null }, { searchHistory: { is: searchReference } }] },
          { OR: [{ redirectLogId: null }, { redirectLog: { is: handoffReference } }] },
        ],
      };
    };
    const guestReplacementReferences = kind === "guest" ? canonicalForVisitor(id) : undefined;
    const searchScope: Prisma.SearchHistoryWhereInput = {
      AND: [
        searchOwner, environmentScope.search, { createdAt: window }, { countAsSearch: true },
        ...(product ? [{ type: product }] : []),
        ...(q && !legacyStageLabelMatchesQuery("SEARCH_COMPLETED", q) ? [{ OR: [
          { origin: ci(q) }, { destination: ci(q) },
          ...(product?.toLowerCase().includes(q.toLowerCase()) ? [{ type: product }] : []),
        ] }] : []),
      ],
    };
    const searchWhere: Prisma.SearchHistoryWhereInput = { AND: [searchScope,
      ...(isOperationalGuest ? [] : [excludeCanonicalLegacyRows("SEARCH_COMPLETED", scopedJourneyOwner, window, productEventFilter, eventQ, guestReplacementReferences)]),
    ] };
    const handoffScopeFor = (owner: Prisma.RedirectLogWhereInput): Prisma.RedirectLogWhereInput => ({
      AND: [
        owner, environmentScope.handoff, { createdAt: window },
        ...(product === "FLIGHT" || product === "HOTEL" || product === "CAR" ? [{ type: product }] : []),
        ...(q && !legacyStageLabelMatchesQuery("PROVIDER_HANDOFF_STARTED", q)
          ? [{ OR: [{ provider: ci(q) }, { route: ci(q) }] }] : []),
      ],
    });
    const handoffWhereFor = (scope: Prisma.RedirectLogWhereInput, journeyScope = scopedJourneyOwner): Prisma.RedirectLogWhereInput => ({ AND: [scope,
      ...(isOperationalGuest ? [] : [excludeCanonicalLegacyRows("PROVIDER_HANDOFF_STARTED", journeyScope, window, productEventFilter, eventQ, guestReplacementReferences)]),
    ] });
    const handoffWhere = handoffWhereFor(handoffScopeFor(redirectOwner));
    const pageKeys = (Object.keys(pageViewCatalog) as PageViewKey[]).filter(key => {
      const info = pageViewInfo(key)!;
      const text = [info.label, info.webPath, info.nativePath].join(" ").toLowerCase();
      return (!product || info.product === product)
        && (!q || text.includes(filters.q.toLowerCase()) || "page visited".includes(filters.q.toLowerCase()));
    });
    const platforms = pageHistory ? pageHistoryPlatformValues(pageHistory.platform) : [];
    const platformTransport = pageHistory ? pageHistoryTransport(pageHistory.platform) : null;
    const pageVisibility = { environment, window, keys: pageKeys, platforms, transport: platformTransport };
    const pageOwner = { kind, id };
    const accountAnalyticsTypes: SafeAnalyticsType[] = filters.tab === "interactions" ? ["SAVE", "SHARE", "ALERT_CREATED"]
      : (Object.keys(safeAnalyticsLabels) as SafeAnalyticsType[]).filter(type => filters.interface !== "customer" || type !== "PROVIDER_FAILURE");
    const accountAnalyticsWhere: Prisma.AnalyticsEventWhereInput = {
      AND: [
        analyticsOwner, environmentScope.analytics, { createdAt: window },
        { OR: [
          ...(allowed.has("ACCOUNT_ACTIVITY") ? [{ type: { in: accountAnalyticsTypes } }] : []),
          ...(kind === "user" && allowed.has("ACCOUNT_ACTIVITY") && filters.tab !== "interactions" ? [{
            type: "ACCOUNT_ACTION" as const, userId: id, visitor: { is: accountVisitor }, name: { in: Object.keys(customerAccountActionLabels) },
            AND: [
              { metadata: { path: ["recordPurpose"], equals: optionalAnalyticsPurpose } },
              { metadata: { path: ["interface"], equals: "customer" } },
              { metadata: { path: ["originalIdentity"], equals: "registered" } },
              { metadata: { path: ["outcome"], equals: "confirmed" } },
            ],
          }] : []),
          ...(allowed.has("PACKAGE_SEARCH_SUBMITTED") ? [{ type: "SEARCH" as const, name: "package_search_submitted" }] : []),
          ...(readDirectShares ? [{ type: "SHARE" as const, name: { in: Object.keys(sharedJourneyActionLabels) } }] : []),
          ...(allowed.has("ACCOUNT_ACTIVITY") && filters.interface === "customer" && filters.tab !== "interactions" ? [{
            type: "PROVIDER_FAILURE" as const, metadata: { path: ["interface"], equals: "customer" },
          }] : []),
        ] },
        ...(product ? [{ OR: [
          { metadata: { path: ["product"], equals: product } },
          // Only legacy SAVEs missing a product may match their saved type.
          // Do not change SHARE/ALERT product semantics or infer saved searches.
          ...(product !== "PACKAGE" ? [{ AND: [
            { type: "SAVE" as const },
            { name: "saved_item_removed" },
            { metadata: { path: ["savedType"], equals: product.toLowerCase() } },
          ] }] : []),
        ] }] : []),
        ...(q ? [{ OR: [
          { type: { in: (Object.keys(safeAnalyticsLabels) as SafeAnalyticsType[])
            .filter(type => safeAnalyticsLabels[type].toLowerCase().includes(q.toLowerCase())) } },
          { name: { in: Object.keys(safeInteractionNames)
            .filter(name => safeInteractionNames[name].toLowerCase().includes(q.toLowerCase())) } },
        ] }] : []),
      ],
    };
    const canReadHandoffs = allowed.has("PROVIDER_HANDOFF_STARTED")
      && (!product || product === "FLIGHT" || product === "HOTEL" || product === "CAR");
    // Candidate selection is a strict superset of final canonical events:
    // use the indexed journey relationship and time/type before evaluating
    // expensive ownership checks for each visitor.
    const candidateVisitors = kind === "user" && stages.length
      ? eligibleJourneyEventCandidateWhere(id, stages, window)
      : null;

    // Only count canonical events that the timeline itself can display.
    // Each attached source must belong to the *same* visitor as its journey;
    // matching any other linked visitor for this account is insufficient.
    const primaryReferenceRequired: Prisma.JourneyEventWhereInput = {
      OR: [
        { type: "PROVIDER_HANDOFF_STARTED", redirectLogId: { not: null } },
        { type: { in: stages.filter(stage => stage !== "PROVIDER_HANDOFF_STARTED") }, searchHistoryId: { not: null } },
      ],
    };
    // Estimate complete-read work before opening the snapshot so its transaction
    // budget grows with the full filtered history. These counts are never used to
    // stop fetching; new matching rows are still included by the snapshot reads.
    phase = "complete_preflight";
    const preflightAt = Date.now();
    const readVolume = complete || overview ? await Promise.all([
      complete && stages.length && !isOperationalGuest ? db.journeyEvent.count({ where: journeyWhereFor(scopedJourneyOwner) }) : Promise.resolve(0),
      complete && allowed.has("SEARCH_COMPLETED") ? db.searchHistory.count({ where: searchWhere }) : Promise.resolve(0),
      complete && canReadHandoffs ? db.redirectLog.count({ where: handoffWhere }) : Promise.resolve(0),
      readAccountActivity ? db.analyticsEvent.count({ where: accountAnalyticsWhere }) : Promise.resolve(0),
      candidateVisitors
        ? db.visitor.count({ where: candidateVisitors }) : Promise.resolve(0),
      complete && auditWhere ? db.adminAuditLog.count({ where: auditWhere }) : Promise.resolve(0),
      complete && behavioralWhere ? db.analyticsEvent.count({ where: behavioralWhere }) : Promise.resolve(0),
      complete && readPages ? db.$queryRaw<Array<{ total: bigint }>>(customerPageOwnerHistorySql(pageOwner, pageVisibility, null))
        .then(rows => Number(rows[0].total)) : Promise.resolve(0),
    ]) : null;
    preflightMilliseconds = Date.now() - preflightAt;
    const transactionTimeout = readVolume
      ? completeActivityReadTimeout([...readVolume.slice(0, 4), ...readVolume.slice(5)], readVolume[4])
      : 30_000;
    phase = "activity_snapshot";
    const snapshotAt = Date.now();

    // A repeatable-read snapshot keeps canonical + legacy de-duplication stable
    // when a source record and its JourneyEvent are inserted concurrently.
    // The timeline, all totals and every visitor-ID batch observe one snapshot.
    const [journey, searches, handoffs, analytics, customerPages, audits, adminNavigation, canonicalCounts, legacySearchTotal, legacyHandoffTotal, journeysTracked, pagesVisited,
      operationalHandoffLinks, journeyHandoffLinks, accountActivityTotal, auditTotal, adminNavigationTotal, searchProducts] =
      await db.$transaction(async tx => {
        // A consent or account change between identity resolution and the
        // repeatable-read snapshot must not broaden the merged guest history.
        if (associatedSessions.length && (await canonicalSessions(tx)).join(",") !== associatedSessions.join(",")) {
          throw new Error("Guest session ownership changed");
        }
        // Resolve or withhold a signed origin inside the same snapshot as
        // paging and totals, before selecting rows.
        const changed = canReadHandoffs
          ? await tx.$queryRaw<Array<{ id: string; originId: string | null }>>(
            guestHandoffOwnershipChangesSql(isOperationalGuest ? [id] : associatedSessions, environment, window,
              isOperationalGuest ? undefined : { kind, id }),
          ) : [];
        const included = changed.filter(row => isOperationalGuest && row.originId === id).map(row => row.id);
        const excluded = changed.filter(row => !isOperationalGuest || row.originId !== id).map(row => row.id);
        const snapshotRedirectOwner: Prisma.RedirectLogWhereInput = included.length || excluded.length ? {
          OR: [{ AND: [redirectOwner, ...(excluded.length ? [{ id: { notIn: excluded } }] : [])] },
            ...(included.length ? [{ id: { in: included } }] : [])],
        } : redirectOwner;
        // A consented event can still be retained for the request's Analytics
        // context. Its provider-handoff record belongs to the verified origin.
        const snapshotJourneyOwner: Prisma.JourneyEventWhereInput = !isOperationalGuest && excluded.length
          ? { AND: [scopedJourneyOwner, { OR: [{ redirectLogId: null }, { redirectLogId: { notIn: excluded } }] }] }
          : scopedJourneyOwner;
        const journeyWhere = journeyWhereFor(snapshotJourneyOwner);
        const handoffScope = handoffScopeFor(snapshotRedirectOwner);
        const snapshotHandoffWhere = handoffWhereFor(handoffScope, snapshotJourneyOwner);
        const counts = new Map<string, number>();
        const searchProducts = { flights: 0, hotels: 0, cars: 0, other: 0, packages: 0 };
        const distinctTrackedSearchCount = isOperationalGuest ? 0 : await countTrackedSearchJourneys(tx, {
          from: window.gte?.toISOString() ?? "1970-01-01T00:00:00.000Z",
          to: window.lt?.toISOString() ?? new Date().toISOString(),
          environment,
          identity: kind === "user" ? "registered" : "guest",
          ...(kind === "user" ? { userId: id } : { visitorId: id }),
          ...(product ? { product } : {}),
        }, stages, filters.q);
        const countVisitorBatch = async (visitorIds: string[]) => {
          if (!visitorIds.length) return;
          // Count only events whose referenced records belong to the same authorized
          // visitor as their journey. Reuse the exact stage/date/product/text filters.
          const validEvents: Prisma.JourneyEventWhereInput = {
            AND: [journeyWhere, primaryReferenceRequired,
              { OR: visitorIds.map(visitorId => canonicalForVisitor(visitorId)) }],
          };
          const grouped = await tx.journeyEvent.groupBy({
            by: ["type"],
            where: validEvents,
            _count: { _all: true },
          });
          for (const row of grouped) {
            counts.set(row.type, (counts.get(row.type) ?? 0) + row._count._all);
          }
          if (includeSearchProducts && allowed.has("SEARCH_COMPLETED")) {
            // The display product uses the event value, then its exact search.
            // Count with the same fallback without downloading search history.
            const totals = await Promise.all((["FLIGHT", "HOTEL", "CAR", "PACKAGE"] as const).map(product => tx.journeyEvent.count({
              where: { AND: [validEvents, { type: "SEARCH_COMPLETED" }, { OR: [
                { product }, { product: null, searchHistory: { is: { type: product } } },
              ] }] },
            })));
            searchProducts.flights += totals[0];
            searchProducts.hotels += totals[1];
            searchProducts.cars += totals[2];
            searchProducts.packages += totals[3];
            searchProducts.other += (grouped.find(row => row.type === "SEARCH_COMPLETED")?._count._all ?? 0)
              - totals.reduce((total, count) => total + count, 0);
          }
        };
        phase = "journey_ownership_counts";
        if (stages.length && !isOperationalGuest) {
          if (kind === "guest") {
            await countVisitorBatch([id]);
          } else {
            // Only candidate visitors with matching stage/time events need
            // reference-ownership checks. The final count still revalidates
            // every event and its referenced record against this same visitor.
            // Keep batches bounded; no visitor or event count is capped.
            let lastVisitorId: string | null = null;
            const candidateAt = Date.now();
            for (;;) {
              const batch: Array<{ id: string }> = await tx.visitor.findMany({
                where: candidateVisitors!,
                select: { id: true },
                orderBy: { id: "asc" },
                take: 100,
                ...(lastVisitorId ? { cursor: { id: lastVisitorId }, skip: 1 } : {}),
              });
              if (!batch.length) break;
              candidateBatches++;
              await countVisitorBatch(batch.map(visitor => visitor.id));
              if (batch.length < 100) break;
              lastVisitorId = batch[batch.length - 1].id;
            }
            candidateMilliseconds = Date.now() - candidateAt;
          }
        }

        phase = "activity_source_reads";
        // A malformed canonical link must not mask the valid underlying log.
        // Guests have a fixed visitor predicate in the SQL exclusion above.
        // Registered accounts can have several visitors, so compare their
        // candidate replacements with the already validated per-visitor counts.
        // Only inconsistent histories need bounded projection-based fallback;
        // ordinary reads retain their database totals and short source slices.
        const replacementStages = stages.filter(stage => stage === "SEARCH_COMPLETED" || stage === "PROVIDER_HANDOFF_STARTED");
        const replacementCounts = kind === "user" && replacementStages.length
          ? await tx.journeyEvent.groupBy({ by: ["type"],
              where: { AND: [journeyWhere, primaryReferenceRequired, { type: { in: replacementStages } }] },
              _count: { _all: true } }) : [];
        const needsReplacementValidation = (stage: "SEARCH_COMPLETED" | "PROVIDER_HANDOFF_STARTED") =>
          (replacementCounts.find(row => row.type === stage)?._count._all ?? 0) > (counts.get(stage) ?? 0);
        const validateSearchReplacements = needsReplacementValidation("SEARCH_COMPLETED");
        const validateHandoffReplacements = needsReplacementValidation("PROVIDER_HANDOFF_STARTED");
        const replacementWhere = (stage: "SEARCH_COMPLETED" | "PROVIDER_HANDOFF_STARTED") =>
          excludeCanonicalLegacyRows(stage, snapshotJourneyOwner, window, productEventFilter, eventQ).journeyEvents.none;
        const hasNoValidReplacement = (row: { journeyEvents?: JourneyEventRecord[] }) => {
          if (!row.journeyEvents) throw new Error("Missing canonical replacement evidence");
          return !row.journeyEvents.some(event => toAdminJourneyActivity(event, kind, id) !== null);
        };
        const searchEligible = (row: { journeyEvents?: JourneyEventRecord[] }) =>
          !validateSearchReplacements || hasNoValidReplacement(row);
        const handoffEligible = (row: { journeyEvents?: JourneyEventRecord[] }) =>
          !validateHandoffReplacements || hasNoValidReplacement(row);
        const searchSelect = { id: true, userId: true, type: true, origin: true, destination: true, status: true, resultCount: true, query: true, createdAt: true } as const;
        const handoffSelect = { id: true, type: true, provider: true, route: true, metadata: true, createdAt: true } as const;
        type SearchSourceRow = Prisma.SearchHistoryGetPayload<{ select: typeof searchSelect }> & { journeyEvents?: JourneyEventRecord[] };
        type HandoffSourceRow = Prisma.RedirectLogGetPayload<{ select: typeof handoffSelect }> & { journeyEvents?: JourneyEventRecord[] };
        const readSearchBatch = (after: ActivityCursor | undefined, take: number): Promise<SearchSourceRow[]> => {
          const args = {
            where: { AND: [validateSearchReplacements ? searchScope : searchWhere, sourceActivitySeek(after, "s", order)] },
            orderBy: [{ createdAt: createdAtDirection }, { id: "asc" as const }], take,
          } satisfies Prisma.SearchHistoryFindManyArgs;
          return validateSearchReplacements
            ? tx.searchHistory.findMany({ ...args, select: { ...searchSelect,
                journeyEvents: { where: replacementWhere("SEARCH_COMPLETED"), select: journeySelect } } })
            : tx.searchHistory.findMany({ ...args, select: searchSelect });
        };
        const readHandoffBatch = (after: ActivityCursor | undefined, take: number): Promise<HandoffSourceRow[]> => {
          const args = {
            where: { AND: [validateHandoffReplacements ? handoffScope : snapshotHandoffWhere, sourceActivitySeek(after, "r", order)] },
            orderBy: [{ createdAt: createdAtDirection }, { id: "asc" as const }], take,
          } satisfies Prisma.RedirectLogFindManyArgs;
          return validateHandoffReplacements
            ? tx.redirectLog.findMany({ ...args, select: { ...handoffSelect,
                journeyEvents: { where: replacementWhere("PROVIDER_HANDOFF_STARTED"), select: journeySelect } } })
            : tx.redirectLog.findMany({ ...args, select: handoffSelect });
        };
        const readSearchTotals = async () => {
          if (!allowed.has("SEARCH_COMPLETED")) return { total: 0, products: [] };
          if (!validateSearchReplacements) {
            const [total, products] = await Promise.all([
              tx.searchHistory.count({ where: searchWhere }),
              includeSearchProducts ? tx.searchHistory.groupBy({ by: ["type"], where: searchWhere, _count: { _all: true } }) : Promise.resolve([]),
            ]);
            return { total, products };
          }
          const products = new Map<string, number>();
          const total = await countEligibleActivitySource("s", readSearchBatch, row => {
            if (!searchEligible(row)) return false;
            if (includeSearchProducts) products.set(row.type, (products.get(row.type) ?? 0) + 1);
            return true;
          });
          return { total, products: [...products].map(([type, count]) => ({ type, _count: { _all: count } })) };
        };
        // Complete reads drain sources in bounded batches. Overview and paged
        // reads retain only enough eligible rows for their merged result, even
        // when projection removes an entire raw batch of linked duplicates.
        const readSource = <T extends ActivitySourceRow>(
          prefix: ActivitySourcePrefix,
          fetchBatch: (after: ActivityCursor | undefined, take: number) => Promise<T[]>,
          eligible: (row: T) => boolean = () => true,
        ): Promise<T[]> => complete
          ? readCompleteActivitySource(prefix, fetchBatch)
          : readEligibleActivitySource(prefix, fetchBatch, eligible, sourceLimit, cursor);
        // Page and account events compete in one chronological source. The
        // overview has five latest actions globally, without category quotas.
        const analyticsSelect = { id: true, type: true, name: true, metadata: true, createdAt: true, userId: true, visitorId: true } as const;
        const enrichEssentialAudits = async (rows: AnalyticsActivityRecord[]): Promise<AnalyticsActivityRecord[]> => {
          const candidates = new Map(rows.flatMap(row => {
            const link = essentialAuditLink(row, kind, id, environment);
            return link ? [[link.eventKey, link] as const] : [];
          }));
          if (!candidates.size) return rows;
          const keys = [...candidates].filter(([, link]) => allowed.has(link.type)).map(([key]) => key);
          // eventKey is unique and indexed. One lookup per existing <=500-row
          // source batch shares the same snapshot and full canonical view.
          // Never add a cursor: a replacement on an earlier/later page must
          // still prevent a second presentation of the same account action.
          const replacements = keys.length ? await tx.journeyEvent.findMany({
            where: { AND: [journeyWhere, { eventKey: { in: keys } }] },
            orderBy: { id: "asc" }, take: keys.length, select: { ...journeySelect, eventKey: true },
          }) : [];
          const eligible = new Set<string>();
          for (const event of replacements) {
            const link = candidates.get(event.eventKey);
            if (!link || event.type !== link.type || !toAdminJourneyActivity(event, kind, id)) continue;
            const exact = link.kind === "immutable" ? matchesImmutableAccountAudit(event, link, environment)
              : event.journey.id === link.journeyId && event.searchHistoryId === link.searchHistoryId;
            if (exact) {
              eligible.add(event.eventKey);
            }
          }
          return rows.map(row => {
            const link = essentialAuditLink(row, kind, id, environment);
            return link ? { ...row, essentialAuditReplacement: eligible.has(link.eventKey) } : row;
          });
        };
        const readAnalyticsBatch = async (where: Prisma.AnalyticsEventWhereInput, after: ActivityCursor | undefined, take: number) =>
          enrichEssentialAudits(await tx.analyticsEvent.findMany({
            where: { AND: [where, sourceActivitySeek(after, "e", order)] },
            orderBy: [{ createdAt: createdAtDirection }, { id: "asc" }], take, select: analyticsSelect,
          }));
        const readAnalytics = () => readAccountActivity ? readSource("e", (after, take) => readAnalyticsBatch(accountAnalyticsWhere, after, take),
          row => analyticsActivityRow(row, environment) !== null) : Promise.resolve([]);
        const readCustomerPages = async () => {
          if (!readPages) return { rows: [], total: 0 };
          if (complete) {
            const rows = await readCompleteActivitySource("e", (after, take) => tx.$queryRaw<AnalyticsActivityRecord[]>(
              customerPageOwnerHistorySql(pageOwner, pageVisibility, { take, total: false, cursor: after, order }),
            ));
            return { rows, total: rows.length };
          }
          const take = pageHistory ? ACTIVITY_PAGE_SIZE : sourceLimit;
          const skip = pageHistory ? (pageHistory.page - 1) * ACTIVITY_PAGE_SIZE : 0;
          const rows = await tx.$queryRaw<Array<AnalyticsActivityRecord & { total: bigint }>>(
            customerPageOwnerHistorySql(pageOwner, pageVisibility, { take, skip, total: true, cursor, order: pageHistory ? "newest" : order }),
          );
          return { rows: rows.filter(row => row.id !== null), total: Number(rows[0].total) };
        };
        const [pageJourney, pageSearches, pageHandoffs, pageAnalytics, pageCustomers, pageAudits, pageAdminNavigation, searchTotals, handoffTotal, securityAuditTotal, behavioralTotal] = await Promise.all([
          stages.length && !isOperationalGuest ? readSource("j", (after, take) => tx.journeyEvent.findMany({
            where: { AND: [journeyWhere, sourceActivitySeek(after, "j", order)] },
            orderBy: [{ createdAt: createdAtDirection }, { id: "asc" }],
            take, select: journeySelect,
          }), row => toAdminJourneyActivity(row, kind, id) !== null) : Promise.resolve([]),
          allowed.has("SEARCH_COMPLETED") ? readSource("s", readSearchBatch, searchEligible).then(rows => rows.filter(searchEligible)) : Promise.resolve([]),
          canReadHandoffs ? readSource("r", readHandoffBatch, handoffEligible).then(rows => rows.filter(handoffEligible)) : Promise.resolve([]),
          readAnalytics(),
          readCustomerPages(),
          auditWhere ? readSource("a", (after, take) => tx.adminAuditLog.findMany({
            where: { AND: [auditWhere, sourceActivitySeek(after, "a", order)] },
            select: { id: true, action: true, targetType: true, createdAt: true },
            orderBy: [{ createdAt: createdAtDirection }, { id: "asc" }], take,
          })) : Promise.resolve([]),
          behavioralWhere ? readSource("e", (after, take) => tx.analyticsEvent.findMany({
            where: { AND: [behavioralWhere, sourceActivitySeek(after, "e", order)] },
            select: { id: true, createdAt: true, metadata: true },
            orderBy: [{ createdAt: createdAtDirection }, { id: "asc" }], take,
          }), row => toAdminBehavioralHistoryRow(row) !== null) : Promise.resolve([]),
          readSearchTotals(),
          canReadHandoffs ? validateHandoffReplacements
            ? countEligibleActivitySource("r", readHandoffBatch, handoffEligible)
            : tx.redirectLog.count({ where: snapshotHandoffWhere }) : Promise.resolve(0),
          auditWhere ? tx.adminAuditLog.count({ where: auditWhere }) : Promise.resolve(0),
          behavioralWhere ? tx.analyticsEvent.count({ where: behavioralWhere }) : Promise.resolve(0),
        ]);
        for (const row of searchTotals.products) {
          const key = row.type === "FLIGHT" ? "flights" : row.type === "HOTEL" ? "hotels" : row.type === "CAR" ? "cars" : row.type === "PACKAGE" ? "packages" : "other";
          searchProducts[key] += row._count._all;
        }
        // Counts use exactly the same enriched audit eligibility as page filling
        // and final projection. Travel/page history remain database aggregates;
        // this scan retains one 500-row batch and its replacement evidence.
        const accountTotal = !readAccountActivity ? 0 : complete
          ? pageAnalytics.filter(row => analyticsActivityRow(row, environment) !== null).length
          : await countEligibleActivitySource("e", (after, take) => readAnalyticsBatch(accountAnalyticsWhere, after, take),
            row => analyticsActivityRow(row, environment) !== null);
        // Resolve only rows already authorized by the identity/environment
        // scope. Bound the SQL parameter count without losing complete history.
        async function readHandoffLinks(ids: string[], includeCanonical: boolean) {
          const verified = new Map<string, string>();
          for (let offset = 0; offset < ids.length; offset += 500) {
            const links = await tx.$queryRaw<Array<{ id: string; searchHistoryId: string | null }>>(
              handoffEvidenceForActivitySql(ids.slice(offset, offset + 500), environment, includeCanonical),
            );
            for (const link of links) if (link.searchHistoryId) verified.set(link.id, link.searchHistoryId);
          }
          return verified;
        }
        const operationalHandoffLinks = await readHandoffLinks(pageHandoffs.map(row => row.id), false);
        const journeyHandoffIds = pageJourney.flatMap(event => event.type === "PROVIDER_HANDOFF_STARTED"
          && event.redirectLogId && toAdminJourneyActivity(event, kind, id) ? [event.redirectLogId] : []);
        const journeyHandoffLinks = await readHandoffLinks(journeyHandoffIds, true);
        return [pageJourney, pageSearches, pageHandoffs, pageAnalytics, pageCustomers.rows, pageAudits, pageAdminNavigation, counts, searchTotals.total, handoffTotal, distinctTrackedSearchCount, pageCustomers.total,
          operationalHandoffLinks, journeyHandoffLinks, accountTotal, securityAuditTotal, behavioralTotal, searchProducts] as const;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: transactionTimeout });
    snapshotMilliseconds = Date.now() - snapshotAt;

    const summary: IdentityActivitySummary = {
      pagesVisited,
      recordedActions: [...canonicalCounts.values()].reduce((total, count) => total + count, 0)
        + legacySearchTotal + legacyHandoffTotal + pagesVisited + accountActivityTotal + auditTotal + adminNavigationTotal,
      searches: (canonicalCounts.get("SEARCH_COMPLETED") ?? 0) + legacySearchTotal,
      resultsViewed: canonicalCounts.get("RESULTS_VIEWED") ?? 0,
      offersSelected: canonicalCounts.get("OFFER_SELECTED") ?? 0,
      providerHandoffs: (canonicalCounts.get("PROVIDER_HANDOFF_STARTED") ?? 0) + legacyHandoffTotal,
      journeysTracked,
      ...(includeSearchProducts ? { searchProducts: {
        flights: searchProducts.flights, hotels: searchProducts.hotels, cars: searchProducts.cars, other: searchProducts.other,
        ...(searchProducts.packages ? { packages: searchProducts.packages } : {}),
      } } : {}),
    };

    const canonical = journey.flatMap(event => {
      // All eligible canonical stages are visible to the authorized activity
      // reader; the existing five top-level metrics still count only their
      // original funnel categories. Never turn an account audit into a journey.
      let row = toAdminJourneyActivity(event, kind, id);
      if (!row) return [];
      const isHandoff = event.type === "PROVIDER_HANDOFF_STARTED";
      const verifiedHandoffLink = isHandoff && event.redirectLogId ? journeyHandoffLinks.get(event.redirectLogId) ?? null : null;
      const rejectedHandoffLink = isHandoff && event.searchHistoryId && verifiedHandoffLink !== event.searchHistoryId;
      const search = rejectedHandoffLink ? null : event.searchHistory;
      if (rejectedHandoffLink) row = toAdminJourneyActivity({ ...event, searchHistoryId: null, searchHistory: null }, kind, id);
      const handoffMetadata = isHandoff ? event.redirectLog?.metadata : undefined;
      const handoffPlatform = safeSearchPlatform(handoffMetadata);
      const handoffWebPlatform = recordedOperationalWebPlatform(handoffMetadata);
      const actionPlatform = handoffPlatform ?? safeSearchPlatform(event.metadata);
      const isPriceAlert = isPriceAlertJourneyStage(event.type);
      const exactPriceAlert = isPriceAlert && (event.metadata as Record<string, unknown> | null)?.recordPurpose === optionalAnalyticsPurpose;
      const searchPlatform = isHandoff || exactPriceAlert ? null : safeSearchPlatform(search?.query);
      const reportedActionPlatform = handoffWebPlatform || handoffPlatform === "IOS" || handoffPlatform === "ANDROID"
        ? undefined : isPriceAlert ? reportedPriceAlertWebPlatform(event.metadata) : safeReportedActionPlatform(event.metadata);
      return row ? [{
        ...row,
        ...(isHandoff && event.redirectLogId ? exactTravelNetwork("handoff", event.redirectLogId, handoffMetadata, environment)
          : event.type === "SEARCH_COMPLETED" && event.searchHistoryId
            ? exactTravelNetwork("search", event.searchHistoryId, search?.query, environment) : {}),
        ...(isHandoff && !event.searchHistoryId ? { searchHistoryId: verifiedHandoffLink } : {}),
        platform: actionPlatform ?? searchPlatform,
        webPlatform: handoffWebPlatform ?? recordedOperationalWebPlatform(actionPlatform ? event.metadata : isHandoff ? null : search?.query),
        ...(actionPlatform || (!isHandoff && !exactPriceAlert && search) ? { platformSource: actionPlatform ? "action" as const : "search" as const } : {}),
        ...(reportedActionPlatform ? { reportedActionPlatform } : {}),
        resultCount: search?.resultCount ?? null,
        hotelPropertyCount: recordedHotelPropertyCount(search?.type, search?.query, search?.resultCount),
      }] : [];
    });
    const legacy: ActivityRow[] = [
      ...searches.map(s => ({
        id: "s-" + s.id, stage: "SEARCH_COMPLETED" as const, product: s.type,
        interface: "customer" as const,
        searchHistoryId: s.id, dedupeKey: "search:" + s.id,
        platform: safeSearchPlatform(s.query), webPlatform: recordedOperationalWebPlatform(s.query), resultCount: s.resultCount,
        platformSource: "search" as const, ...recordedSearchContext(s),
        ...exactTravelNetwork("search", s.id, s.query, environment),
        hotelPropertyCount: recordedHotelPropertyCount(s.type, s.query, s.resultCount),
        label: "Search completed", detail: [s.type, [s.origin, s.destination].filter(Boolean).join(" → "), s.status].filter(Boolean).join(" · "),
        at: s.createdAt,
      })),
      ...handoffs.map(r => ({
        id: "r-" + r.id, stage: "PROVIDER_HANDOFF_STARTED" as const, product: r.type, provider: r.provider,
        interface: "customer" as const,
        redirectLogId: r.id, dedupeKey: "handoff:" + r.id,
        platform: safeSearchPlatform(r.metadata), webPlatform: recordedOperationalWebPlatform(r.metadata), platformSource: "action" as const,
        searchHistoryId: operationalHandoffLinks.get(r.id) ?? null,
        ...exactTravelNetwork("handoff", r.id, r.metadata, environment),
        label: "Provider handoff started", detail: [r.type, r.route, r.provider].filter(Boolean).join(" · "),
        at: r.createdAt,
      })),
      ...analytics.flatMap<ActivityRow>(a => {
        const row = analyticsActivityRow(a, environment, kind === "guest");
        return row ? [row] : [];
      }),
      ...customerPages.flatMap(row => toAdminPageView(row, environment, kind === "guest") ?? []),
      ...audits.flatMap(row => toAdminSecurityAuditActivity(row) ?? []),
      ...adminNavigation.flatMap(row => toAdminBehavioralHistoryRow(row) ?? []),
    ];
    const sorted = mergeAdminActivity(canonical, legacy, canonical.length + legacy.length, order);
    const page = complete ? sorted : sorted.slice(0, overview ? ACTIVITY_OVERVIEW_LIMIT : ACTIVITY_PAGE_SIZE);
    const last = page.at(-1);
    const hasMore = !complete && !overview && !pageHistory && sorted.length > ACTIVITY_PAGE_SIZE;

    const totalMilliseconds = Date.now() - startedAt;
    if (totalMilliseconds > 2_000) {
      // Aggregate-only timings. No IDs, names, emails, raw filters or
      // customer records in logs; log only unusually slow activity reads.
      console.warn("[admin-identity-activity] slow read", {
        kind, mode: readMode, phase: "complete", totalMilliseconds,
        preflightMilliseconds, snapshotMilliseconds, candidateMilliseconds,
        candidateBatches, canonicalEvents: journey.length,
        recordedEvents: sorted.length,
      });
    }
    let accountLastSeen: Date | null = null;
    let lastSeenAvailable = true;
    if (account) {
      try {
        // This is the exact unfiltered observation expression used by Users Directory.
        // A login/heartbeat is a last-seen observation, NOT a search/journey event.
        const [observation] = await db.$queryRaw<Array<{ lastSeenAt: Date | null }>>(Prisma.sql`
          SELECT ${adminRegisteredLastSeenSql(environment)} AS "lastSeenAt"
          FROM "User" u WHERE u."id" = ${id}
        `);
        if (!observation) throw new Error("Recorded account observation missing");
        accountLastSeen = observation.lastSeenAt;
      } catch {
        lastSeenAvailable = false;
      }
    }
    return {
      status: "ok",
      data: {
        id, kind, environment,
        ...(behavioralScope ? { adminNavigationAvailable: true } : {}),
        title: kind === "guest" ? "Guest" : account?.name || account?.email || "Registered user",
        email: account?.email ?? null,
        role: account?.role ?? null,
        status: account?.status ?? "Anonymous",
        firstSeenAt: account?.createdAt ?? visitor?.firstSeenAt ?? operationalFirstSeen!,
        lastSeenAt: account ? accountLastSeen : visitor?.lastSeenAt ?? operationalLastSeen ?? latestVisibleActivityAt(page),
        lastSeenAvailable,
        source: kind === "user" ? "account" : isOperationalGuest ? "operational" : "visitor",
        events: page,
        summary,
        nextCursor: hasMore && last ? encodeActivityCursor(last, kind, id, filters, environment) : null,
      },
    };
  } catch (error) {
    // Log a stage and safe error category, never raw SQL, identifiers or
    // customer attributes. Database infrastructure logs capture the detail.
    const category = error instanceof Error ? error.name : "UnknownError";
    console.error("[admin-identity-activity] query unavailable", {
      kind, mode: readMode, phase, category, elapsedMilliseconds: Date.now() - startedAt,
      preflightMilliseconds, candidateMilliseconds, candidateBatches,
    });
    return { status: "unavailable" };
  }
}
