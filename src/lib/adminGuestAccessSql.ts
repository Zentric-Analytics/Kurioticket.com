import { Prisma } from "@/generated/prisma/client";
import { retainedCanonicalGuestSql, retainedCanonicalHandoffSql } from "./adminCanonicalGuest";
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
 * existing consented PAGE_VIEW records; necessary guest activity uses only
 * already-retained anonymous operational search/handoff records. Never join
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
  const operational = (type: "search" | "handoff") => {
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
    const parent = type === "handoff" ? retainedCanonicalHandoffSql(environment)
      : retainedCanonicalGuestSql(Prisma.sql`r."guestIdentityId"`, environment);
    const ownerId = Prisma.sql`COALESCE(${parent}, owner."canonicalVisitorId", owner."id")`;
    return Prisma.sql`
      SELECT ${ownerId} AS "guestId", 'operational'::text AS "guestSource",
        ${type} || ':' || r."id" AS "recordId", ${type}::text AS "evidence",
        ${platform} AS "platform",
        CASE ${source} WHEN 'IOS' THEN 'iOS device' WHEN 'ANDROID' THEN 'Android device'
          ELSE CASE WHEN ${webDevice} THEN ${meta}->'guestAccess'->>'deviceLabel' END END AS "deviceLabel",
        CASE WHEN ${webDevice} THEN ${meta}->'guestAccess'->>'browser' END AS "browser",
        CASE ${source} WHEN 'IOS' THEN 'iOS' WHEN 'ANDROID' THEN 'Android'
          ELSE CASE WHEN ${webDevice} THEN ${meta}->'guestAccess'->>'os' END END AS "os",
        NULL::text AS "locationLabel",
        ${type === "search" ? Prisma.sql`CASE WHEN jsonb_typeof(r."query" #> '{searchNetwork,countryCode}') = 'string' THEN r."query" #>> '{searchNetwork,countryCode}' END` : Prisma.sql`NULL::text`} AS "recordedCountryCode",
        r."createdAt" AS "at"
      FROM ${table}
      LEFT JOIN session_owners owner ON owner."id" = ${session}
      WHERE ((r."userId" IS NULL AND ${parent} IS NOT NULL)
        OR (owner."id" IS NOT NULL AND (${origin} IS NOT NULL OR (${observedAllowed} AND (${operationalGuestRowSql(meta, Prisma.sql`r."createdAt"`, Prisma.sql`r."userId"`, Prisma.sql`r."visitorId"`)})))
          AND ${session} ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'))
        AND ${meta}->>'environment' = ${environment}
        AND COALESCE(${source}, 'UNKNOWN') <> 'BOT'
        AND NOT EXISTS (SELECT 1 FROM "Visitor" existing WHERE existing."id" = ${session})
        AND ${accessDatePredicate(Prisma.sql`r."createdAt"`, window)}
        ${identityPredicate(ownerId)}
        ${query.platform && query.platform !== "all" ? Prisma.sql`AND ${platform} = ${query.platform}` : Prisma.empty}
    `;
  };
  const visitorOwner = Prisma.sql`COALESCE(${retainedCanonicalGuestSql(Prisma.sql`v."guestIdentityId"`, environment)}, v."id")`;
  const consented = Prisma.sql`
    SELECT ${visitorOwner} AS "guestId", 'consented'::text AS "guestSource",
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
      NULL::text AS "recordedCountryCode",
      a."createdAt" AS "at"
    FROM "AnalyticsEvent" a JOIN "Visitor" v ON v."id" = a."visitorId"
    WHERE a."type" = 'PAGE_VIEW' AND a."name" = 'page_viewed'
      AND a."metadata"->>'environment' = ${environment}
      AND a."userId" IS NULL AND v."currentUserId" IS NULL
      AND v."consentStatus" = 'GRANTED' AND v."trackingDisabledAt" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = v."id")
      AND ${accessDatePredicate(Prisma.sql`a."createdAt"`, window)}
      AND ((a."metadata"->>'transport' = 'web' AND a."metadata"->>'pageKey' IN (${Prisma.join(webKeys)}))
        OR (a."metadata"->>'transport' = 'native' AND a."metadata"->>'pageKey' IN (${Prisma.join(nativeKeys)})))
      ${identityPredicate(visitorOwner)}
      ${platforms.length ? Prisma.sql`AND a."metadata"->>'platform' IN (${Prisma.join(platforms)})` : Prisma.empty}
      ${transport ? Prisma.sql`AND a."metadata"->>'transport' = ${transport}` : Prisma.empty}
  `;
  return Prisma.sql`WITH session_owners AS MATERIALIZED (${guestSessionOwnersSql(environment, typeof id === "string" ? { profileIds: [id] } : id ? { profileIds: id } : undefined)})
    ${consented} UNION ALL ${operational("search")} UNION ALL ${operational("handoff")}`;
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
      SELECT 1 FROM "GuestIdentity" g WHERE g."id" = ${id} AND g."environment" = ${environment} AND g."retainUntil" > ${now}
    ) OR EXISTS (
      SELECT 1 FROM "Visitor" v
      WHERE v."id" = ${id} AND v."currentUserId" IS NULL
        AND ${retainedCanonicalGuestSql(Prisma.sql`v."guestIdentityId"`, environment)} IS NULL
        AND v."consentStatus" = 'GRANTED' AND v."trackingDisabledAt" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = v."id")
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
) {
  const names = ISO_COUNTRY_CODES.map(code => countryCodeToCountryName(code) ?? code);
  return Prisma.sql`
    SELECT DISTINCT ON ("guestId", "guestSource")
      "guestId", "guestSource", "evidence", "locationLabel", "recordedCountryCode", "at"
    FROM (${guestAccessRecordsSql(query, environment, now, ids, timeZone)}) location_records
    WHERE (
      ("guestSource" = 'operational' AND "evidence" = 'search'
        AND upper(btrim("recordedCountryCode")) IN (${Prisma.join([...ISO_COUNTRY_CODES])}))
      OR ("guestSource" = 'consented' AND "evidence" = 'page'
        AND length("locationLabel") BETWEEN 2 AND 100
        AND regexp_replace("locationLabel", '^.*, ', '') IN (${Prisma.join(names)}))
    )
    ORDER BY "guestId", "guestSource", "at" DESC, "recordId" ASC
  `;
}
