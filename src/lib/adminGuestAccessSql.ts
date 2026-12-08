import { Prisma } from "@/generated/prisma/client";
import { verifiedHandoffSearchJoin } from "@/services/adminHandoffEvidence";
import { guestSessionOwnersSql, operationalGuestRowSql } from "./adminGuestSessionOwnership";
import { deviceHistoryWindow, DEVICE_HISTORY_PAGE_SIZE, type DeviceHistoryQuery } from "./adminDeviceHistory";
import { pageHistoryPlatformValues, pageHistoryTransport } from "./adminPageHistory";
import { pageViewCatalog, type PageViewKey } from "./pageViewCatalog";
import type { PublicEnvironment } from "./stagingSafety";
import { ISO_COUNTRY_CODES, countryCodeToCountryName } from "./geo/context";

export function accessDatePredicate(column: Prisma.Sql, window: { gte?: Date; lt?: Date; lte?: Date }) {
  return Prisma.sql`TRUE
    ${window.gte ? Prisma.sql`AND ${column} >= ${window.gte}` : Prisma.empty}
    ${window.lt ? Prisma.sql`AND ${column} < ${window.lt}` : Prisma.empty}
    ${window.lte ? Prisma.sql`AND ${column} <= ${window.lte}` : Prisma.empty}`;
}

const currentConsentedGuest = Prisma.sql`v."currentUserId" IS NULL AND v."consentStatus" = 'GRANTED'
  AND v."trackingDisabledAt" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = v."id")`;

const recordedCountryCodes = Prisma.join([...ISO_COUNTRY_CODES]);
const recordedCountryNames = Prisma.join(ISO_COUNTRY_CODES.map(code => countryCodeToCountryName(code) ?? code));

const possibleNetworkLocation = (location: Prisma.Sql) => Prisma.sql`jsonb_typeof(${location}) = 'object'
  AND ${location}->>'observedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
  AND ((${location}->'version' = '1'::jsonb AND ${location}->>'accuracy' = 'approximate-ip'
    AND ${location}->>'source' IN ('edge', 'maxmind', 'ipinfo-lite', 'edge-maxmind')
    AND ${location}->>'precision' IN ('country', 'subdivision', 'city')
    AND ${location}->>'countryCode' IN (${recordedCountryCodes}))
  OR (${location}->'version' = '2'::jsonb AND ${location}->>'ingress' IN ('authenticated-edge', 'verified-render')
    AND jsonb_typeof(${location}->'publicIp') = 'string'))`;

/** Match the account platform projection, not live presence or guessed device names. */
export function accountDevicePlatformPredicate(platform: DeviceHistoryQuery["platform"]) {
  const mobile = Prisma.sql`(s."deviceLabel" = 'Mobile device' OR strpos(s."deviceLabel", 'iPhone') > 0 OR strpos(s."deviceLabel", 'iPad') > 0 OR strpos(s."deviceLabel", 'Android') > 0)`;
  if (platform === "ios" || platform === "android") return Prisma.sql`AND s."client" = 'MOBILE' AND s."platform" = ${platform}`;
  if (platform === "mobile") return Prisma.sql`AND s."client" = 'WEB' AND ${mobile}`;
  if (platform === "desktop") return Prisma.sql`AND s."client" = 'WEB' AND NOT ${mobile}
    AND (s."deviceLabel" = 'Desktop device' OR strpos(s."deviceLabel", 'computer') > 0 OR right(s."deviceLabel", 3) = 'Mac')`;
  return Prisma.empty;
}

/** Access evidence is not an account session. Optional guest observations use
 * existing consented PAGE_VIEW records and exactly owned operations with
 * their own network evidence. Necessary guest activity uses already-retained
 * anonymous operational search/handoff records. Never join
 * temporary presence IDs to visitors, or expose raw network data/credentials. */
