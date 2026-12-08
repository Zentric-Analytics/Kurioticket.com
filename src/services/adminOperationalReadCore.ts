import { readPackageSearchRecord } from "@/lib/deals/packageSearchRecord";
import { recordedHotelPropertyCount } from "@/lib/hotels/hotelResultAccounting";
import { recordedPackageStageIp, recordedPackageStageLocation, recordedSearchGeography, recordedSearchNetwork } from "@/lib/searchNetworkObservation";
import { networkLocationRecordedIp, readNetworkLocationObservation } from "@/lib/networkLocationObservation";
import { applicationMetadata } from "@/lib/application-source";
import { handoffCorrelationReason, handoffEvidenceDetailSql, handoffEvidenceListSql, handoffOperationalSessionId, type HandoffCorrelationEvidence, type HandoffEvidenceRow } from "./adminHandoffEvidence";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { hasRecordedGuestSessionEvidence, operationalGuestRowSql } from "@/lib/adminGuestSessionOwnership";
import { eligibleLinkedVisitorWhere } from "@/lib/adminIdentityJourney";
import { recordedOperationalWebPlatform } from "@/lib/adminDevicePlatform";
import { providerHandoffSourcePage } from "@/lib/providerHandoffSourcePage";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import { classifyProviderIssue, providerSearchService } from "@/services/searchFailureDiagnostics";
import { recordedBotSearchRows } from "./recordedBotSearchHistory";
import {
  encodeAdminOperationalCursor,
  parseAdminDeletionQuery,
  parseAdminHandoffQuery,
  parseAdminOperationalEnvironment,
  parseAdminOperationalId,
  parseAdminSearchActivityQuery,
  parseAdminSearchQuery,
  parseAdminSupportQuery,
  type AdminDeletionListItem,
  type AdminDeletionScope,
  type AdminHandoffDetail,
  type AdminHandoffRead,
  type AdminHandoffScope,
  type AdminOperationalIdentity,
  type AdminOperationalList,
  type AdminOperationalResult,
  type AdminSearchActivityDetail,
  type AdminSearchActivityRead,
  type AdminSearchActivityScope,
  type AdminSearchDetail,
  type AdminSearchLocation,
  type AdminSearchDiagnostic,
  type AdminSearchProviderDiagnostic,
  type AdminSearchRead,
  type AdminSearchScope,
  type AdminSearchSummary,
  type AdminSupportDetail,
  type AdminSupportListItem,
  type AdminSupportScope,
} from "./adminOperationalReadContract";

type SearchScope = AdminSearchScope | AdminSearchActivityScope;
type SearchDetailFields = Omit<AdminSearchDetail, keyof AdminSearchRead>;

export type AdminOperationalDatabase = Pick<PrismaClient, "searchHistory" | "apiProviderLog" | "redirectLog" | "supportTicket" | "accountDeletionRequest" | "user" | "visitor" | "$queryRaw">;
type Dependencies = {
  authorize: () => Promise<boolean>;
  database: () => AdminOperationalDatabase | null;
  environment: () => PublicEnvironment;
};

const recordedVisitorSelect = {
  consentStatus: true, trackingDisabledAt: true, currentUserId: true,
  identityLinks: { select: { userId: true }, take: 2 },
} satisfies Prisma.VisitorSelect;

function packageStageGeography(stage: AdminSearchLocation, child: AdminSearchLocation, sameIp: boolean): AdminSearchLocation {
  if (!stage.observation) return child;
  // A child may finish country resolution first. The country and the reveal
  // reference must still describe the same execution and observed address.
  if (!stage.countryCode && child.countryCode && sameIp && child.observation?.observedAt === stage.observation.observedAt) {
    return child;
  }
  return stage;
}

const searchSelect = {
  id: true, requestId: true, userId: true, visitorId: true, type: true, origin: true, destination: true,
  checkIn: true, checkOut: true, query: true, resultCount: true, latencyMs: true, status: true, createdAt: true,
  visitor: { select: recordedVisitorSelect },
  journeyEvents: { where: { provider: { not: null } }, select: { provider: true }, take: 20 },
} satisfies Prisma.SearchHistorySelect;
type SearchRow = Prisma.SearchHistoryGetPayload<{ select: typeof searchSelect }>;

const handoffSelect = {
  id: true, userId: true, visitorId: true, type: true, provider: true, route: true, price: true, currency: true,
  sourcePage: true, destinationUrl: true, metadata: true, createdAt: true,
  visitor: { select: recordedVisitorSelect },
} satisfies Prisma.RedirectLogSelect;
type HandoffRow = Prisma.RedirectLogGetPayload<{ select: typeof handoffSelect }>;

const supportListSelect = {
  id: true, userId: true, email: true, subject: true, category: true, status: true, priority: true, createdAt: true, updatedAt: true,
  _count: { select: { messages: true } },
} satisfies Prisma.SupportTicketSelect;
type SupportListRow = Prisma.SupportTicketGetPayload<{ select: typeof supportListSelect }>;

const supportDetailSelect = {
  ...supportListSelect,
  sourceContext: true,
  user: { select: { id: true, email: true, name: true } },
  messages: { select: { id: true, author: true, body: true, createdAt: true }, orderBy: { createdAt: "asc" as const } },
} satisfies Prisma.SupportTicketSelect;

const deletionSelect = {
  id: true, userId: true, email: true, status: true, requestedAt: true, deletionScheduledAt: true, cancelledAt: true,
  completedAt: true, supportTicketId: true, adminNotificationId: true, reviewNotes: true,
  user: { select: { email: true, name: true, role: true, status: true } },
} satisfies Prisma.AccountDeletionRequestSelect;
type DeletionRow = Prisma.AccountDeletionRequestGetPayload<{ select: typeof deletionSelect }>;

function text(value: unknown, max = 256) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) || null : null;
}

