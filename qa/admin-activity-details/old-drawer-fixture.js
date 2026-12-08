// Synthetic only. Used to render the original pre-change IdentityActivityPanel
// in a sandbox without copying any customer, guest or staging data.
import { registeredAccountId, registeredLocationEvidence } from "./network-location-fixture.js";

const id = "qa-guest-activity-0001";
const since = new Date("2026-10-22T17:39:00.000Z");
const events = [
  { id: "qa-s-1", visitorId: id, userId: null, type: "FLIGHT", origin: "LOS", destination: "IST", status: "SUCCESS", createdAt: new Date("2026-10-22T17:43:00.000Z") },
  { id: "qa-s-2", visitorId: id, userId: null, type: "HOTEL", origin: null, destination: "Johannesburg", status: "SUCCESS", createdAt: new Date("2026-10-22T17:47:00.000Z") },
];
const handoffs = [
  { id: "qa-r-1", visitorId: id, userId: null, type: "FLIGHT", provider: "Duffel", route: "LOS-IST", createdAt: new Date("2026-10-22T17:46:00.000Z") },
];
const journeyEvents = [
  { id: "qa-j-1", type: "RESULTS_VIEWED", product: "HOTEL", provider: null, createdAt: new Date("2026-10-22T17:48:00.000Z"),
    searchHistoryId: "qa-s-2", redirectLogId: null, journey: { id: "qa-journey-hotel", visitorId: id, startedAt: since },
    searchHistory: events[1], redirectLog: null },
  { id: "qa-j-2", type: "OFFER_SELECTED", product: "FLIGHT", provider: "Jetabroad", createdAt: new Date("2026-10-22T17:45:00.000Z"),
    searchHistoryId: "qa-s-1", redirectLogId: null, journey: { id: "qa-journey-flight", visitorId: id, startedAt: since },
    searchHistory: events[0], redirectLog: null },
];
// Synthetic same-day sessions validate the compact preview without live data.
const currentDayUtc = new Date().toISOString().slice(0, 10) + "T00:00:00.000Z";
const dayStart = new Date(currentDayUtc).getTime();
const { observedAt: locationObservedAt, location: accountNetworkLocation } = registeredLocationEvidence();
const syntheticSessions = [
  ...Array.from({ length: 4 }, (_, index) => ({
    id: "qa-device-" + index, client: index % 2 ? "MOBILE" : "WEB",
    platform: index % 2 ? "ios" : null,
    deviceLabel: index % 2 ? "iOS device" : "Windows computer",
    browser: index % 2 ? null : "Firefox 160", os: index % 2 ? "iOS" : "Windows",
    locationLabel: index === 2 ? "Lagos, Lagos State, Nigeria" : null,
    createdAt: new Date(index === 2 ? dayStart - 60_000 : dayStart + index * 1000),
    lastSeenAt: new Date(index === 2 ? dayStart - 1_000 : dayStart + (index + 1) * 1000),
    ...(index === 2 ? {
      networkLocationObservedAt: locationObservedAt,
      networkLocation: accountNetworkLocation,
    } : {}),
    expiresAt: new Date(dayStart + 7 * 86_400_000),
    revokedAt: index === 1 || index === 3 ? new Date(dayStart + 5_000) : null,
    revokeReason: index === 1 ? "mobile_logout" : index === 3 ? "password_reset" : null,
  })),
  {
    id: "qa-device-yesterday", client: "WEB", platform: null,
    deviceLabel: "Mac", browser: "Safari 18", os: "macOS",
    locationLabel: null, createdAt: new Date(dayStart - 86_400_000),
    lastSeenAt: new Date(dayStart - 86_400_000),
    expiresAt: new Date(dayStart - 60_000), revokedAt: null, revokeReason: null,
  },
];
function selectSyntheticSessions(where = {}) {
  const dates = where.lastSeenAt ?? {};
  return syntheticSessions.filter(item =>
    (!where.client || item.client === where.client)
    && (!where.platform || item.platform === where.platform)
    && (!dates.gte || item.lastSeenAt >= dates.gte)
    && (!dates.lte || item.lastSeenAt <= dates.lte)
    && (!dates.lt || item.lastSeenAt < dates.lt));
}

