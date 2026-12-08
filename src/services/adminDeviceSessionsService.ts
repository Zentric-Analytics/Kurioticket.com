import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { onlinePresenceWindowSeconds } from "@/lib/onlinePresence";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { getOnlinePresenceSnapshot } from "@/services/onlinePresenceService";
import { getOptionalPrisma } from "@/lib/prisma";
import { deviceTodayWindow, deviceHistoryWindow, DEVICE_HISTORY_PAGE_SIZE, type DeviceHistoryQuery } from "@/lib/adminDeviceHistory";
import { accessDatePredicate, accountDevicePlatformPredicate } from "@/lib/adminGuestAccessSql";
import { accountSessionIpReference, projectAccountSessionLocation } from "@/lib/accountSessionNetworkLocation";
import type { AdminNetworkIpReference } from "@/lib/adminNetworkIpReference";

/** A bounded, account-owned view. Never return tokens, IPs or raw user agents. */
export type AdminDeviceSession = {
  id: string;
  client: "WEB" | "MOBILE";
  platform: string | null;
  deviceLabel: string | null;
  browser: string | null;
  os: string | null;
  locationLabel: string | null;
  locationObservedAt?: Date | null;
  ipReference?: AdminNetworkIpReference;
  lastSeenAt: Date;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  revokeReason: string | null;
};

export type DeviceSessionResult =
  | { status: "ok"; sessions: AdminDeviceSession[] }
  | { status: "unavailable" };

export type FullDeviceHistoryResult =
  | { status: "ok"; owner: { id: string; name: string | null; email: string | null }; sessions: AdminDeviceSession[]; total: number; hasNext: boolean; onlineSessionIds: string[] | null; validSessionIds: string[] | null }
  | { status: "not_found" }
  | { status: "unavailable" };

const deviceFields = {
  id: true, client: true, platform: true,
  deviceLabel: true, browser: true, os: true, locationLabel: true,
  lastSeenAt: true, createdAt: true, expiresAt: true, revokedAt: true, revokeReason: true,
} satisfies Prisma.AccountSessionSelect;

const deviceSqlFields = Prisma.sql`s."id", s."client", s."platform", s."deviceLabel", s."browser", s."os", s."locationLabel",
  s."lastSeenAt", s."createdAt", s."expiresAt", s."revokedAt", s."revokeReason"`;
const locationSqlFields = Prisma.sql`, s."networkLocation", s."networkLocationObservedAt"`;
const recordedAccessAt = Prisma.sql`GREATEST(s."lastSeenAt", s."networkLocationObservedAt")`;

type StoredDeviceSession = Omit<AdminDeviceSession, "locationObservedAt"> & {
  networkLocation?: unknown;
  networkLocationObservedAt?: Date | null;
};
type DeviceHistoryPageRow = { total: bigint } & ({ id: null } | StoredDeviceSession & { accessAt: Date });

function projectDeviceSession({ networkLocation, networkLocationObservedAt, ...row }: StoredDeviceSession): AdminDeviceSession {
  const location = projectAccountSessionLocation({ networkLocation, networkLocationObservedAt, locationLabel: row.locationLabel });
  const ipReference = accountSessionIpReference(row.id, location);
  return { ...row, locationLabel: location.locationLabel, locationObservedAt: location.locationObservedAt, ...(ipReference ? { ipReference } : {}) };
}

async function readLegacyAccountLocations<T>(
  db: NonNullable<ReturnType<typeof getOptionalPrisma>>, error: unknown, read: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return db.$transaction(async tx => {
    // Old columns are safe to interpret as legacy only if the structured pair
    // is genuinely absent. Hold the read lock until after the fallback query.
    await tx.$executeRaw`LOCK TABLE "AccountSession" IN ACCESS SHARE MODE`;
    const [schema] = await tx.$queryRaw<Array<{ legacy: boolean }>>`
      SELECT COUNT(*) = 0 AS "legacy"
      FROM pg_attribute
      WHERE attrelid = to_regclass('"AccountSession"') AND NOT attisdropped
        AND attname IN ('networkLocation', 'networkLocationObservedAt')
    `;
    if (schema?.legacy !== true) throw error;
    return read(tx);
  });
}