function jsonRecord(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Use only stored crawler attribution, never infer a bot from IP or missing identity. */
export function recordedSearchCrawler(value: Prisma.JsonValue | null): AdminSearchDetail["crawler"] {
  const query = jsonRecord(value);
  if (applicationMetadata(query).applicationSource !== "BOT") return null;

  const safeName = (raw: unknown) => {
    if (typeof raw !== "string") return null;
    const name = raw.trim().toUpperCase();
    return name.length >= 2 && name.length <= 64
      && /^[A-Z0-9][A-Z0-9_-]*$/.test(name)
      && name !== "UNKNOWN" && name !== "BOT" ? name : null;
  };
  const identified = safeName(query.identifiedCrawler);
  const verified = safeName(query.verifiedCrawler);
  const name = identified ?? verified;
  // An old DNS-verified row may contain only verifiedCrawler. Never promote
  // User-Agent-only or contradictory metadata to verified status.
  const evidence = name && verified === name && query.crawlerEvidence === "VERIFIED_IP_RANGE"
    ? "VERIFIED_IP_RANGE" as const
    : name && verified === name
    && (query.crawlerEvidence === "VERIFIED_DNS"
      || (query.crawlerEvidence == null && verified))
    ? "VERIFIED_DNS" as const
    : name && query.crawlerEvidence === "DECLARED_USER_AGENT"
      ? "DECLARED_USER_AGENT" as const
      : null;
  return { name, evidence };
}

function identity(userId: string | null, visitorId: string | null, operationalSessionId?: string | null): AdminOperationalIdentity {
  return { kind: userId ? "registered" : visitorId || operationalSessionId ? "guest" : "unattributed", userId, visitorId };
}

function attributableVisitorId(
  visitorId: string | null,
  visitor: { consentStatus: string; trackingDisabledAt: Date | null } | null,
) {
  return visitorId && visitor?.consentStatus === "GRANTED" && visitor.trackingDisabledAt === null ? visitorId : null;
}

function recordedIdentity(
  row: Pick<SearchRow, "userId" | "visitorId" | "visitor" | "createdAt">,
  metadata: Prisma.JsonValue | null,
  activityInCurrentEnvironment: boolean,
  suppressObservedGuest = false,
): AdminOperationalIdentity {
  const { userId, visitor } = row;
  const links = visitor?.identityLinks ?? [];
  const conflictingVisitor = userId && visitor &&
    ((visitor.currentUserId && visitor.currentUserId !== userId) || links.some(link => link.userId !== userId));
  const visitorId = conflictingVisitor ? null : attributableVisitorId(row.visitorId, visitor);
  // A retired visitor ID stays ineligible; only the separate recorded signed
  // operational session can provide a necessary-history destination.
  const retiredOperational = visitor?.consentStatus === "WITHDRAWN" && visitor.trackingDisabledAt !== null
    && visitor.currentUserId === null && links.length === 0 && hasRecordedGuestSessionEvidence(metadata, row.createdAt);
  const operationalGuestId = !suppressObservedGuest && !userId && (!row.visitorId || retiredOperational) ? handoffOperationalSessionId(metadata) : null;
  const recorded = identity(userId, visitorId, operationalGuestId);
  if (operationalGuestId) recorded.guestId = operationalGuestId;
  if (!activityInCurrentEnvironment) return recorded;
  if (userId) recorded.activity = { kind: "user", id: userId };
  else if (operationalGuestId) recorded.activity = { kind: "guest", id: operationalGuestId };
  else if (visitorId && visitor) {
    // Mirror the Activity reader's guest and exclusive account-owner rules.
    // The current destination does not alter the saved, originally guest activity.
    if (visitor.currentUserId === null && links.length === 0) recorded.activity = { kind: "guest", id: visitorId };
    if (visitor.currentUserId && links.length === 1 && links[0].userId === visitor.currentUserId) {
      recorded.activity = { kind: "user", id: visitor.currentUserId };
    }
  }
  return recorded;
}

function safeDomain(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.hostname.slice(0, 253) : null;
  } catch {
    return null;
  }
}

function safeSource(value: Prisma.JsonValue | null) {
  const source = jsonRecord(value);
  const result: AdminSupportDetail["source"] = {};
  for (const key of ["page", "platform", "source", "action"] as const) {
    const value = text(source[key], 80);
    if (value) result[key] = value;
  }
  return result;
}

function dateRange(from: string | null, to: string | null) {
  return from || to ? { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lt: new Date(to) } : {}) } : undefined;
}

function identityWhere(scope: { identity: "all" | "guest" | "registered" | "unattributed"; userId: string | null; visitorId: string | null }) {
  const eligibleVisitor = { consentStatus: "GRANTED" as const, trackingDisabledAt: null };
  // Registered-customer drilldowns must match the activity timeline: include
  // direct records and pre-signup records only from consented, exclusively
  // linked visitors. Leave general identity filters and explicit visitor
  // filters unchanged.
  if (scope.identity === "registered" && scope.userId && !scope.visitorId) {
    return {
      OR: [
        { userId: scope.userId },
        { userId: null, visitor: { is: eligibleLinkedVisitorWhere(scope.userId) } },
      ],
    };
  }
  return {
    ...(scope.identity === "registered" ? { userId: { not: null } } : {}),
    ...(scope.identity === "guest" ? { userId: null, visitor: { is: eligibleVisitor } } : {}),
    ...(scope.identity === "unattributed" ? {
      userId: null,
      OR: [
        { visitorId: null },
        { visitor: { is: { NOT: eligibleVisitor } } },
      ],
    } : {}),
    ...(scope.userId ? { userId: scope.userId } : {}),
    ...(scope.visitorId ? { visitorId: scope.visitorId, visitor: { is: eligibleVisitor } } : {}),
  };
}

function fallbackSearchDiagnostic(row: SearchRow): AdminSearchDiagnostic {
  if (row.status === "SUCCESS" && row.resultCount === 0) {
    return {
      outcome: "ZERO_RESULTS",
      reasonCode: "NO_MATCHING_RESULTS",
      reason: "The search completed without a recorded provider failure but returned no matching results.",
      retryable: false,
      correlation: "legacy_fallback",
      providers: [],
    };
  }
  if (row.status === "SUCCESS") {
    return {
      outcome: "SUCCESS",
      reasonCode: "SEARCH_SUCCEEDED",
      reason: "Search completed successfully.",
      retryable: false,
      correlation: "legacy_fallback",
      providers: [],
    };
  }
  if (row.status === "PARTIAL") {
    return {
      outcome: "PARTIAL",
      reasonCode: "PARTIAL_REASON_UNAVAILABLE",
      reason: "Some providers did not complete successfully, but an exact provider reason was not recorded for this search.",
      retryable: null,
      correlation: "legacy_fallback",
      providers: [],
    };
  }
  return {
    outcome: "FAILED",
    reasonCode: "FAILURE_REASON_UNAVAILABLE",
    reason: "The search failed, but an exact provider reason was not recorded for this search.",
    retryable: null,
    correlation: "legacy_fallback",
    providers: [],
  };
}

function providerDiagnostic(row: {
  provider: string;
  status: string;
  latencyMs: number | null;
  errorMessage: string | null;
  createdAt: Date;
}): AdminSearchProviderDiagnostic {
  if (row.status === "SUCCESS") {
    return {
      provider: text(row.provider, 100) ?? "Unknown provider",
      status: "SUCCESS",
      reasonCode: null,
      reason: "Provider completed successfully.",
      retryable: false,
      latencyMs: row.latencyMs,
      observedAt: row.createdAt.toISOString(),
    };
  }
  if (row.status === "DISABLED") {
    const issue = row.errorMessage ? classifyProviderIssue(row.errorMessage) : null;
    return {
      provider: text(row.provider, 100) ?? "Unknown provider",
      status: "DISABLED",
      reasonCode: issue?.code ?? "PROVIDER_DISABLED",
      reason: issue?.label ?? "Provider was unavailable or disabled for this search.",
      retryable: issue?.retryable ?? false,
      latencyMs: row.latencyMs,
      observedAt: row.createdAt.toISOString(),
    };
  }
  const issue = classifyProviderIssue(row.errorMessage);
  return {
    provider: text(row.provider, 100) ?? "Unknown provider",
    status: row.status === "DEGRADED" ? "DEGRADED" : "FAILED",
    reasonCode: issue.code,
    reason: issue.label,
    retryable: issue.retryable,
    latencyMs: row.latencyMs,
    observedAt: row.createdAt.toISOString(),
  };
}