export function guestAccessRecordsSql(query: DeviceHistoryQuery, environment: PublicEnvironment, now: Date, id?: string | readonly string[], timeZone = "UTC") {
  const window = deviceHistoryWindow(query, now, timeZone);
  const identityPredicate = (column: Prisma.Sql) => typeof id === "string" ? Prisma.sql`AND ${column} = ${id}`
    : id ? id.length ? Prisma.sql`AND ${column} IN (${Prisma.join([...id])})` : Prisma.sql`AND FALSE`
    : Prisma.empty;
  const keys = Object.keys(pageViewCatalog) as PageViewKey[];
  const webKeys = keys.filter(key => pageViewCatalog[key].web.length > 0);
  const nativeKeys = keys.filter(key => pageViewCatalog[key].native.length > 0);
  const platforms = pageHistoryPlatformValues(query.platform ?? "all");
  const transport = pageHistoryTransport(query.platform ?? "all");
  const operation = (type: "search" | "handoff", direct: boolean) => {
    const table = type === "search" ? Prisma.sql`"SearchHistory" r` : Prisma.sql`"RedirectLog" r ${verifiedHandoffSearchJoin(false, true)}`;
    const meta = type === "search" ? Prisma.sql`r."query"` : Prisma.sql`r."metadata"`;
    const origin = type === "handoff" ? Prisma.sql`correlation."originatingGuestSessionId"` : Prisma.sql`NULL::text`;
    const observedAllowed = type === "handoff" ? Prisma.sql`NOT correlation."suppressObservedGuest"` : Prisma.sql`TRUE`;
    const session = Prisma.sql`COALESCE(${origin}, ${meta}->>'operationalSessionId')`;
    const source = Prisma.sql`${meta}->>'applicationSource'`;
    const webDevice = Prisma.sql`${source} = 'WEB' AND ${meta}->'guestAccess'->>'version' = '1'
      AND ${meta}->'guestAccess'->>'platform' IN ('desktop', 'mobile')`;
    const handoffPlatform = type === "handoff" ? Prisma.sql`WHEN ${meta}->'handoffDevice'->'version' = '1'::jsonb
      AND ${meta}->'handoffDevice'->>'platform' IN ('desktop', 'mobile') THEN ${meta}->'handoffDevice'->>'platform'` : Prisma.empty;
    // Native source already records a platform-bound app declaration. WEB
    // alone cannot establish desktop/mobile; only this request's saved
    // device observation can refine it. Legacy unobserved web stays coarse.
    const platform = Prisma.sql`CASE ${source} WHEN 'IOS' THEN 'ios' WHEN 'ANDROID' THEN 'android'
      WHEN 'WEB' THEN CASE ${handoffPlatform} WHEN ${webDevice} THEN ${meta}->'guestAccess'->>'platform' ELSE 'web' END
      ELSE 'unknown' END`;
    const ownerId = direct ? Prisma.sql`v."id"` : Prisma.sql`COALESCE(owner."canonicalVisitorId", owner."id")`;
    const owner = direct ? Prisma.sql`JOIN "Visitor" v ON v."id" = r."visitorId"` : Prisma.sql`JOIN session_owners owner ON owner."id" = ${session}`;
    const sourceKind = direct ? Prisma.sql`'consented'` : Prisma.sql`'operational'`;
    const location = Prisma.sql`${meta}->'networkLocation'`;
    const country = type === "search" ? Prisma.sql`CASE WHEN jsonb_typeof(r."query" #> '{searchNetwork,countryCode}') = 'string'
      THEN r."query" #>> '{searchNetwork,countryCode}' END` : Prisma.sql`NULL::text`;
    const searchIp = type === "search" ? Prisma.sql`CASE WHEN jsonb_typeof(r."query" #> '{searchNetwork,ipAddress}') = 'string'
      THEN r."query" #>> '{searchNetwork,ipAddress}' END` : Prisma.sql`NULL::text`;
    // An exactly correlated guest handoff keeps its operational origin. In all
    // other cases a current exclusive Visitor and an operational owner cannot
    // admit the same record. A directly owned operation adds access evidence
    // only when that operation itself has stored geography.
    const eligible = direct ? Prisma.sql`
      r."userId" IS NULL AND ${currentConsentedGuest} AND ${origin} IS NULL AND ${observedAllowed}
      AND ((${possibleNetworkLocation(location)}) OR upper(btrim(${country})) IN (${recordedCountryCodes}) OR (${searchIp}) IS NOT NULL)`
      : Prisma.sql`(${origin} IS NOT NULL OR (${observedAllowed} AND (${operationalGuestRowSql(meta, Prisma.sql`r."createdAt"`, Prisma.sql`r."userId"`, Prisma.sql`r."visitorId"`)})))
        AND ${session} ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND NOT EXISTS (SELECT 1 FROM "Visitor" existing WHERE existing."id" = ${session})`;
    return Prisma.sql`
      SELECT ${ownerId} AS "guestId", ${sourceKind}::text AS "guestSource",
        ${type} || ':' || r."id" AS "recordId", ${type}::text AS "evidence",
        ${platform} AS "platform",
        CASE ${source} WHEN 'IOS' THEN 'iOS device' WHEN 'ANDROID' THEN 'Android device'
          ELSE CASE WHEN ${webDevice} THEN ${meta}->'guestAccess'->>'deviceLabel' END END AS "deviceLabel",
        CASE WHEN ${webDevice} THEN ${meta}->'guestAccess'->>'browser' END AS "browser",
        CASE ${source} WHEN 'IOS' THEN 'iOS' WHEN 'ANDROID' THEN 'Android'
          ELSE CASE WHEN ${webDevice} THEN ${meta}->'guestAccess'->>'os' END END AS "os",
        NULL::text AS "locationLabel",
        ${searchIp} AS "recordedSearchIp",
        ${country} AS "recordedCountryCode",
        ${location} AS "networkLocation",
        r."createdAt" AS "at"
      FROM ${table} ${owner}
      WHERE ${eligible}
        AND ${meta}->>'environment' = ${environment}
        AND COALESCE(${source}, 'UNKNOWN') <> 'BOT'
        AND ${accessDatePredicate(Prisma.sql`r."createdAt"`, window)}
        ${identityPredicate(ownerId)}
        ${query.platform && query.platform !== "all" ? Prisma.sql`AND ${platform} = ${query.platform}` : Prisma.empty}
    `;
  };
  const consented = Prisma.sql`
    SELECT v."id" AS "guestId", 'consented'::text AS "guestSource",
      'page:' || a."id" AS "recordId", 'page'::text AS "evidence",
      CASE
        WHEN a."metadata"->>'transport' = 'native' THEN CASE
          WHEN a."metadata"->>'platform' IN ('iOS app', 'iOS app (reported)') THEN 'ios'
          WHEN a."metadata"->>'platform' IN ('Android app', 'Android app (reported)') THEN 'android' ELSE 'native' END
        ELSE CASE
          WHEN a."metadata"->>'platform' IN ('Desktop web', 'Desktop web (reported)') THEN 'desktop'
          WHEN a."metadata"->>'platform' IN ('Mobile web', 'Mobile web (reported)') THEN 'mobile' ELSE 'web' END
      END AS "platform",
      CASE WHEN a."metadata"->'guestAccess'->>'version' = '1' THEN a."metadata"->'guestAccess'->>'deviceLabel' END AS "deviceLabel",
      CASE WHEN a."metadata"->'guestAccess'->>'version' = '1' THEN a."metadata"->'guestAccess'->>'browser' END AS "browser",
      CASE WHEN a."metadata"->'guestAccess'->>'version' = '1' THEN a."metadata"->'guestAccess'->>'os' END AS "os",
      CASE WHEN a."metadata"->'guestAccess'->>'version' = '1' THEN a."metadata"->'guestAccess'->>'locationLabel' END AS "locationLabel",
      NULL::text AS "recordedSearchIp",
      NULL::text AS "recordedCountryCode",
      CASE WHEN a."metadata"->'guestAccess'->>'version' = '1' THEN a."metadata" #> '{guestAccess,networkLocation}' END AS "networkLocation",
      a."createdAt" AS "at"
    FROM "AnalyticsEvent" a JOIN "Visitor" v ON v."id" = a."visitorId"
    WHERE a."type" = 'PAGE_VIEW' AND a."name" = 'page_viewed'
      AND a."metadata"->>'environment' = ${environment}
      AND a."userId" IS NULL AND ${currentConsentedGuest}
      AND ${accessDatePredicate(Prisma.sql`a."createdAt"`, window)}
      AND ((a."metadata"->>'transport' = 'web' AND a."metadata"->>'pageKey' IN (${Prisma.join(webKeys)}))
        OR (a."metadata"->>'transport' = 'native' AND a."metadata"->>'pageKey' IN (${Prisma.join(nativeKeys)})))
      ${identityPredicate(Prisma.sql`v."id"`)}
      ${platforms.length ? Prisma.sql`AND a."metadata"->>'platform' IN (${Prisma.join(platforms)})` : Prisma.empty}
      ${transport ? Prisma.sql`AND a."metadata"->>'transport' = ${transport}` : Prisma.empty}
  `;
  return Prisma.sql`WITH session_owners AS MATERIALIZED (${guestSessionOwnersSql(environment, typeof id === "string" ? { profileIds: [id] } : id ? { profileIds: id } : undefined)})
    ${consented} UNION ALL ${operation("search", false)} UNION ALL ${operation("handoff", false)}
    UNION ALL ${operation("search", true)} UNION ALL ${operation("handoff", true)}`;
}