export async function loadAdminDeviceSessions(userId: string, timeZone = "UTC", now = new Date(), range: "today" | "all" = "today"): Promise<DeviceSessionResult> {
  try {
    const db = getOptionalPrisma();
    if (!db) return { status: "unavailable" };
    const window = deviceTodayWindow(now, timeZone);
    let sessions: StoredDeviceSession[];
    try {
      // The all-time preview may include a heartbeat committed after the page
      // request began. Today's explicit observation window remains bounded.
      sessions = await db.$queryRaw<StoredDeviceSession[]>(Prisma.sql`
        SELECT ${deviceSqlFields}${locationSqlFields}
        FROM "AccountSession" s WHERE s."userId" = ${userId}
          ${range === "today" ? Prisma.sql`AND ${recordedAccessAt} BETWEEN ${window.gte} AND ${window.lte}` : Prisma.empty}
        ORDER BY ${recordedAccessAt} DESC, s."id" DESC LIMIT 1
      `);
    } catch (error) {
      sessions = await readLegacyAccountLocations(db, error, tx => tx.accountSession.findMany({
        where: { userId, ...(range === "today" ? { lastSeenAt: window } : {}) },
        orderBy: [{ lastSeenAt: "desc" }, { id: "desc" }],
        take: 1,
        select: deviceFields,
      }));
    }
    return { status: "ok", sessions: sessions.map(projectDeviceSession) };
  } catch {
    return { status: "unavailable" };
  }
}

type AccountRecordedLocation = { locationLabel: string | null; locationObservedAt: Date | null; ipReference?: AdminNetworkIpReference };
type StoredAccountLocation = Pick<StoredDeviceSession, "id" | "lastSeenAt" | "locationLabel" | "networkLocation" | "networkLocationObservedAt">
  & { userId: string };