function exactSearchDiagnostic(row: SearchRow, providers: AdminSearchProviderDiagnostic[]): AdminSearchDiagnostic {
  if (!providers.length) return fallbackSearchDiagnostic(row);
  if (row.status === "SUCCESS" && row.resultCount === 0) {
    return {
      outcome: "ZERO_RESULTS",
      reasonCode: "NO_MATCHING_RESULTS",
      reason: "The search completed without a recorded provider failure but returned no matching results.",
      retryable: false,
      correlation: "exact",
      providers,
    };
  }
  if (row.status === "SUCCESS") {
    return {
      outcome: "SUCCESS",
      reasonCode: "SEARCH_SUCCEEDED",
      reason: "Search completed successfully.",
      retryable: false,
      correlation: "exact",
      providers,
    };
  }
  const issues = providers.filter((provider) => provider.status === "FAILED" || provider.status === "DEGRADED" || provider.status === "DISABLED");
  if (row.status === "PARTIAL") {
    const returnedResults = row.resultCount > 0;
    const successfulProviders = providers.filter((provider) => provider.status === "SUCCESS");
    return {
      outcome: "PARTIAL",
      reasonCode: "PROVIDER_PARTIAL_FAILURE",
      reason: returnedResults
        ? successfulProviders.length
          ? (issues.length === 1
            ? issues[0].provider + " did not complete successfully while another provider returned results."
            : "One or more providers did not complete successfully while another provider returned results.")
          : (issues.length === 1
            ? issues[0].provider + " did not complete successfully, but partial results were returned."
            : "One or more providers did not complete successfully, but partial results were returned.")
        : (issues.length === 1
          ? issues[0].provider + " did not complete successfully, and the search returned no matching results."
          : "One or more providers did not complete successfully, and the search returned no matching results."),
      retryable: issues.some((issue) => issue.retryable === true) ? true : issues.every((issue) => issue.retryable === false) ? false : null,
      correlation: "exact",
      providers,
    };
  }
  const successfulProviders = providers.filter((provider) => provider.status === "SUCCESS");
  if (issues.length === 1 && !successfulProviders.length) {
    return {
      outcome: "FAILED",
      reasonCode: issues[0].reasonCode ?? "PROVIDER_ERROR",
      reason: issues[0].reason,
      retryable: issues[0].retryable,
      correlation: "exact",
      providers,
    };
  }
  if (!issues.length) {
    return {
      outcome: "FAILED",
      reasonCode: "SEARCH_PROCESSING_FAILURE",
      reason: "Providers responded, but the search could not complete during internal result processing.",
      retryable: true,
      correlation: "exact",
      providers,
    };
  }
  if (successfulProviders.length) {
    return {
      outcome: "FAILED",
      reasonCode: "PROVIDER_FAILURE_NO_USABLE_RESULTS",
      reason: "At least one provider responded successfully, but provider failures or unavailable coverage left the search without usable results.",
      retryable: issues.some((issue) => issue.retryable === true) ? true : issues.every((issue) => issue.retryable === false) ? false : null,
      correlation: "exact",
      providers,
    };
  }
  return {
    outcome: "FAILED",
    reasonCode: "ALL_PROVIDERS_UNAVAILABLE",
    reason: "No available provider completed the search successfully.",
    retryable: issues.some((issue) => issue.retryable === true) ? true : issues.every((issue) => issue.retryable === false) ? false : null,
    correlation: "exact",
    providers,
  };
}

type ProviderExecution = { provider: string; status: "SUCCESS" | "DEGRADED" | "FAILED" | "DISABLED" };
type ProviderExecutionLog = ProviderExecution & { service: string; metadata: Prisma.JsonValue | null; createdAt: Date };
function exactProviderSummary(logs: readonly Pick<ProviderExecution, "provider" | "status">[]): NonNullable<AdminSearchRead["providerTelemetry"]> | null {
  const latest = new Map<string, ProviderExecution["status"]>();
  for (const log of logs) {
    const name = text(log.provider, 100);
    if (name) latest.set(name.toLowerCase(), log.status);
  }
  if (!latest.size) return null;
  const statuses = [...latest.values()];
  return {
    total: statuses.length,
    successful: statuses.filter(status => status === "SUCCESS").length,
    failed: statuses.filter(status => status === "FAILED").length,
    degraded: statuses.filter(status => status === "DEGRADED").length,
    disabled: statuses.filter(status => status === "DISABLED").length,
  };
}
const legacyPackageServices = ["package-flight-search", "package-hotel-search", "package-car-search"];

function providerSearchServices(product: SearchRow["type"]) {
  const service = providerSearchService(product);
  return product === "PACKAGE" ? [service, ...legacyPackageServices] : [service];
}

function correlatedProviderLogs(rows: readonly SearchRow[], logs: readonly ProviderExecutionLog[], environment: PublicEnvironment) {
  const requests = new Map<string, { product: SearchRow["type"]; createdAt: Date }>();
  for (const row of rows) if (row.requestId) requests.set(row.requestId, { product: row.type, createdAt: row.createdAt });
  const correlated = new Map<string, ProviderExecutionLog[]>();
  for (const log of logs) {
    const meta = jsonRecord(log.metadata);
    const requestId = typeof meta.requestId === "string"
      ? meta.requestId
      : meta.progressive === true && typeof meta.trackId === "string" ? meta.trackId : null;
    if (!requestId || meta.environment !== environment) continue;
    const row = requests.get(requestId);
    if (!row || !providerSearchServices(row.product).includes(log.service)) continue;
    if (meta.requestId === undefined && (row.product !== "HOTEL" || meta.progressive !== true)) continue;
    const entries = correlated.get(requestId) ?? [];
    entries.push(log);
    correlated.set(requestId, entries);
  }
  return correlated;
}

// Only exact, environment-scoped execution records count; progressive Android
// hotels store the same search request ID under metadata.trackId.
function providerLogWhere(requestIds: readonly string[], services: readonly string[], environment: PublicEnvironment): Prisma.ApiProviderLogWhereInput {
  return {
    service: { in: [...services] },
    metadata: { path: ["environment"], equals: environment },
    OR: [
      ...requestIds.map(id => ({ metadata: { path: ["requestId"], equals: id } })),
      ...(services.includes("hotel-search")
        ? requestIds.map(id => ({
          AND: [
            { service: "hotel-search" },
            { metadata: { path: ["trackId"], equals: id } },
            { metadata: { path: ["progressive"], equals: true } },
          ],
        }))
        : []),
    ],
  };
}

function providerLogsForPageSql(requestIds: readonly string[], services: readonly string[], environment: PublicEnvironment): Prisma.Sql {
  const ids = [...new Set(requestIds)];
  if (!ids.length || !services.length) throw new Error("Provider log read requires a nonempty page");
  return Prisma.sql`
    SELECT p."provider", p."status", p."service", p."metadata", p."createdAt"
    FROM "ApiProviderLog" p
    WHERE p."service" IN (${Prisma.join([...new Set(services)])})
      AND p."metadata"->>'environment' = ${environment}
      AND (
        p."metadata"->>'requestId' IN (${Prisma.join(ids)})
        OR (
          p."service" = 'hotel-search'
          AND p."metadata"->>'requestId' IS NULL
          AND p."metadata"->>'progressive' = 'true'
          AND p."metadata"->>'trackId' IN (${Prisma.join(ids)})
        )
      )
    ORDER BY p."createdAt" ASC, p."id" ASC
    LIMIT 2001
  `;
}

