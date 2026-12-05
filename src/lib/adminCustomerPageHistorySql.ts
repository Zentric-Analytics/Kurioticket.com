import { Prisma } from "@/generated/prisma/client";
import { activitySource, type ActivityCursor, type ActivityOrder } from "./adminIdentityActivity";
import type { IdentityKind } from "./adminIdentityJourney";
import { pageViewCatalog, type PageViewKey } from "./pageViewCatalog";
import { getPublicEnvironment, type PublicEnvironment } from "./stagingSafety";
import { retainedCanonicalGuestSql } from "./adminCanonicalGuest";

type CustomerPageVisibility = {
  environment: PublicEnvironment;
  window: { gte?: Date; lt?: Date };
  keys: readonly PageViewKey[];
  platforms: readonly string[];
  transport: "web" | "native" | null;
};

/** Resolve the current consent and exclusive verified owner once per Visitor. */
export function eligibleCustomerPageVisitorsSql(owner?: { kind: IdentityKind; id?: string }, environment = getPublicEnvironment()) {
  const guestOwner = Prisma.sql`COALESCE(${retainedCanonicalGuestSql(Prisma.sql`v."guestIdentityId"`, environment)}, v."id")`;
  const scope = owner?.kind === "user" ? Prisma.sql`AND v."currentUserId" IS NOT NULL
    ${owner.id ? Prisma.sql`AND v."currentUserId" = ${owner.id}` : Prisma.empty}`
    : owner?.kind === "guest" ? Prisma.sql`AND v."currentUserId" IS NULL
      ${owner.id ? Prisma.sql`AND ${guestOwner} = ${owner.id}` : Prisma.empty}` : Prisma.empty;
  return Prisma.sql`
    SELECT v."id", v."currentUserId", u."name", u."email", ${guestOwner} AS "guestId"
    FROM "Visitor" v LEFT JOIN "User" u ON u."id" = v."currentUserId"
    WHERE v."consentStatus" = 'GRANTED' AND v."trackingDisabledAt" IS NULL ${scope}
      AND (
        (v."currentUserId" IS NULL
          AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = v."id"))
        OR
        (v."currentUserId" IS NOT NULL AND u."status" = 'ACTIVE' AND u."emailVerified" IS NOT NULL
          AND EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = v."id" AND l."userId" = v."currentUserId")
          AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = v."id" AND l."userId" <> v."currentUserId"))
      )
  `;
}

/** The caller joins alias v to the materialized eligible Visitor set. */
export function customerPageVisibilitySql({ environment, window, keys, platforms, transport }: CustomerPageVisibility) {
  const routeConditions = (["web", "native"] as const).flatMap(source => {
    if (transport && source !== transport) return [];
    const matchingKeys = keys.filter(key => pageViewCatalog[key][source].length > 0);
    return matchingKeys.length ? [Prisma.sql`(a."metadata"->>'transport' = ${source} AND a."metadata"->>'pageKey' IN (${Prisma.join(matchingKeys)}))`] : [];
  });
  return Prisma.sql`
    a."type" = 'PAGE_VIEW' AND a."name" = 'page_viewed'
    AND (a."userId" IS NULL OR a."userId" = v."currentUserId")
    AND a."metadata"->>'environment' = ${environment}
    ${window.gte ? Prisma.sql`AND a."createdAt" >= ${window.gte}` : Prisma.empty}
    ${window.lt ? Prisma.sql`AND a."createdAt" < ${window.lt}` : Prisma.empty}
    AND (${routeConditions.length ? Prisma.join(routeConditions, " OR ") : Prisma.sql`FALSE`})
    ${platforms.length ? Prisma.sql`AND a."metadata"->>'platform' IN (${Prisma.join(platforms)})` : Prisma.empty}
  `;
}

function pageSeek(cursor: ActivityCursor | undefined, order: ActivityOrder) {
  if (!cursor) return Prisma.empty;
  const at = new Date(cursor.at);
  const cursorSource = activitySource(cursor.id);
  const operator = order === "oldest"
    ? cursorSource < "e" ? Prisma.sql`>=` : Prisma.sql`>`
    : cursorSource < "e" ? Prisma.sql`<=` : Prisma.sql`<`;
  return cursorSource === "e"
    ? Prisma.sql`AND (p."createdAt" ${operator} ${at} OR (p."createdAt" = ${at} AND p."id" > ${cursor.id.slice(2)}))`
    : Prisma.sql`AND p."createdAt" ${operator} ${at}`;
}

export function customerPageOwnerHistorySql(owner: { kind: IdentityKind; id: string }, visibility: CustomerPageVisibility,
  page: { take: number; skip?: number; total: boolean; cursor?: ActivityCursor; order: ActivityOrder } | null) {
  const eligible = eligibleCustomerPageVisitorsSql(owner, visibility.environment);
  const filter = customerPageVisibilitySql(visibility);
  const joined = Prisma.sql`FROM "AnalyticsEvent" a JOIN eligible_visitors v ON v."id" = a."visitorId" WHERE ${filter}`;
  const prelude = Prisma.sql`WITH eligible_visitors AS MATERIALIZED (${eligible})`;
  if (!page) return Prisma.sql`${prelude} SELECT COUNT(*)::bigint AS "total" ${joined}`;
  // Match the existing AnalyticsEvent seek order at cross-source equal timestamps.
  const order = page.order === "oldest" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const projection = Prisma.sql`a."id", a."createdAt", a."type", a."name", a."metadata", a."userId", a."visitorId"`;
  const slice = Prisma.sql`ORDER BY p."createdAt" ${order}, p."id" ASC LIMIT ${page.take} OFFSET ${page.skip ?? 0}`;
  if (!page.total) return Prisma.sql`
    ${prelude}, matching AS (SELECT a."id", a."createdAt" ${joined}),
    selected AS (SELECT p.* FROM matching p WHERE TRUE ${pageSeek(page.cursor, page.order)} ${slice})
    SELECT ${projection} FROM selected p JOIN "AnalyticsEvent" a ON a."id" = p."id"
    ORDER BY p."createdAt" ${order}, p."id" ASC
  `;
  // Count and bound the display IDs in the same indexed candidate scan. Fetch
  // full metadata for the selected page only and keep a total for empty pages.
  return Prisma.sql`
    ${prelude}, matching AS MATERIALIZED (SELECT a."id", a."createdAt" ${joined})
    SELECT ${projection}, totals."total"
    FROM (SELECT COUNT(*)::bigint AS "total" FROM matching) totals
    LEFT JOIN LATERAL (SELECT p.* FROM matching p WHERE TRUE ${pageSeek(page.cursor, page.order)} ${slice}) p ON TRUE
    LEFT JOIN "AnalyticsEvent" a ON a."id" = p."id"
    ORDER BY p."createdAt" ${order} NULLS LAST, p."id" ASC
  `;
}