function matchesWebPlatform(row, desktop) {
  const name = row.deviceLabel ?? "";
  const mobile = name === "Mobile device" || ["iPhone", "iPad", "Android"].some(label => name.includes(label));
  return row.client === "WEB" && (desktop ? !mobile && (name === "Desktop device" || name.includes("computer") || name.endsWith("Mac")) : mobile);
}
// Raw-query fixtures retain the same result shapes as their production readers.
// A device-presence response cannot stand in for a recorded guest location.
const syntheticGuestLocations = [
  { guestId: "12345678-1234-4123-8123-123456789abc", platform: "android" },
  ...["desktop", "mobile", "ios", "android", "web"].map(platform => ({
    guestId: "22345678-1234-4123-8123-123456789abc", platform,
  })),
  {
    guestId: "42345678-1234-4123-8123-123456789abc", platform: "android",
    networkLocation: {
      version: 1, countryCode: "NG", city: "Lagos", subdivisionCode: "NG-LA", subdivisionName: "Lagos State",
      observedAt: "2026-10-22T17:51:00.000Z", resolvedAt: null, source: "edge", precision: "city", accuracy: "approximate-ip",
    },
  },
].map((row, index) => ({
  ...row, recordId: "search:qa-network-" + index, guestSource: "operational", evidence: "search",
  locationLabel: null, recordedCountryCode: "NG", networkLocation: row.networkLocation ?? null,
  at: new Date(row.networkLocation?.observedAt ?? currentDayUtc),
  sortAt: row.networkLocation?.observedAt ?? currentDayUtc, environment: "staging",
}));