// Prisma cannot correlate SearchHistory and ApiProviderLog across the JSON
// request keys in its model where API. For exact-filtered lists and KPI
// totals, use the same parameterized EXISTS predicate before keyset paging.
function exactProviderFilteredSearchSql(scope: SearchScope, cursor: { at: string; id: string } | null = null): Prisma.Sql {
  const clauses: Prisma.Sql[] = [
    Prisma.sql`s."query"->>'environment' = ${scope.environment}`,
    Prisma.sql`s."countAsSearch" = TRUE`,
    ...(scope.provider ? [Prisma.sql`s."requestId" IS NOT NULL`,
    Prisma.sql`(EXISTS (
      SELECT 1 FROM "ApiProviderLog" p
      WHERE (p."service" = CASE s."type"::text
        WHEN 'FLIGHT' THEN 'flight-search'
        WHEN 'HOTEL' THEN 'hotel-search'
        WHEN 'CAR' THEN 'car-search'
        WHEN 'PACKAGE' THEN 'package-search'
      END OR (s."type"::text = 'PACKAGE' AND p."service" IN ('package-flight-search', 'package-hotel-search', 'package-car-search')))
        AND p."metadata"->>'environment' = ${scope.environment}
        AND lower(p."provider") = lower(${scope.provider})
        AND (
          p."metadata"->>'requestId' = s."requestId"
          OR (
            s."type"::text = 'HOTEL'
            AND p."metadata"->>'requestId' IS NULL
            AND p."metadata"->>'progressive' = 'true'
            AND p."metadata"->>'trackId' = s."requestId"
          )
        )
    ) OR (s."type"::text = 'PACKAGE' AND EXISTS (
      SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(s."query"->'packageComponents') = 'object'
        THEN s."query"->'packageComponents' ELSE '{}'::jsonb END) part
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(part.value->'providers') = 'array'
        THEN part.value->'providers' ELSE '[]'::jsonb END) evidence
      WHERE lower(evidence->>'provider') = lower(${scope.provider})
    )))`] : []),
  ];
  if (scope.surface === "activity") {
    if (scope.packageMode) clauses.push(Prisma.sql`s."query"->>'mode' = ${scope.packageMode}`);
    if (scope.packageComponent || scope.packageOutcome) clauses.push(Prisma.sql`EXISTS (
      SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(s."query"->'packageComponents') = 'object'
        THEN s."query"->'packageComponents' ELSE '{}'::jsonb END) part
      WHERE part.key IN ('flight', 'hotel', 'car')
        ${scope.packageComponent ? Prisma.sql`AND part.key = ${scope.packageComponent}` : Prisma.empty}
        ${scope.packageOutcome ? Prisma.sql`AND part.value->>'outcome' = ${scope.packageOutcome}` : Prisma.empty}
    )`);
  }
  if (scope.applicationSource) clauses.push(Prisma.sql`(CASE WHEN s."query"->>'applicationSource' IN ('WEB','IOS','ANDROID','BOT','UNKNOWN') THEN s."query"->>'applicationSource' ELSE 'UNKNOWN' END) = ${scope.applicationSource}`);
  if (scope.product) clauses.push(Prisma.sql`s."type"::text = ${scope.product}`);
  if (scope.status) clauses.push(Prisma.sql`s."status"::text = ${scope.status}`);
  if (scope.from) clauses.push(Prisma.sql`s."createdAt" >= ${new Date(scope.from)}`);
  if (scope.to) clauses.push(Prisma.sql`s."createdAt" < ${new Date(scope.to)}`);

  const eligible = Prisma.sql`EXISTS (
    SELECT 1 FROM "Visitor" v
    WHERE v."id" = s."visitorId"
      AND v."consentStatus"::text = 'GRANTED'
      AND v."trackingDisabledAt" IS NULL
  )`;
  const operationalGuest = Prisma.sql`((${operationalGuestRowSql(Prisma.sql`s."query"`, Prisma.sql`s."createdAt"`, Prisma.sql`s."userId"`, Prisma.sql`s."visitorId"`)}) AND COALESCE(
    s."query"->>'operationalSessionId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', FALSE
  ))`;
  const registeredDrilldown = scope.surface !== "activity" && scope.identity === "registered" && scope.userId && !scope.visitorId;
  if (scope.surface === "activity") {
    // Only the stored crawler attribution determines bot status on this read.
    // A missing source still participates in the two human identity filters.
    if (scope.identity === "bot") clauses.push(Prisma.sql`s."query"->>'applicationSource' = 'BOT'`);
    if (scope.botId) clauses.push(Prisma.sql`s.id IN (
      SELECT attributed.id FROM (${recordedBotSearchRows(scope.environment)}) attributed
      WHERE attributed."botId" = ${scope.botId}
    )`);
    if (scope.identity === "registered" || scope.identity === "guest") {
      clauses.push(Prisma.sql`s."query"->>'applicationSource' IS DISTINCT FROM 'BOT'`);
      clauses.push(scope.identity === "registered" ? Prisma.sql`s."userId" IS NOT NULL` : Prisma.sql`s."userId" IS NULL`);
    }
  } else if (registeredDrilldown) {
    const userId = scope.userId;
    clauses.push(Prisma.sql`(
      s."userId" = ${userId}
      OR (
        s."userId" IS NULL
        AND EXISTS (
          SELECT 1 FROM "Visitor" v
          WHERE v."id" = s."visitorId"
            AND v."currentUserId" = ${userId}
            AND v."consentStatus"::text = 'GRANTED'
            AND v."trackingDisabledAt" IS NULL
            AND EXISTS (
              SELECT 1 FROM "VisitorIdentityLink" link
              WHERE link."visitorId" = v."id" AND link."userId" = ${userId}
            )
            AND NOT EXISTS (
              SELECT 1 FROM "VisitorIdentityLink" link
              WHERE link."visitorId" = v."id" AND link."userId" <> ${userId}
            )
        )
      )
    )`);
  } else {
    if (scope.identity === "registered") clauses.push(Prisma.sql`s."userId" IS NOT NULL`);
    if (scope.identity === "guest") {
      clauses.push(Prisma.sql`s."userId" IS NULL`);
      clauses.push(Prisma.sql`(${eligible} OR ${operationalGuest})`);
    }
    if (scope.identity === "unattributed") {
      clauses.push(Prisma.sql`s."userId" IS NULL`);
      clauses.push(Prisma.sql`NOT ${eligible} AND NOT ${operationalGuest}`);
    }
  }
  if (scope.userId && !registeredDrilldown) clauses.push(Prisma.sql`s."userId" = ${scope.userId}`);
  if (scope.visitorId) {
    clauses.push(Prisma.sql`s."visitorId" = ${scope.visitorId}`);
    clauses.push(eligible);
  }

  if (cursor) {
    const at = new Date(cursor.at);
    clauses.push(Prisma.sql`(
      s."createdAt" < ${at}
      OR (s."createdAt" = ${at} AND s."id" < ${cursor.id})
    )`);
  }
  return Prisma.sql`WHERE ${Prisma.join(clauses, " AND ")}`;
}

