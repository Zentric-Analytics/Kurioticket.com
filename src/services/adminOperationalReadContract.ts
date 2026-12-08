import type { PackageSearchRecord } from "@/lib/deals/packageSearchRecord";
import type { DealsProduct } from "@/lib/deals/dealsSearchParams";
import type { AdminNetworkIpReference } from "@/lib/adminNetworkIpReference";
import type { NetworkLocationObservation } from "@/lib/networkLocationObservation";
import type { RecordedSearchGeography } from "@/lib/searchNetworkObservation";
import { applicationSources, type ApplicationSource } from "@/lib/application-source";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import type { HandoffCorrelationReason } from "./handoffSearchBinding";

export type AdminOperationalKind = "searches" | "handoffs" | "support" | "deletions";
export type AdminIdentityFilter = "all" | "guest" | "registered" | "unattributed";
export type AdminSearchActivityIdentityFilter = "all" | "registered" | "guest" | "bot";
export type AdminSearchProduct = "FLIGHT" | "HOTEL" | "CAR" | "PACKAGE";
export type AdminSearchStatus = "SUCCESS" | "PARTIAL" | "FAILED";
export type AdminSupportStatus = "OPEN" | "WAITING_ON_USER" | "WAITING_ON_TEAM" | "RESOLVED" | "CLOSED";
export type AdminSupportPriority = "LOW" | "NORMAL" | "HIGH" | "URGENT";
export type AdminDeletionStatus = "PENDING" | "CANCELLED" | "READY_FOR_REVIEW" | "COMPLETED";
export type AdminHandoffCorrelation = "exact" | "unavailable";
export type AdminHandoffCorrelationReason = HandoffCorrelationReason | "search_record_unavailable" | "unknown";

export type AdminOperationalIssue = { field: string; message: string };
export type AdminOperationalResult<T> =
  | { status: "ok"; data: T }
  | { status: "invalid"; issues: AdminOperationalIssue[] }
  | { status: "forbidden" }
  | { status: "not_found" }
  | { status: "unavailable" };

type CursorPosition = { at: string; id: string };
type ScopeBase = {
  from: string | null;
  to: string | null;
};

export type AdminSearchScope = ScopeBase & {
  surface?: never;
  applicationSource?: ApplicationSource | null;
  environment: PublicEnvironment;
  product: AdminSearchProduct | null;
  status: AdminSearchStatus | null;
  identity: AdminIdentityFilter;
  userId: string | null;
  visitorId: string | null;
  provider: string | null;
};
export type AdminSearchActivityScope = Omit<AdminSearchScope, "surface" | "applicationSource" | "identity"> & {
  surface: "activity";
  applicationSource: Exclude<ApplicationSource, "BOT"> | null;
  identity: AdminSearchActivityIdentityFilter;
  botId?: string;
  packageMode?: string;
  packageComponent?: string;
  packageOutcome?: string;
};
export type AdminHandoffScope = ScopeBase & {
  environment: PublicEnvironment;
  product: "FLIGHT" | "HOTEL" | "CAR" | null;
  identity: AdminIdentityFilter;
  userId: string | null;
  visitorId: string | null;
  provider: string | null;
  correlation: AdminHandoffCorrelation | null;
  sourcePage: string | null;
};
export type AdminSupportScope = ScopeBase & {
  status: AdminSupportStatus | null;
  priority: AdminSupportPriority | null;
  category: string | null;
  q: string | null;
};
export type AdminDeletionScope = ScopeBase & {
  status: AdminDeletionStatus | null;
  q: string | null;
};

export type AdminSearchQuery = { scope: AdminSearchScope; limit: number; cursor: CursorPosition | null };
export type AdminSearchActivityQuery = Omit<AdminSearchQuery, "scope"> & { scope: AdminSearchActivityScope };
export type AdminHandoffQuery = { scope: AdminHandoffScope; limit: number; cursor: CursorPosition | null };
export type AdminSupportQuery = { scope: AdminSupportScope; limit: number; cursor: CursorPosition | null };
export type AdminDeletionQuery = { scope: AdminDeletionScope; limit: number; cursor: CursorPosition | null };

export type AdminOperationalIdentity = {
  kind: "registered" | "guest" | "unattributed";
  userId: string | null;
  visitorId: string | null;
  /** Server-issued operational guest ID when no account or visitor was recorded. */
  guestId?: string;
  /** Current, authorized Activity owner. May differ from the original recorded guest. */
  activity?: { kind: "user" | "guest"; id: string };
};