/** Return the latest genuine location from the sessions eligible for this summary. */
export async function loadAdminAccountRecordedLocations(
  userIds: readonly string[],
  scope?: { query: DeviceHistoryQuery; now: Date; timeZone?: string },
): Promise<Map<string, AccountRecordedLocation>> {
  const ids = [...new Set(userIds)];
  const locations = new Map<string, AccountRecordedLocation>();
  if (!ids.length) return locations;
  const db = getOptionalPrisma();
  if (!db) return locations;
  const window = scope ? deviceHistoryWindow(scope.query, scope.now, scope.timeZone) : {};
  const platform = accountDevicePlatformPredicate(scope?.query.platform);
  const candidates = (
    reader: Pick<Prisma.TransactionClient, "$queryRaw">, owners: readonly string[], includeLocation: boolean, before?: StoredAccountLocation,
  ) => {
    const accessAt = includeLocation ? recordedAccessAt : Prisma.sql`s."lastSeenAt"`;
    const hasLocation = includeLocation
      ? Prisma.sql`(s."networkLocationObservedAt" IS NOT NULL OR s."locationLabel" IS NOT NULL)`
      : Prisma.sql`s."locationLabel" IS NOT NULL`;
    let cursor = Prisma.empty;
    if (before) {
      const earlierSession = Prisma.sql`(s."lastSeenAt", s."id") < (${before.lastSeenAt}, ${before.id})`;
      cursor = !includeLocation ? earlierSession : before.networkLocationObservedAt
        ? Prisma.sql`(s."networkLocationObservedAt" < ${before.networkLocationObservedAt}
            OR s."networkLocationObservedAt" IS NULL
            OR (s."networkLocationObservedAt" = ${before.networkLocationObservedAt} AND ${earlierSession}))`
        : Prisma.sql`(s."networkLocationObservedAt" IS NULL AND ${earlierSession})`;
      cursor = Prisma.sql`AND s."id" <> ${before.id} AND ${cursor}`;
    }
    return reader.$queryRaw<StoredAccountLocation[]>(Prisma.sql`
      SELECT DISTINCT ON (s."userId") s."userId", s."locationLabel"${includeLocation ? locationSqlFields : Prisma.empty},
        s."id", s."lastSeenAt"
      FROM "AccountSession" s WHERE s."userId" IN (${Prisma.join(owners)})
        AND ${hasLocation} AND ${accessDatePredicate(accessAt, window)} ${platform} ${cursor}
      ORDER BY s."userId", ${includeLocation ? Prisma.sql`s."networkLocationObservedAt" DESC NULLS LAST,` : Prisma.empty}
        s."lastSeenAt" DESC, s."id" DESC
    `);
  };
  const selectLocations = async (reader: Pick<Prisma.TransactionClient, "$queryRaw">, batch: readonly string[], includeLocation: boolean) => {
    const found = new Map<string, AccountRecordedLocation>();
    const owners = new Set(batch);
    const rows = await candidates(reader, batch, includeLocation);
    for (const row of rows) {
      if (!owners.has(row.userId)) continue;
      let candidate: StoredAccountLocation | undefined = row;
      while (candidate?.userId === row.userId) {
        const location = projectAccountSessionLocation(candidate);
        const ipReference = accountSessionIpReference(candidate.id, location);
        if (location.locationLabel || ipReference) {
          found.set(row.userId, { locationLabel: location.locationLabel, locationObservedAt: location.locationObservedAt,
            ...(ipReference ? { ipReference } : {}) });
          break;
        }
        if (!candidate.id || !Number.isFinite(+candidate.lastSeenAt) ||
            (candidate.networkLocationObservedAt && !Number.isFinite(+candidate.networkLocationObservedAt))) break;
        // Continue strictly below the failed record's captured sort key, using
        // the same account, platform and date scope on each read.
        const [next]: StoredAccountLocation[] = await candidates(reader, [row.userId], includeLocation, candidate);
        if (next?.id === candidate.id) break;
        candidate = next;
      }
    }
    return found;
  };
  for (let offset = 0; offset < ids.length; offset += 1000) {
    const batch = ids.slice(offset, offset + 1000);
    try {
      const found = await selectLocations(db, batch, true)
        .catch(error => readLegacyAccountLocations(db, error, tx => selectLocations(tx, batch, false)));
      for (const [id, location] of found) locations.set(id, location);
    } catch {
      // The optional history summary never suppresses the directory itself.
    }
  }
  return locations;
}