function usesExactSearchFilter(scope: SearchScope) {
  return Boolean(scope.provider || scope.applicationSource
    || (scope.surface === "activity" && (scope.identity !== "all" || scope.packageMode || scope.packageComponent || scope.packageOutcome))
    || scope.identity === "guest" || scope.identity === "unattributed");
}

function searchDto(row: SearchRow, environment: PublicEnvironment, exactLogs: readonly ProviderExecution[] = [], activityInCurrentEnvironment = false): AdminSearchRead {
  const query = jsonRecord(row.query);
  const webPlatform = recordedOperationalWebPlatform(query);
  const packageSearch = row.type === "PACKAGE" ? readPackageSearchRecord(query) : undefined;
  const componentLogs = packageSearch?.components.flatMap(part => part.providers.map(provider => ({
    provider: provider.provider,
    status: provider.status === "success" ? "SUCCESS" as const : provider.status === "failed" ? "FAILED" as const : "DISABLED" as const,
  }))) ?? [];
  const evidence = componentLogs.length ? componentLogs : exactLogs;
  const providers = [...new Set(evidence.map(log => text(log.provider, 100)).filter((value): value is string => Boolean(value)))].slice(0, 10);
  return {
    ...applicationMetadata(query),
    ...(webPlatform ? { webPlatform } : {}),
    id: row.id,
    requestId: text(row.requestId, 128),
    operationalSessionId: handoffOperationalSessionId(row.query),
    identity: recordedIdentity(row, row.query, activityInCurrentEnvironment),
    product: row.type,
    origin: text(row.origin, 160),
    destination: text(row.destination, 160),
    checkIn: row.checkIn?.toISOString() ?? null,
    checkOut: row.checkOut?.toISOString() ?? null,
    resultCount: row.resultCount,
    ...(row.type === "HOTEL" ? { hotelPropertyCount: recordedHotelPropertyCount(row.type, row.query, row.resultCount) } : {}),
    latencyMs: row.latencyMs,
    status: row.status,
    providers,
    providerTelemetry: exactProviderSummary(evidence),
    ...(packageSearch ? { packageSearch } : {}),
    market: text(query.market ?? query.country ?? query.region, 80),
    currency: text(query.currency, 12),
    environment,
    createdAt: row.createdAt.toISOString(),
  };
}

function searchActivityDto(search: AdminSearchRead, row: SearchRow): AdminSearchActivityRead {
  const { userId } = search.identity;
  const identity: AdminSearchActivityRead["identity"] = search.applicationSource === "BOT"
    ? { kind: "bot", userId: null, visitorId: null }
    : { ...search.identity, kind: userId === null ? "guest" : "registered" };
  return {
    ...search, identity,
    ...(identity.kind === "bot" ? { crawlerName: recordedSearchCrawler(row.query)?.name ?? null } : {}),
  };
}

function searchActivityDetailDto(search: AdminSearchActivityRead & SearchDetailFields): AdminSearchActivityDetail {
  const session = search.identity.activity?.kind === "guest" ? search.identity.guestId : null;
  return {
    ...search,
    searcher: {
      ...search.searcher,
      activity: session ? { kind: "operationalGuest", id: session } : search.searcher.activity,
    },
  };
}

function handoffDto(row: HandoffRow, environment: PublicEnvironment, evidence: HandoffCorrelationEvidence | undefined, activityInCurrentEnvironment = false): AdminHandoffRead {
  const webPlatform = recordedOperationalWebPlatform(row.metadata);
  const searchHistoryId = evidence?.searchHistoryId;
  const originatingGuest = evidence?.searchHistoryId && evidence.verifiedGuest ? evidence.originatingGuestSessionId : null;
  const overrideObserved = !row.userId && Boolean(originatingGuest || evidence?.suppressObservedGuest);
  const identityRow = overrideObserved ? { ...row, visitorId: null, visitor: null } : row;
  const recorded = recordedIdentity(identityRow, row.metadata, activityInCurrentEnvironment, overrideObserved);
  if (originatingGuest && !recorded.userId && !recorded.visitorId) {
    recorded.kind = "guest";
    recorded.guestId = originatingGuest;
    if (activityInCurrentEnvironment) recorded.activity = { kind: "guest", id: originatingGuest };
  } else if (evidence?.verifiedGuest && recorded.kind === "unattributed" && !row.visitorId) {
    recorded.kind = "guest";
  }
  return {
    id: row.id,
    identity: recorded,
    ...applicationMetadata(jsonRecord(row.metadata)),
    ...(webPlatform ? { webPlatform } : {}),
    product: row.type,
    provider: text(row.provider, 100) ?? "Unknown provider",
    route: text(row.route, 200),
    price: row.price ? row.price.toString() : null,
    currency: text(row.currency, 12) ?? "USD",
    sourcePage: providerHandoffSourcePage(row.type, row.sourcePage) ?? null,
    destinationDomain: safeDomain(row.destinationUrl),
    environment,
    searchCorrelation: searchHistoryId
      ? { kind: "exact", searchHistoryId }
      : { kind: "unavailable", searchHistoryId: null, reason: handoffCorrelationReason(row.metadata, evidence?.conflictingEvidence ?? false, row.createdAt) },
    createdAt: row.createdAt.toISOString(),
  };
}