export type AdminSearchRead = {
  applicationSource?: ApplicationSource;
  appVersion?: string;
  webPlatform?: "desktop" | "mobile";
  id: string;
  requestId: string | null;
  /** Internal search-continuity reference, not an analytics visitor identity. */
  operationalSessionId: string | null;
  identity: AdminOperationalIdentity;
  product: AdminSearchProduct;
  origin: string | null;
  destination: string | null;
  checkIn: string | null;
  checkOut: string | null;
  resultCount: number;
  /** Validated provider-scoped property groups; null/absent for older records. */
  hotelPropertyCount?: number | null;
  packageSearch?: PackageSearchRecord;
  latencyMs: number | null;
  status: AdminSearchStatus;
  providers: string[];
  /** Exact provider execution evidence, not inferred from search results or later handoffs. */
  providerTelemetry: {
    successful: number;
    total: number;
    failed: number;
    degraded: number;
    disabled: number;
  } | null;
  market: string | null;
  currency: string | null;
  environment: PublicEnvironment;
  createdAt: string;
};

export type AdminSearchActivityRead = Omit<AdminSearchRead, "identity"> & {
  /** Stored crawler declaration; not proof of current identity or access. */
  crawlerName?: string | null;
  identity: Omit<AdminOperationalIdentity, "kind"> & {
    kind: Exclude<AdminSearchActivityIdentityFilter, "all">;
  };
};

export type AdminSearchSummary<Scope = AdminSearchScope> = {
  scope: Scope;
  total: number;
  success: number;
  partial: number;
  failed: number;
};

export type AdminSearchProviderDiagnostic = {
  provider: string;
  status: "SUCCESS" | "DEGRADED" | "FAILED" | "DISABLED";
  reasonCode: string | null;
  reason: string;
  retryable: boolean | null;
  latencyMs: number | null;
  observedAt: string;
};

export type AdminSearchDiagnostic = {
  outcome: "SUCCESS" | "ZERO_RESULTS" | "PARTIAL" | "FAILED";
  reasonCode: string;
  reason: string;
  retryable: boolean | null;
  correlation: "exact" | "legacy_fallback";
  providers: AdminSearchProviderDiagnostic[];
};

export type AdminSearchLocation = RecordedSearchGeography;

export type AdminSearchDetail = AdminSearchRead & {
  packageComponentRecordIds?: Record<string, string>;
  packageStageLocations?: Partial<Record<DealsProduct, AdminSearchLocation>>;
  /** Trusted ingress observation recorded with this exact search, when available. */
  network?: AdminSearchLocation;
  /** Bot identity belongs to the recorded search, never to a fabricated guest/user. */
  crawler: { name: string | null; evidence: "VERIFIED_DNS" | "VERIFIED_IP_RANGE" | "DECLARED_USER_AGENT" | null } | null;
  diagnostic: AdminSearchDiagnostic;
  /** Resolved only for an authorized detail read. Never infer a person from a visitor ID. */
  searcher: {
    name: string | null;
    email: string | null;
    /** Link only when the existing Users activity reader can open this identity. */
    activity: { kind: "user" | "guest"; id: string } | null;
  };
};

export type AdminSearchActivityDetail = AdminSearchActivityRead & Omit<AdminSearchDetail, keyof AdminSearchRead | "searcher"> & {
  searcher: Omit<AdminSearchDetail["searcher"], "activity"> & {
    activity: AdminSearchDetail["searcher"]["activity"] | { kind: "operationalGuest"; id: string };
  };
};

export type AdminHandoffRead = {
  id: string;
  identity: AdminOperationalIdentity;
  applicationSource?: ApplicationSource;
  webPlatform?: "desktop" | "mobile";
  product: "FLIGHT" | "HOTEL" | "CAR";
  provider: string;
  route: string | null;
  price: string | null;
  currency: string;
  sourcePage: string | null;
  destinationDomain: string | null;
  environment: PublicEnvironment;
  searchCorrelation:
    | { kind: "exact"; searchHistoryId: string }
    | { kind: "unavailable"; searchHistoryId: null; reason: AdminHandoffCorrelationReason };
  createdAt: string;
};

export type AdminHandoffDetail = AdminHandoffRead & {
  location: NetworkLocationObservation | null;
  ipReference?: AdminNetworkIpReference;
  associatedSearchLocation: AdminSearchLocation | null;
};