function syntheticQueryRows(statement) {
  const text = statement?.text;
  const values = statement?.values;
  if (typeof text !== "string" || !Array.isArray(values)) throw new Error("Unsupported synthetic database query");
  const binding = (scope, pattern) => {
    const match = scope.match(pattern);
    return match ? values[Number(match[1]) - 1] : undefined;
  };
  const bindings = (scope, pattern) => {
    const match = scope.match(pattern);
    return match ? [...match[1].matchAll(/\$(\d+)/g)].map(item => values[Number(item[1]) - 1]) : [];
  };
  const accountScope = withLocation => {
    const dateColumn = withLocation ? String.raw`GREATEST\(s\."lastSeenAt", s\."networkLocationObservedAt"\)` : String.raw`s\."lastSeenAt"`;
    const bounds = [...text.matchAll(new RegExp(`${dateColumn}\\s*(>=|<=|<)\\s*\\$(\\d+)`, "g"))]
      .map(([, operator, index]) => ({ operator, at: values[Number(index) - 1] }));
    if (bounds.some(bound => !(bound.at instanceof Date))) throw new Error("Invalid synthetic account date scope");
    const native = binding(text, /s\."client" = 'MOBILE' AND s\."platform" = \$(\d+)/);
    const web = text.includes(`s."client" = 'WEB' AND `);
    const desktop = text.includes(`s."client" = 'WEB' AND NOT `);
    return { bounds, accessAt(row) {
      if (native && (row.client !== "MOBILE" || row.platform !== native)) return null;
      if (web && !matchesWebPlatform(row, desktop)) return null;
      const at = withLocation && row.networkLocationObservedAt > row.lastSeenAt ? row.networkLocationObservedAt : row.lastSeenAt;
      return bounds.every(bound => bound.operator === ">=" ? at >= bound.at : bound.operator === "<=" ? at <= bound.at : at < bound.at) ? at : null;
    } };
  };
  if (/SELECT\s+DISTINCT\s+ON\s*\("guestId",\s*"guestSource"\)/.test(text) && text.includes(") location_records")) {
    // Match the observation's own typed country projection before locating
    // its source. The ownership CTE may also read SearchHistory.
    const projection = text.match(/CASE WHEN jsonb_typeof\((\w+)\."query" #> '\{searchNetwork,countryCode\}'\) = 'string'\s+THEN \1\."query" #>> '\{searchNetwork,countryCode\}' END AS "recordedCountryCode",\s+(?:\1\."query"->'networkLocation' AS "networkLocation",\s+)?\1\."createdAt" AS "at"\s+FROM "SearchHistory" \1\b/);
    const alias = projection?.[1];
    const start = projection ? text.indexOf(`FROM "SearchHistory" ${alias}`, projection.index) : -1;
    const end = text.indexOf("UNION ALL", start);
    const search = start >= 0 ? text.slice(start, end >= 0 ? end : undefined) : "";
    const session = `${alias}."query"->>'operationalSessionId'`;
    const ownerJoin = 'JOIN session_owners owner ON owner."id" = ';
    // The current production query scopes the canonical owner, not just the
    // raw session ID. These fixtures have no overlapping visitor/session
    // ownership. Only the handoff branch can supply a verified earlier origin.
    if (!text.includes('session_owners AS MATERIALIZED')
      || !(search.includes(ownerJoin + session) || search.includes(ownerJoin + `COALESCE(NULL::text, ${session})`))
      || !search.includes(`${alias}."userId" IS NULL`)
      || !search.includes(`${alias}."visitorId" IS NULL OR`)
      || !search.includes('NOT EXISTS (SELECT 1 FROM "Visitor" existing')
      || !search.includes('COALESCE(owner."canonicalVisitorId", owner."id") IN (')) {
      throw new Error("Unscoped synthetic guest location query");
    }
    const environment = binding(search, new RegExp(String.raw`${alias}\."query"->>'environment'\s*=\s*\$(\d+)`));
    const requested = new Set(bindings(search, /COALESCE\(owner\."canonicalVisitorId",\s*owner\."id"\)\s+IN\s*\(([^)]+)\)/));
    if (typeof environment !== "string" || !requested.size) throw new Error("Missing synthetic guest ownership scope");
    const platform = binding(search, /END\s*=\s*\$(\d+)/);
    const bounds = [...search.matchAll(new RegExp(String.raw`${alias}\."createdAt"\s*(>=|<=|<)\s*\$(\d+)`, "g"))]
      .map(match => ({ operator: match[1], at: values[Number(match[2]) - 1] }));
    if (!bounds.length || bounds.some(bound => !(bound.at instanceof Date))) throw new Error("Missing synthetic guest date scope");
    const selected = syntheticGuestLocations.filter(row => row.environment === environment && requested.has(row.guestId)
      && (!platform || row.platform === platform)
      && bounds.every(bound => bound.operator === ">=" ? row.at >= bound.at : bound.operator === "<=" ? row.at <= bound.at : row.at < bound.at));
    const latest = new Map();
    const before = binding(text, /AND \("sortAt" < \$(\d+) OR/);
    const beforeId = binding(text, /AND "recordId" > \$(\d+)\)\)/);
    const scopedSource = binding(text, /\sAND "guestSource" = \$(\d+)/);
    for (const row of selected) {
      if (scopedSource && row.guestSource !== scopedSource) continue;
      if (before && (row.sortAt > before || (row.sortAt === before && row.recordId <= beforeId))) continue;
      const key = row.guestSource + ":" + row.guestId;
      const previous = latest.get(key);
      if (!previous || previous.sortAt < row.sortAt || (previous.sortAt === row.sortAt && previous.recordId > row.recordId)) latest.set(key, row);
    }
    const structuredProjection = projection[0].includes('AS "networkLocation"');
    return [...latest.values()].map(({ guestId, guestSource, evidence, locationLabel, recordedCountryCode, networkLocation, at, sortAt, recordId }) => ({
      guestId, guestSource, evidence, locationLabel, recordedCountryCode, at,
      ...(structuredProjection ? { networkLocation, sortAt, recordId } : {}),
    }));
  }
  const latestAccess = text.match(/FROM "AccountSession" s WHERE s\."userId" = \$(\d+)\s*(?:AND GREATEST\(s\."lastSeenAt", s\."networkLocationObservedAt"\) BETWEEN \$(\d+) AND \$(\d+)\s*)?ORDER BY GREATEST\(s\."lastSeenAt", s\."networkLocationObservedAt"\) DESC, s\."id" DESC LIMIT 1\s*$/);
  if (latestAccess && text.includes('s."networkLocation", s."networkLocationObservedAt"')) {
    const [, ownerIndex, startIndex, endIndex] = latestAccess;
    const userId = values[Number(ownerIndex) - 1];
    const start = startIndex ? values[Number(startIndex) - 1] : null;
    const end = endIndex ? values[Number(endIndex) - 1] : null;
    if (typeof userId !== "string" || (startIndex && (!(start instanceof Date) || !(end instanceof Date)))) {
      throw new Error("Unscoped synthetic account access preview query");
    }
    if (userId !== registeredAccountId) return [];
    const accessAt = accountScope(true).accessAt;
    return syntheticSessions.filter(row => (!start || accessAt(row) >= start) && (!end || accessAt(row) <= end))
      .sort((a, b) => +accessAt(b) - +accessAt(a) || b.id.localeCompare(a.id)).slice(0, 1);
  }
  if (text.includes('WITH matching AS MATERIALIZED (') && text.includes('SELECT page.*, totals."total"')) {
    const userId = binding(text, /FROM "AccountSession" s WHERE s\."userId" = \$(\d+)/);
    const limit = binding(text, /ORDER BY "accessAt" DESC, "id" DESC\s+LIMIT \$(\d+) OFFSET \$(\d+)/);
    const skip = binding(text, /OFFSET \$(\d+)/);
    const withLocation = text.includes('GREATEST(s."lastSeenAt", s."networkLocationObservedAt") AS "accessAt"');
    const scope = accountScope(withLocation);
    if (typeof userId !== "string" || !Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(skip) || skip < 0
      || !scope.bounds.some(bound => bound.operator === "<=")) {
      throw new Error("Unscoped synthetic account device history query");
    }
    const matching = userId === registeredAccountId ? syntheticSessions.flatMap(session => {
      const accessAt = scope.accessAt(session);
      const { networkLocation, networkLocationObservedAt, ...row } = session;
      return accessAt ? [{ ...row, accessAt, ...(withLocation ? { networkLocation, networkLocationObservedAt } : {}) }] : [];
    }) : [];
    const total = BigInt(matching.length);
    const page = matching.sort((a, b) => +b.accessAt - +a.accessAt || b.id.localeCompare(a.id)).slice(skip, skip + limit);
    return page.length ? page.map(row => ({ ...row, total })) : [{ id: null, total }];
  }
  if (text.includes('SELECT DISTINCT ON (s."userId") s."userId", s."locationLabel"') &&
    text.includes('FROM "AccountSession" s WHERE s."userId" IN (')) {
    const users = bindings(text, /s\."userId"\s+IN\s*\(([^)]+)\)/);
    if (!users.length) throw new Error("Missing synthetic account location ownership scope");
    if (!users.includes(registeredAccountId)) return [];
    const includesStructuredLocation = text.includes('s."networkLocation", s."networkLocationObservedAt"');
    const reported = syntheticSessions.find(row => row.id === "qa-device-2");
    if (!accountScope(includesStructuredLocation).accessAt(reported)) return [];
    const { id, lastSeenAt, locationLabel, networkLocation, networkLocationObservedAt } = reported;
    return [{ userId: registeredAccountId, id, lastSeenAt, locationLabel,
      ...(includesStructuredLocation ? { networkLocation, networkLocationObservedAt } : {}) }];
  }
  if (text.includes('COALESCE(BOOL_OR(p."accountSessionId" IS NOT NULL), FALSE) AS "online"')
    && text.includes('FROM "AccountSession" s')) {
    const environment = binding(text, /p\."environment"\s*=\s*\$(\d+)/);
    const userId = binding(text, /s\."userId"\s*=\s*\$(\d+)/);
    const requested = new Set(bindings(text, /s\."id"\s+IN\s*\(([^)]+)\)/));
    if (environment !== "staging" || !["qa-registered-0001", "qa-registered-unavailable-0001", "qa-admin"].includes(userId)) return [];
    return [{ id: "qa-device-0", online: true }, { id: "qa-device-2", online: false }].filter(row => requested.has(row.id));
  }
  throw new Error("Unsupported synthetic database query");
}
const db = {
  visitor: { findFirst: async () => ({ id, firstSeenAt: since, lastSeenAt: new Date("2026-10-22T17:48:00.000Z") }) },
  user: { findUnique: async ({ where }) =>
    ["qa-registered-0001", "qa-registered-unavailable-0001", "qa-admin"].includes(where.id)
      ? { id: where.id, email: "customer.qa@example.invalid", role: "USER", status: "ACTIVE" }
      : null },
  $queryRaw: async statement => syntheticQueryRows(statement),
  accountSession: {
    findMany: async ({ where, take = 20, skip = 0 }) =>
      selectSyntheticSessions(where).sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime()).slice(skip, skip + take),
    count: async ({ where }) => selectSyntheticSessions(where).length,
  },
  searchHistory: { findMany: async () => events },
  redirectLog: { findMany: async () => handoffs },
  analyticsEvent: { findMany: async () => [] },
  journeyEvent: { findMany: async () => journeyEvents },
};
export async function withOptionalDb(work, fallback) {
  try { return await work(db); } catch { return fallback; }
}

export function getOptionalPrisma(){ return db; }
export function getPrisma(){ return db; }
export function isDatabaseConfigured(){ return true; }