/** Identical source and filters for directory counts and detail history. */
export function guestAccessHistorySql(id: string, query: DeviceHistoryQuery, environment: PublicEnvironment, now: Date, timeZone = "UTC") {
  return Prisma.sql`
    WITH records AS MATERIALIZED (${guestAccessRecordsSql(query, environment, now, id, timeZone)})
    SELECT r.*, totals."total", totals."firstSeenAt", totals."lastSeenAt"
    FROM (SELECT COUNT(*)::bigint AS "total", MIN("at") AS "firstSeenAt", MAX("at") AS "lastSeenAt" FROM records) totals
    LEFT JOIN LATERAL (
      SELECT * FROM records ORDER BY "at" DESC, "recordId" ASC
      LIMIT ${DEVICE_HISTORY_PAGE_SIZE} OFFSET ${(query.page - 1) * DEVICE_HISTORY_PAGE_SIZE}
    ) r ON TRUE
    ORDER BY r."at" DESC NULLS LAST, r."recordId" ASC
  `;
}

/** Verify the requested identity when the selected access filters produce no rows. */
export function guestAccessIdentityExistsSql(id: string, environment: PublicEnvironment, now: Date) {
  return Prisma.sql`SELECT EXISTS (
      SELECT 1 FROM "Visitor" v
      WHERE v."id" = ${id} AND ${currentConsentedGuest}
    ) OR EXISTS (
      SELECT 1 FROM (${guestAccessRecordsSql({ range: "all", page: 1 }, environment, now, id)}) history
      WHERE "guestSource" = 'operational'
    ) AS "verified"`;
}