export type AdminSupportListItem = {
  id: string;
  identity: { kind: "registered" | "guest"; userId: string | null };
  email: string;
  subject: string;
  category: string;
  status: AdminSupportStatus;
  priority: AdminSupportPriority;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
};

export type AdminSupportDetail = AdminSupportListItem & {
  user: { id: string; email: string | null; name: string | null } | null;
  source: { page?: string; platform?: string; source?: string; action?: string };
  messages: Array<{ id: string; author: string; body: string; createdAt: string }>;
  deletionRequestId: string | null;
};

export type AdminDeletionListItem = {
  id: string;
  userId: string;
  email: string;
  user: { email: string | null; name: string | null; role: string; status: string };
  status: AdminDeletionStatus;
  requestedAt: string;
  deletionScheduledAt: string;
  cancelledAt: string | null;
  completedAt: string | null;
  supportTicketId: string | null;
  adminReference: string | null;
  hasReviewNotes: boolean;
};

export type AdminOperationalList<T, S> = {
  scope: S;
  items: T[];
  nextCursor: string | null;
};

type ParseResult<T> = { status: "ok"; data: T } | { status: "invalid"; issues: AdminOperationalIssue[] };

const COMMON = ["from", "to", "limit", "cursor"] as const;
const SEARCH_KEYS = [...COMMON, "environment", "product", "status", "identity", "userId", "visitorId", "provider", "applicationSource"] as const;
const HANDOFF_KEYS = [...COMMON, "environment", "product", "identity", "userId", "visitorId", "provider", "correlation", "sourcePage"] as const;
const SUPPORT_KEYS = [...COMMON, "status", "priority", "category", "q"] as const;
const DELETION_KEYS = [...COMMON, "status", "q"] as const;
const DETAIL_KEYS = ["environment"] as const;
const ID = /^[A-Za-z0-9_-]{6,128}$/;
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

function invalid(field: string, message: string): ParseResult<never> {
  return { status: "invalid", issues: [{ field, message }] };
}

function values(params: URLSearchParams, allowed: readonly string[]): ParseResult<Record<string, string | null>> {
  for (const key of params.keys()) if (!allowed.includes(key)) return invalid(key, "Unknown query parameter.");
  const result: Record<string, string | null> = {};
  for (const key of allowed) {
    const all = params.getAll(key);
    if (all.length > 1) return invalid(key, "Repeated query parameters are not allowed.");
    result[key] = all[0] ?? null;
  }
  return { status: "ok" as const, data: result };
}

function optionalDate(value: string | null, field: string): ParseResult<string | null> {
  if (!value) return { status: "ok" as const, data: null as string | null };
  if (!ISO_WITH_ZONE.test(value) || !Number.isFinite(Date.parse(value))) return invalid(field, "Use an ISO timestamp with an explicit timezone.");
  return { status: "ok" as const, data: new Date(value).toISOString() };
}

function optionalText(value: string | null, field: string, max: number): ParseResult<string | null> {
  if (value === null) return { status: "ok" as const, data: null as string | null };
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || /[\u0000-\u001f\u007f]/.test(trimmed)) return invalid(field, `Use 1-${max} printable characters.`);
  return { status: "ok" as const, data: trimmed };
}

function optionalId(value: string | null, field: string): ParseResult<string | null> {
  if (value === null) return { status: "ok" as const, data: null as string | null };
  return ID.test(value) ? { status: "ok" as const, data: value } : invalid(field, "Invalid identifier.");
}

function enumValue<T extends string>(value: string | null, field: string, allowed: readonly T[]): ParseResult<T | null> {
  if (value === null) return { status: "ok" as const, data: null as T | null };
  return allowed.includes(value as T) ? { status: "ok" as const, data: value as T } : invalid(field, "Invalid value.");
}

function limit(value: string | null): ParseResult<number> {
  if (value === null) return { status: "ok" as const, data: 50 };
  if (!/^\d+$/.test(value)) return invalid("limit", "Limit must be an integer from 1 to 100.");
  const parsed = Number(value);
  return parsed >= 1 && parsed <= 100 ? { status: "ok" as const, data: parsed } : invalid("limit", "Limit must be an integer from 1 to 100.");
}