function supportListDto(row: SupportListRow): AdminSupportListItem {
  return {
    id: row.id,
    identity: { kind: row.userId ? "registered" : "guest", userId: row.userId },
    email: text(row.email, 320) ?? "",
    subject: text(row.subject, 160) ?? "",
    category: text(row.category, 80) ?? "",
    status: row.status,
    priority: row.priority,
    messageCount: row._count.messages,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function deletionDto(row: DeletionRow): AdminDeletionListItem {
  return {
    id: row.id,
    userId: row.userId,
    email: text(row.email, 320) ?? "",
    user: {
      email: text(row.user.email, 320),
      name: text(row.user.name, 160),
      role: row.user.role,
      status: row.user.status,
    },
    status: row.status,
    requestedAt: row.requestedAt.toISOString(),
    deletionScheduledAt: row.deletionScheduledAt.toISOString(),
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    supportTicketId: row.supportTicketId,
    adminReference: text(row.adminNotificationId, 255),
    hasReviewNotes: Boolean(row.reviewNotes?.trim()),
  };
}

function searchWhere(scope: SearchScope, cursor?: { at: string; id: string } | null): Prisma.SearchHistoryWhereInput {
  return {
    ...identityWhere({ ...scope, identity: scope.surface === "activity" || scope.identity === "guest" || scope.identity === "unattributed" ? "all" : scope.identity }),
    countAsSearch: true,
    ...(scope.product ? { type: scope.product } : {}),
    ...(scope.status ? { status: scope.status } : {}),
    ...(dateRange(scope.from, scope.to) ? { createdAt: dateRange(scope.from, scope.to) } : {}),
    query: { path: ["environment"], equals: scope.environment },
    AND: [
      ...(cursor ? [{ OR: [{ createdAt: { lt: new Date(cursor.at) } }, { createdAt: new Date(cursor.at), id: { lt: cursor.id } }] }] : []),
    ],
  };
}

function nextCursor<T extends { id: string; createdAt: Date }>(kind: "searches" | "handoffs" | "support", scope: object, records: T[], limit: number) {
  const page = records.slice(0, limit);
  const last = page.at(-1);
  return { page, next: records.length > limit && last ? encodeAdminOperationalCursor(kind, scope, { at: last.createdAt.toISOString(), id: last.id }) : null };
}

function deletionNextCursor(scope: object, records: DeletionRow[], limit: number) {
  const page = records.slice(0, limit);
  const last = page.at(-1);
  return { page, next: records.length > limit && last ? encodeAdminOperationalCursor("deletions", scope, { at: last.requestedAt.toISOString(), id: last.id }) : null };
}

export function createAdminOperationalReadService(dependencies: Dependencies) {
  async function authorized<T>(work: (db: AdminOperationalDatabase) => Promise<AdminOperationalResult<T>>): Promise<AdminOperationalResult<T>> {
    try {
      if (!(await dependencies.authorize())) return { status: "forbidden" };
      const db = dependencies.database();
      if (!db) return { status: "unavailable" };
      return await work(db);
    } catch {
      return { status: "unavailable" };
    }
  }

  function searchReads<Scope extends SearchScope, Read extends AdminSearchRead | AdminSearchActivityRead, Detail>(
    parseQuery: (params: URLSearchParams, environment: PublicEnvironment) => AdminOperationalResult<{
      scope: Scope; cursor: { at: string; id: string } | null; limit: number;
    }>,
    toRead: (search: AdminSearchRead, row: SearchRow) => Read,
    toDetail: (search: Read & SearchDetailFields, row: SearchRow, inCurrentEnvironment: boolean) => Detail,
  ) {
    return {
      list(params: URLSearchParams): Promise<AdminOperationalResult<AdminOperationalList<Read, Scope>>> {
        return authorized(async db => {
          const parsed = parseQuery(params, dependencies.environment());
          if (parsed.status !== "ok") return parsed;
          const { scope, cursor, limit } = parsed.data;
          const filteredIds = usesExactSearchFilter(scope)
            ? (await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
                SELECT s."id" FROM "SearchHistory" s
                ${exactProviderFilteredSearchSql(scope, cursor)}
                ORDER BY s."createdAt" DESC, s."id" DESC
                LIMIT ${limit + 1}
              `)).map(row => row.id)
            : null;
          const records = filteredIds !== null && !filteredIds.length
            ? []
            : await db.searchHistory.findMany({
              where: {
                ...searchWhere(scope, cursor),
                ...(filteredIds !== null ? { id: { in: filteredIds } } : {}),
              },
              select: searchSelect,
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take: limit + 1,
            });
          const page = nextCursor("searches", scope, records, limit);
          const requestIds = page.page.map(row => row.requestId).filter((id): id is string => Boolean(id));
          const services = [...new Set(page.page.flatMap(row => providerSearchServices(row.type)))];
          const logs = requestIds.length
            ? await db.$queryRaw<ProviderExecutionLog[]>(providerLogsForPageSql(requestIds, services, scope.environment))
            : [];
          // Never present a partial query result as an exact provider count.
          // Keep the record visible but mark telemetry unavailable if the cap is hit.
          const byRequest = logs.length <= 2000
            ? correlatedProviderLogs(page.page, logs, scope.environment)
            : new Map<string, ProviderExecutionLog[]>();
          const activityInCurrentEnvironment = scope.environment === dependencies.environment();
          const items = page.page.map(row => toRead(searchDto(row, scope.environment,
            row.requestId ? byRequest.get(row.requestId) ?? [] : [], activityInCurrentEnvironment), row));
          return { status: "ok", data: { scope, items, nextCursor: page.next } };
        });
      },
      summary(params: URLSearchParams): Promise<AdminOperationalResult<AdminSearchSummary<Scope>>> {
        return authorized(async db => {
          const sanitized = new URLSearchParams(params);
          sanitized.delete("cursor");
          sanitized.delete("limit");
          sanitized.set("limit", "1");
          const parsed = parseQuery(sanitized, dependencies.environment());
          if (parsed.status !== "ok") return parsed;
          const { scope } = parsed.data;
          const counts = { total: 0, success: 0, partial: 0, failed: 0 };
          if (usesExactSearchFilter(scope)) {
            const groups = await db.$queryRaw<Array<{ status: string; count: bigint }>>(Prisma.sql`
              SELECT s."status"::text AS "status", COUNT(*) AS "count"
              FROM "SearchHistory" s
              ${exactProviderFilteredSearchSql(scope)}
              GROUP BY s."status"
            `);
            for (const group of groups) {
              const count = Number(group.count);
              counts.total += count;
              if (group.status === "SUCCESS") counts.success += count;
              else if (group.status === "PARTIAL") counts.partial += count;
              else if (group.status === "FAILED") counts.failed += count;
            }
          } else {
            const groups = await db.searchHistory.groupBy({
              by: ["status"],
              where: searchWhere(scope),
              _count: { _all: true },
            });
            for (const group of groups) {
              const count = group._count._all;
              counts.total += count;
              if (group.status === "SUCCESS") counts.success += count;
              else if (group.status === "PARTIAL") counts.partial += count;
              else if (group.status === "FAILED") counts.failed += count;
            }
          }
          return { status: "ok", data: { scope, ...counts } };
        });
      },
      detail(id: string, params: URLSearchParams): Promise<AdminOperationalResult<Detail>> {
        return authorized<Detail>(async db => {
          const parsedId = parseAdminOperationalId(id);
          if (parsedId.status !== "ok") return parsedId;
          const env = parseAdminOperationalEnvironment(params, dependencies.environment());
          if (env.status !== "ok") return env;
          const row = await db.searchHistory.findFirst({ where: { id: parsedId.data, query: { path: ["environment"], equals: env.data } }, select: searchSelect });
          if (!row) return { status: "not_found" };
          let providers: AdminSearchProviderDiagnostic[] = [];
          if (row.requestId) {
            const logs = await db.apiProviderLog.findMany({
              where: {
                ...providerLogWhere([row.requestId], providerSearchServices(row.type), env.data),
              },
              select: {
                provider: true,
                status: true,
                latencyMs: true,
                errorMessage: true,
                createdAt: true,
              },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
              take: 20,
            });
            providers = logs.map(providerDiagnostic);
          }
          // The Users activity reader is scoped to this deployment's environment.
          const activityInCurrentEnvironment = env.data === dependencies.environment();
          const search = toRead(searchDto(row, env.data, providers, activityInCurrentEnvironment), row);
          const packageRequests = search.packageSearch?.staged
            ? search.packageSearch.components.flatMap(part => part.requestId ? [part.requestId] : []) : [];
          const packageRecords = packageRequests.length && row.requestId
            ? await db.$queryRaw<Array<{ id: string; requestId: string; product: string; visitorId: string | null; query: Prisma.JsonValue }>>(Prisma.sql`
              SELECT child."id", child."requestId", child."type"::text AS "product", child."visitorId", child."query" FROM "SearchHistory" child
              WHERE child."requestId" IN (${Prisma.join(packageRequests)})
                AND child."countAsSearch" = FALSE
                AND child."query"->>'environment' = ${env.data}
                AND child."userId" IS NOT DISTINCT FROM ${row.userId}
                AND child."query"->'packageComponent'->>'parentSearchHistoryId' = ${row.id}
                AND child."query"->'packageComponent'->>'parentRequestId' = ${row.requestId}
                AND child."type"::text = upper(child."query"->'packageComponent'->>'stage')
            `) : [];
          const packageStageLocations = Object.fromEntries(search.packageSearch?.components.flatMap(part => {
            if (!search.packageSearch?.staged || part.outcome === "not_run") return [];
            // Operational component links can survive a guest's change of Visitor. Location follows the recorded owner.
            const child = packageRecords.find(record => record.requestId === part.requestId && record.product === part.product.toUpperCase()
              && (row.userId !== null || record.visitorId === row.visitorId));
            const observation = recordedPackageStageLocation(row.query, part.product);
            const stageIp = recordedPackageStageIp(row.query, part.product);
            const stage: AdminSearchLocation = { observation, countryCode: observation?.countryCode ?? null,
              ...(stageIp && observation ? { ipReference: {
                kind: "package-stage", id: row.id, stage: part.product, observedAt: observation.observedAt, environment: env.data,
              } } : {}),
            };
            const childLocation = recordedSearchGeography(child?.query, child && { id: child.id, environment: env.data });
            const location = packageStageGeography(stage, childLocation, Boolean(stageIp && stageIp === recordedSearchNetwork(child?.query).ipAddress));
            return location.countryCode || location.ipReference ? [[part.product, location]] : [];
          }) ?? []);
          const { userId } = search.identity;
          const account = userId
            ? await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true } })
            : null;
          const searcher: AdminSearchDetail["searcher"] = {
            name: account ? text(account.name, 160) : null,
            email: account ? text(account.email, 320) : null,
            activity: search.identity.activity ?? null,
          };
          return {
            status: "ok",
            data: toDetail({
              ...search,
              ...(packageRecords.length ? { packageComponentRecordIds: Object.fromEntries(packageRecords.map(record => [record.requestId, record.id])) } : {}),
              ...(Object.keys(packageStageLocations).length ? { packageStageLocations } : {}),
              diagnostic: exactSearchDiagnostic(row, providers),
              network: recordedSearchGeography(row.query, { id: row.id, environment: env.data }),
              crawler: recordedSearchCrawler(row.query),
              searcher,
            }, row, activityInCurrentEnvironment),
          };
        });
      },
    };
  }

  return {
    searches: searchReads(parseAdminSearchQuery, search => search, detail => detail),
    searchActivity: searchReads(parseAdminSearchActivityQuery, searchActivityDto, searchActivityDetailDto),
    packageInsights(params: URLSearchParams) {
      return authorized(async db => {
        const parsed = parseAdminSearchActivityQuery(params, dependencies.environment());
        if (parsed.status !== "ok") return parsed;
        const { scope } = parsed.data;
        const where = exactProviderFilteredSearchSql({ ...scope, product: "PACKAGE" });
        const [combinations, providers, outcomes] = await Promise.all([
          db.$queryRaw<Array<{ mode: string | null; stage: string | null; outcome: string | null; count: bigint }>>(Prisma.sql`
            SELECT s."query"->>'mode' AS mode, part.key AS stage, part.value->>'outcome' AS outcome, COUNT(*) AS count
            FROM "SearchHistory" s
            LEFT JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(s."query"->'packageComponents') = 'object'
              THEN s."query"->'packageComponents' ELSE '{}'::jsonb END) part ON part.key IN ('flight', 'hotel', 'car')
            ${where}
            GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
          `),
          db.$queryRaw<Array<{ stage: string; provider: string; status: string; count: bigint }>>(Prisma.sql`
            SELECT part.key AS stage, evidence->>'provider' AS provider, evidence->>'status' AS status, COUNT(*) AS count
            FROM "SearchHistory" s
            CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(s."query"->'packageComponents') = 'object'
              THEN s."query"->'packageComponents' ELSE '{}'::jsonb END) part
            CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(part.value->'providers') = 'array'
              THEN part.value->'providers' ELSE '[]'::jsonb END) evidence
            ${where} AND part.key IN ('flight', 'hotel', 'car')
              AND evidence->>'status' IN ('success', 'failed', 'skipped')
              AND NULLIF(evidence->>'provider', '') IS NOT NULL
              ${scope.provider ? Prisma.sql`AND lower(evidence->>'provider') = lower(${scope.provider})` : Prisma.empty}
            GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
          `),
          db.$queryRaw<Array<{ mode: string | null; outcome: string; count: bigint }>>(Prisma.sql`
            SELECT mode, outcome, COUNT(*) AS count FROM (
            SELECT s."query"->>'mode' AS mode, CASE
              WHEN count(part.key) = 0 THEN 'unknown'
              WHEN bool_or(part.value->>'outcome' = 'unavailable') THEN 'unavailable'
              WHEN bool_or(part.value->>'outcome' = 'partial') THEN 'partial'
              WHEN bool_or(part.value->>'outcome' = 'not_run') THEN 'not_run'
              WHEN bool_or(part.value->>'outcome' = 'empty') THEN 'empty'
              WHEN bool_and(part.value->>'outcome' = 'success') THEN 'success'
              ELSE 'unknown'
            END AS outcome
            FROM "SearchHistory" s
            LEFT JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(s."query"->'packageComponents') = 'object'
              THEN s."query"->'packageComponents' ELSE '{}'::jsonb END) part ON part.key IN ('flight', 'hotel', 'car')
            ${where}
            GROUP BY s."id"
            ) package_counts GROUP BY 1, 2 ORDER BY 1, 2
          `),
        ]);
        return { status: "ok" as const, data: {
          packages: outcomes.map(row => ({ ...row, count: Number(row.count) })),
          combinations: combinations.map(row => ({ ...row, count: Number(row.count) })),
          providers: providers.map(row => ({ ...row, count: Number(row.count) })),
        } };
      });
    },
    handoffs: {
      list(params: URLSearchParams): Promise<AdminOperationalResult<AdminOperationalList<AdminHandoffRead, AdminHandoffScope>>> {
        return authorized(async db => {
          const parsed = parseAdminHandoffQuery(params, dependencies.environment());
          if (parsed.status !== "ok") return parsed;
          const { scope, cursor, limit } = parsed.data;
          // Filter using the same verified evidence shown in the table, before
          // cursor paging. Do not hide operational guests in Unattributed.
          const candidates = await db.$queryRaw<HandoffEvidenceRow[]>(handoffEvidenceListSql(scope, cursor, limit));
          const page = nextCursor("handoffs", scope, candidates, limit);
          const records = page.page.length
            ? await db.redirectLog.findMany({
                where: { id: { in: page.page.map(candidate => candidate.id) }, metadata: { path: ["environment"], equals: scope.environment } },
                select: handoffSelect,
              })
            : [];
          const recordsById = new Map(records.map(row => [row.id, row]));
          return { status: "ok", data: {
            scope,
            items: page.page.flatMap(candidate => {
              const row = recordsById.get(candidate.id);
              return row ? [handoffDto(row, scope.environment, candidate, scope.environment === dependencies.environment())] : [];
            }),
            nextCursor: page.next,
          } };
        });
      },
      detail(id: string, params: URLSearchParams): Promise<AdminOperationalResult<AdminHandoffDetail>> {
        return authorized<AdminHandoffDetail>(async db => {
          const parsedId = parseAdminOperationalId(id);
          if (parsedId.status !== "ok") return parsedId;
          const env = parseAdminOperationalEnvironment(params, dependencies.environment());
          if (env.status !== "ok") return env;
          const row = await db.redirectLog.findFirst({ where: { id: parsedId.data, metadata: { path: ["environment"], equals: env.data } }, select: handoffSelect });
          if (!row) return { status: "not_found" };
          const matches = await db.$queryRaw<HandoffCorrelationEvidence[]>(handoffEvidenceDetailSql(row.id, env.data));
          const handoff = handoffDto(row, env.data, matches[0], env.data === dependencies.environment());
          const search = handoff.searchCorrelation.kind === "exact"
            ? await db.searchHistory.findFirst({
                where: { id: handoff.searchCorrelation.searchHistoryId, query: { path: ["environment"], equals: env.data } },
                select: { id: true, query: true },
              })
            : null;
          const storedLocation = jsonRecord(row.metadata).networkLocation;
          const location = readNetworkLocationObservation(storedLocation);
          return {
            status: "ok", data: {
              ...handoff,
              location,
              ...(location && networkLocationRecordedIp(storedLocation) ? { ipReference: {
                kind: "handoff", id: row.id, observedAt: location.observedAt, environment: env.data,
              } } : {}),
              associatedSearchLocation: search ? recordedSearchGeography(search.query, { id: search.id, environment: env.data }) : null,
            },
          };
        });
      },
    },
    support: {
      list(params: URLSearchParams): Promise<AdminOperationalResult<AdminOperationalList<AdminSupportListItem, AdminSupportScope>>> {
        return authorized(async db => {
          const parsed = parseAdminSupportQuery(params);
          if (parsed.status !== "ok") return parsed;
          const { scope, cursor, limit } = parsed.data;
          const where: Prisma.SupportTicketWhereInput = {
            ...(scope.status ? { status: scope.status } : {}),
            ...(scope.priority ? { priority: scope.priority } : {}),
            ...(scope.category ? { category: { equals: scope.category, mode: "insensitive" } } : {}),
            ...(dateRange(scope.from, scope.to) ? { createdAt: dateRange(scope.from, scope.to) } : {}),
            AND: [
              ...(scope.q ? [{ OR: [
                { email: { contains: scope.q, mode: "insensitive" as const } },
                { subject: { contains: scope.q, mode: "insensitive" as const } },
                { user: { is: { email: { contains: scope.q, mode: "insensitive" as const } } } },
                { user: { is: { name: { contains: scope.q, mode: "insensitive" as const } } } },
              ] }] : []),
              ...(cursor ? [{ OR: [{ updatedAt: { lt: new Date(cursor.at) } }, { updatedAt: new Date(cursor.at), id: { lt: cursor.id } }] }] : []),
            ],
          };
          const records = await db.supportTicket.findMany({ where, select: supportListSelect, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: limit + 1 });
          const items = records.slice(0, limit);
          const last = items.at(-1);
          const page = { page: items, next: records.length > limit && last ? encodeAdminOperationalCursor("support", scope, { at: last.updatedAt.toISOString(), id: last.id }) : null };
          return { status: "ok", data: { scope, items: page.page.map(supportListDto), nextCursor: page.next } };
        });
      },
      detail(id: string): Promise<AdminOperationalResult<AdminSupportDetail>> {
        return authorized<AdminSupportDetail>(async db => {
          const parsedId = parseAdminOperationalId(id);
          if (parsedId.status !== "ok") return parsedId;
          const row = await db.supportTicket.findUnique({ where: { id: parsedId.data }, select: supportDetailSelect });
          if (!row) return { status: "not_found" };
          const deletion = row.category === "account_deletion"
            ? await db.accountDeletionRequest.findFirst({ where: { supportTicketId: row.id }, select: { id: true } })
            : null;
          return {
            status: "ok",
            data: {
              ...supportListDto(row),
              user: row.user ? { id: row.user.id, email: text(row.user.email, 320), name: text(row.user.name, 160) } : null,
              source: safeSource(row.sourceContext),
              messages: row.messages.map(message => ({ id: message.id, author: text(message.author, 40) ?? "unknown", body: message.body, createdAt: message.createdAt.toISOString() })),
              deletionRequestId: deletion?.id ?? null,
            },
          };
        });
      },
    },
    deletions: {
      list(params: URLSearchParams): Promise<AdminOperationalResult<AdminOperationalList<AdminDeletionListItem, AdminDeletionScope>>> {
        return authorized(async db => {
          const parsed = parseAdminDeletionQuery(params);
          if (parsed.status !== "ok") return parsed;
          const { scope, cursor, limit } = parsed.data;
          const requestedAt = dateRange(scope.from, scope.to);
          const where: Prisma.AccountDeletionRequestWhereInput = {
            ...(scope.status ? { status: scope.status } : {}),
            ...(requestedAt ? { requestedAt } : {}),
            AND: [
              ...(scope.q ? [{ OR: [
                { email: { contains: scope.q, mode: "insensitive" as const } },
                { user: { is: { email: { contains: scope.q, mode: "insensitive" as const } } } },
                { user: { is: { name: { contains: scope.q, mode: "insensitive" as const } } } },
              ] }] : []),
              ...(cursor ? [{ OR: [{ requestedAt: { lt: new Date(cursor.at) } }, { requestedAt: new Date(cursor.at), id: { lt: cursor.id } }] }] : []),
            ],
          };
          const records = await db.accountDeletionRequest.findMany({ where, select: deletionSelect, orderBy: [{ requestedAt: "desc" }, { id: "desc" }], take: limit + 1 });
          const page = deletionNextCursor(scope, records, limit);
          return { status: "ok", data: { scope, items: page.page.map(deletionDto), nextCursor: page.next } };
        });
      },
    },
  };
}

export type AdminOperationalReadService = ReturnType<typeof createAdminOperationalReadService>;

export const __adminOperationalReadCoreTest = {
  safeDomain,
  safeSource,
  identity,
  attributableVisitorId,
  identityWhere,
  handoffDto,
  fallbackSearchDiagnostic,
  providerDiagnostic,
  exactSearchDiagnostic,
  exactProviderSummary,
  correlatedProviderLogs,
  exactProviderFilteredSearchSql,
  searchWhere,
  recordedSearchCrawler,
  providerLogWhere,
  providerLogsForPageSql,
};