/** Latest actual location-bearing record per eligible identity and source,
 * independent of pagination. The same access evidence/consent/environment
 * predicates are used by the detail reader. A missing later observation
 * remains missing; this is explicitly a dated historical summary, not a fill.
 */
export function guestLatestRecordedLocationsSql(
  ids: readonly string[], query: DeviceHistoryQuery, environment: PublicEnvironment, now: Date, timeZone = "UTC",
  before?: { guestSource: "consented" | "operational"; sortAt: string; recordId: string },
) {
  const structured = Prisma.sql`(${possibleNetworkLocation(Prisma.sql`"networkLocation"`)}
    AND "networkLocation"->>'observedAt' <= ${now.toISOString()})`;
  return Prisma.sql`
    WITH locations AS (
      SELECT *, CASE WHEN ${structured} THEN "networkLocation"->>'observedAt'
        ELSE to_char("at", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END AS "sortAt"
      FROM (${guestAccessRecordsSql(query, environment, now, ids, timeZone)}) location_records
    )
    SELECT DISTINCT ON ("guestId", "guestSource")
      "guestId", "guestSource", "evidence", "locationLabel", "recordedCountryCode", "networkLocation", "at", "recordId", "sortAt", "recordedSearchIp"
    FROM locations
    WHERE (
      ${structured}
      OR ("evidence" = 'search' AND (upper(btrim("recordedCountryCode")) IN (${recordedCountryCodes}) OR "recordedSearchIp" IS NOT NULL))
      OR ("guestSource" = 'consented' AND "evidence" = 'page'
        AND length("locationLabel") BETWEEN 2 AND 100
        AND btrim("locationLabel") IN (${recordedCountryNames}))
    )
    ${before ? Prisma.sql`AND "guestSource" = ${before.guestSource}
      AND ("sortAt" < ${before.sortAt} OR ("sortAt" = ${before.sortAt} AND "recordId" > ${before.recordId}))` : Prisma.empty}
    ORDER BY "guestId", "guestSource", "sortAt" DESC, "recordId" ASC
  `;
}