function baseScope(raw: Record<string, string | null>): ParseResult<ScopeBase> {
  const from = optionalDate(raw.from, "from");
  if (from.status !== "ok") return from;
  const to = optionalDate(raw.to, "to");
  if (to.status !== "ok") return to;
  if (from.data && to.data && Date.parse(from.data) >= Date.parse(to.data)) return invalid("from", "from must be earlier than to.");
  return { status: "ok" as const, data: { from: from.data, to: to.data } };
}

function scopeKey(scope: object) {
  return JSON.stringify(scope);
}

/** Inspect the handoff cursor's date window before reapplying a calendar preset. */
export function adminHandoffCursorWindow(token: string): ScopeBase | null {
  if (!/^[A-Za-z0-9_-]{1,8192}$/.test(token)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as Record<string, unknown>;
    if (decoded.v !== 1 || decoded.kind !== "handoffs" || typeof decoded.scope !== "string") return null;
    const scope = JSON.parse(decoded.scope) as Record<string, unknown>;
    const { from, to } = scope;
    if ((from !== null && typeof from !== "string") || (to !== null && typeof to !== "string")) return null;
    const dates = baseScope({ from, to });
    return dates.status === "ok" ? dates.data : null;
  } catch {
    return null;
  }
}

function decodeCursor(kind: AdminOperationalKind, token: string | null, scope: object): ParseResult<CursorPosition | null> {
  if (!token) return { status: "ok", data: null };
  try {
    const decoded = JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as Record<string, unknown>;
    if (decoded.v !== (kind === "support" ? 2 : 1) || decoded.kind !== kind || typeof decoded.at !== "string" || typeof decoded.id !== "string" || decoded.scope !== scopeKey(scope)) {
      return invalid("cursor", "Cursor does not match this query.");
    }
    if (!ISO_WITH_ZONE.test(decoded.at) || !Number.isFinite(Date.parse(decoded.at)) || !ID.test(decoded.id)) return invalid("cursor", "Cursor is malformed.");
    return { status: "ok", data: { at: new Date(decoded.at).toISOString(), id: decoded.id } };
  } catch {
    return invalid("cursor", "Cursor is malformed.");
  }
}

export function encodeAdminOperationalCursor(kind: AdminOperationalKind, scope: object, position: CursorPosition) {
  return Buffer.from(JSON.stringify({ v: kind === "support" ? 2 : 1, kind, at: position.at, id: position.id, scope: scopeKey(scope) }), "utf8").toString("base64url");
}

function environment(value: string | null, fallback: PublicEnvironment): ParseResult<PublicEnvironment> {
  if (value === null) return { status: "ok" as const, data: fallback };
  return value === "staging" || value === "production" ? { status: "ok" as const, data: value } : invalid("environment", "Invalid environment.");
}

function identity(value: string | null): ParseResult<AdminIdentityFilter> {
  if (value === null) return { status: "ok" as const, data: "all" as AdminIdentityFilter };
  return ["all", "guest", "registered", "unattributed"].includes(value)
    ? { status: "ok" as const, data: value as AdminIdentityFilter }
    : invalid("identity", "Invalid identity filter.");
}

function finish<T extends { scope: object }>(kind: AdminOperationalKind, raw: Record<string, string | null>, parsed: T): ParseResult<T & { limit: number; cursor: CursorPosition | null }> {
  const parsedLimit = limit(raw.limit);
  if (parsedLimit.status !== "ok") return parsedLimit;
  const cursor = decodeCursor(kind, raw.cursor, parsed.scope);
  if (cursor.status !== "ok") return cursor;
  return { status: "ok", data: { ...parsed, limit: parsedLimit.data, cursor: cursor.data } };
}

export function parseAdminSearchQuery(params: URLSearchParams, fallbackEnvironment: PublicEnvironment): ParseResult<AdminSearchQuery> {
  return parseSearchQuery(params, fallbackEnvironment);
}

export function parseAdminSearchActivityQuery(params: URLSearchParams, fallbackEnvironment: PublicEnvironment): ParseResult<AdminSearchActivityQuery> {
  return parseSearchQuery(params, fallbackEnvironment, "activity");
}