/** All retained records, paginated at the database. Not limited by the profile's Today preview. */
export async function loadAdminFullDeviceHistory(
  userId: string, query: DeviceHistoryQuery, timeZone = "UTC", now = new Date(),
): Promise<FullDeviceHistoryResult> {
  try {
    const db = getOptionalPrisma();
    if (!db) return { status: "unavailable" };
    const owner = await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true } });
    if (!owner) return { status: "not_found" };
    const window = deviceHistoryWindow(query, now, timeZone);
    const skip = (query.page - 1) * DEVICE_HISTORY_PAGE_SIZE;
    const pageSql = (includeLocation: boolean) => {
      const accessAt = includeLocation ? recordedAccessAt : Prisma.sql`s."lastSeenAt"`;
      return Prisma.sql`
        WITH matching AS MATERIALIZED (
          SELECT ${deviceSqlFields}${includeLocation ? locationSqlFields : Prisma.empty}, ${accessAt} AS "accessAt"
          FROM "AccountSession" s WHERE s."userId" = ${userId} AND ${accessDatePredicate(accessAt, window)}
          ${accountDevicePlatformPredicate(query.platform)}
        )
        SELECT page.*, totals."total"
        FROM (SELECT COUNT(*)::bigint AS "total" FROM matching) totals
        LEFT JOIN LATERAL (
          SELECT * FROM matching ORDER BY "accessAt" DESC, "id" DESC
          LIMIT ${DEVICE_HISTORY_PAGE_SIZE} OFFSET ${skip}
        ) page ON TRUE
        ORDER BY page."accessAt" DESC NULLS LAST, page."id" DESC
      `;
    };
    const stored = await db.$queryRaw<DeviceHistoryPageRow[]>(pageSql(true))
      .catch(error => readLegacyAccountLocations(db, error, tx => tx.$queryRaw<DeviceHistoryPageRow[]>(pageSql(false))));
    const total = Number(stored[0]?.total);
    if (!Number.isSafeInteger(total) || total < 0) return { status: "unavailable" };
    const sessions = stored.flatMap(row => {
      if (row.id === null) return [];
      const { accessAt, total: rowTotal, ...session } = row;
      return Number.isFinite(+accessAt) && rowTotal === stored[0].total ? [projectDeviceSession(session)] : [];
    });
    if (sessions.length !== Math.max(0, Math.min(DEVICE_HISTORY_PAGE_SIZE, total - skip))) return { status: "unavailable" };
    // An authenticated session can remain valid for hours without being online.
    // First check the same measured presence backend used by the Online Users cards.
    // If monitoring is unavailable, never reinterpret missing evidence as inactivity.
    let onlineSessionIds: string[] | null = null;
    let validSessionIds: string[] | null = null;
    if (sessions.length) {
      const now = new Date();
      try {
        const environment = getPublicEnvironment();
        const snapshot = await getOnlinePresenceSnapshot(environment, now);
        if (snapshot.status === "ok") {
          const cutoff = new Date(now.getTime() - onlinePresenceWindowSeconds * 1000);
          const ids = sessions.map(session => session.id);
          // Return IDs only. The account/session joins enforce the exact validity
          // checks of the aggregate live-presence reader, but at device granularity.
          // A missing heartbeat is Inactive only for an authenticated valid session.
          const verified = await db.$queryRaw<Array<{ id: string; online: boolean }>>(Prisma.sql`
            SELECT s."id",
              COALESCE(BOOL_OR(p."accountSessionId" IS NOT NULL), FALSE) AS "online"
            FROM "AccountSession" s
            JOIN "User" u ON u."id" = s."userId"
            LEFT JOIN "UserSecuritySettings" security ON security."userId" = u."id"
            LEFT JOIN "OnlinePresenceSession" p ON p."accountSessionId" = s."id"
              AND p."environment" = ${environment}
              AND p."lastSeenAt" > ${cutoff} AND p."lastSeenAt" <= ${now}
            WHERE s."userId" = ${userId}
              AND s."id" IN (${Prisma.join(ids)})
              AND s."revokedAt" IS NULL AND s."expiresAt" > ${now}
              AND s."sessionVersion" = u."sessionVersion"
              AND u."status" = 'ACTIVE' AND u."role" IN ('USER', 'SUPPORT', 'ADMIN')
              AND u."emailVerified" IS NOT NULL
              AND (NOT COALESCE(security."twoFactorEnabled", false) OR s."assuranceLevel" <> 'PRIMARY')
            GROUP BY s."id"
          `);
          if (!verified.every(row => typeof row.id === "string" && ids.includes(row.id)
              && typeof row.online === "boolean")) {
            throw new Error("Invalid account session presence observations");
          }
          validSessionIds = verified.map(row => row.id);
          onlineSessionIds = verified.filter(row => row.online).map(row => row.id);
        }
      } catch {
        // Preserve historical sessions while failing closed on online claims.
        onlineSessionIds = null;
        validSessionIds = null;
      }
    }
    return { status: "ok", owner, sessions, total, onlineSessionIds, validSessionIds,
      hasNext: query.page * DEVICE_HISTORY_PAGE_SIZE < total };
  } catch {
    return { status: "unavailable" };
  }
}