function parseSearchQuery(params: URLSearchParams, fallbackEnvironment: PublicEnvironment): ParseResult<AdminSearchQuery>;
function parseSearchQuery(params: URLSearchParams, fallbackEnvironment: PublicEnvironment, surface: "activity"): ParseResult<AdminSearchActivityQuery>;
function parseSearchQuery(params: URLSearchParams, fallbackEnvironment: PublicEnvironment, surface?: "activity"): ParseResult<AdminSearchQuery | AdminSearchActivityQuery> {
  const raw = values(params, surface === "activity" ? [...SEARCH_KEYS, "botId", "packageMode", "packageComponent", "packageOutcome"] : SEARCH_KEYS);
  if (raw.status !== "ok") return raw;
  const base = baseScope(raw.data);
  if (base.status !== "ok") return base;
  const env = environment(raw.data.environment, fallbackEnvironment);
  const filters = surface === "activity"
    ? {
        surface,
        // UNKNOWN remains addressable by the existing Overview investigation link.
        applicationSource: enumValue(raw.data.applicationSource, "applicationSource", ["WEB", "IOS", "ANDROID", "UNKNOWN"] as const),
        identity: enumValue(raw.data.identity, "identity", ["all", "registered", "guest", "bot"] as const),
      }
    : {
        surface: undefined,
        applicationSource: enumValue(raw.data.applicationSource, "applicationSource", applicationSources),
        identity: identity(raw.data.identity),
      };
  if (filters.applicationSource.status !== "ok") return filters.applicationSource;
  const product = enumValue(raw.data.product, "product", ["FLIGHT", "HOTEL", "CAR", "PACKAGE"] as const);
  const status = enumValue(raw.data.status, "status", ["SUCCESS", "PARTIAL", "FAILED"] as const);
  const userId = optionalId(raw.data.userId, "userId");
  const visitorId = optionalId(raw.data.visitorId, "visitorId");
  const provider = optionalText(raw.data.provider, "provider", 100);
  if (env.status !== "ok") return env;
  if (product.status !== "ok") return product;
  if (status.status !== "ok") return status;
  if (filters.identity.status !== "ok") return filters.identity;
  if (userId.status !== "ok") return userId;
  if (visitorId.status !== "ok") return visitorId;
  if (provider.status !== "ok") return provider;
  if (filters.surface === "activity") {
    if (filters.identity.data === "guest" && userId.data) return invalid("userId", "userId conflicts with this identity filter.");
    const botId = raw.data.botId;
    if (botId !== null) {
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(botId)) return invalid("botId", "Use a valid bot registry ID.");
      if (filters.identity.data !== "bot") return invalid("botId", "A bot registry ID requires the Bot identity filter.");
    }
    const packageMode = enumValue(raw.data.packageMode, "packageMode", ["hotel-flight", "flight-car", "hotel-car", "hotel-flight-car"] as const);
    const packageComponent = enumValue(raw.data.packageComponent, "packageComponent", ["flight", "hotel", "car"] as const);
    const packageOutcome = enumValue(raw.data.packageOutcome, "packageOutcome", ["success", "empty", "unavailable", "partial", "not_run"] as const);
    if (packageMode.status !== "ok") return packageMode;
    if (packageComponent.status !== "ok") return packageComponent;
    if (packageOutcome.status !== "ok") return packageOutcome;
    if ((packageMode.data || packageComponent.data || packageOutcome.data) && product.data !== "PACKAGE") {
      return invalid("product", "Package filters require the Packages product.");
    }
    const scope: AdminSearchActivityScope = {
      ...(packageMode.data ? { packageMode: packageMode.data } : {}),
      ...(packageComponent.data ? { packageComponent: packageComponent.data } : {}),
      ...(packageOutcome.data ? { packageOutcome: packageOutcome.data } : {}),
      ...(botId ? { botId } : {}),
      ...base.data, surface: filters.surface, applicationSource: filters.applicationSource.data, environment: env.data,
      product: product.data, status: status.data, identity: filters.identity.data ?? "all",
      userId: userId.data, visitorId: visitorId.data, provider: provider.data,
    };
    return finish("searches", raw.data, { scope });
  }
  const { applicationSource, identity: idFilter } = filters;
  if ((idFilter.data === "guest" || idFilter.data === "unattributed") && userId.data) return invalid("userId", "userId conflicts with this identity filter.");
  if (idFilter.data === "unattributed" && visitorId.data) return invalid("visitorId", "visitorId conflicts with this identity filter.");
  const scope: AdminSearchScope = { ...base.data, applicationSource: applicationSource.data, environment: env.data, product: product.data, status: status.data, identity: idFilter.data, userId: userId.data, visitorId: visitorId.data, provider: provider.data };
  return finish("searches", raw.data, { scope });
}

export function parseAdminHandoffQuery(params: URLSearchParams, fallbackEnvironment: PublicEnvironment): ParseResult<AdminHandoffQuery> {
  const raw = values(params, HANDOFF_KEYS);
  if (raw.status !== "ok") return raw;
  const base = baseScope(raw.data);
  if (base.status !== "ok") return base;
  const env = environment(raw.data.environment, fallbackEnvironment);
  const product = enumValue(raw.data.product, "product", ["FLIGHT", "HOTEL", "CAR"] as const);
  const idFilter = identity(raw.data.identity);
  const userId = optionalId(raw.data.userId, "userId");
  const visitorId = optionalId(raw.data.visitorId, "visitorId");
  const provider = optionalText(raw.data.provider, "provider", 100);
  const correlation = enumValue(raw.data.correlation, "correlation", ["exact", "unavailable"] as const);
  const sourcePage = optionalText(raw.data.sourcePage, "sourcePage", 240);
  if (env.status !== "ok") return env;
  if (product.status !== "ok") return product;
  if (idFilter.status !== "ok") return idFilter;
  if (userId.status !== "ok") return userId;
  if (visitorId.status !== "ok") return visitorId;
  if (provider.status !== "ok") return provider;
  if (correlation.status !== "ok") return correlation;
  if (sourcePage.status !== "ok") return sourcePage;
  if (sourcePage.data && (!sourcePage.data.startsWith("/") || sourcePage.data.startsWith("//") || /[?#\\\\\s]/.test(sourcePage.data))) return invalid("sourcePage", "Use a normalized source path.");
  if ((idFilter.data === "guest" || idFilter.data === "unattributed") && userId.data) return invalid("userId", "userId conflicts with this identity filter.");
  if (idFilter.data === "unattributed" && visitorId.data) return invalid("visitorId", "visitorId conflicts with this identity filter.");
  const scope: AdminHandoffScope = { ...base.data, environment: env.data, product: product.data, identity: idFilter.data, userId: userId.data, visitorId: visitorId.data, provider: provider.data, correlation: correlation.data, sourcePage: sourcePage.data };
  return finish("handoffs", raw.data, { scope });
}

export function parseAdminSupportQuery(params: URLSearchParams): ParseResult<AdminSupportQuery> {
  const raw = values(params, SUPPORT_KEYS);
  if (raw.status !== "ok") return raw;
  const base = baseScope(raw.data);
  if (base.status !== "ok") return base;
  const status = enumValue(raw.data.status, "status", ["OPEN", "WAITING_ON_USER", "WAITING_ON_TEAM", "RESOLVED", "CLOSED"] as const);
  const priority = enumValue(raw.data.priority, "priority", ["LOW", "NORMAL", "HIGH", "URGENT"] as const);
  const category = optionalText(raw.data.category, "category", 80);
  const q = optionalText(raw.data.q, "q", 160);
  if (status.status !== "ok") return status;
  if (priority.status !== "ok") return priority;
  if (category.status !== "ok") return category;
  if (q.status !== "ok") return q;
  const scope: AdminSupportScope = { ...base.data, status: status.data, priority: priority.data, category: category.data, q: q.data };
  return finish("support", raw.data, { scope });
}

export function parseAdminDeletionQuery(params: URLSearchParams): ParseResult<AdminDeletionQuery> {
  const raw = values(params, DELETION_KEYS);
  if (raw.status !== "ok") return raw;
  const base = baseScope(raw.data);
  if (base.status !== "ok") return base;
  const status = enumValue(raw.data.status, "status", ["PENDING", "CANCELLED", "READY_FOR_REVIEW", "COMPLETED"] as const);
  const q = optionalText(raw.data.q, "q", 160);
  if (status.status !== "ok") return status;
  if (q.status !== "ok") return q;
  const scope: AdminDeletionScope = { ...base.data, status: status.data, q: q.data };
  return finish("deletions", raw.data, { scope });
}

export function parseAdminOperationalId(value: string): ParseResult<string> {
  return ID.test(value) ? { status: "ok", data: value } : invalid("id", "Invalid identifier.");
}

export function parseAdminOperationalEnvironment(params: URLSearchParams, fallback: PublicEnvironment): ParseResult<PublicEnvironment> {
  const raw = values(params, DETAIL_KEYS);
  if (raw.status !== "ok") return raw;
  return environment(raw.data.environment, fallback);
}
