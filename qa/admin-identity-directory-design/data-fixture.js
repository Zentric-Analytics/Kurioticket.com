// Visual QA ONLY. No live identities, sessions or customer data.
const day = 86_400_000;
const pivot = Date.parse("2026-10-22T15:00:00.000Z");
const users = [
  { id: "qa-admin-001", name: "Alana Example", email: "alana@example.invalid", role: "ADMIN", status: "ACTIVE", createdAt: new Date(pivot - 2 * day), lastSeenAt: new Date(pivot + 2 * 3_600_000) },
  { id: "qa-support-001", name: "Zara Example", email: "zara@example.invalid", role: "SUPPORT", status: "ACTIVE", createdAt: new Date(pivot - 15 * day), lastSeenAt: new Date(pivot + 3_600_000) },
];
const guests = Array.from({ length: 28 }, (_, index) => ({
  id: "qa-guest-" + String(index + 1).padStart(3, "0"),
  firstSeenAt: new Date(pivot - index * 3_600_000),
  lastSeenAt: new Date(pivot - index * 3_600_000 + 900_000),
}));

function matchSearch(where, record) {
  // The live Users query groups creation/session/search activity eligibility
  // and name/email/ID search in separate AND conditions. This synthetic
  // fixture does not emulate temporal database activity, but it must honor
  // the actual search predicate so browser QA still checks Apply correctly.
  const searchGroup = [where, ...(Array.isArray(where?.AND) ? where.AND : [])]
    .find(group => Array.isArray(group?.OR) && group.OR.some(condition =>
      condition.email?.contains || condition.name?.contains || condition.id?.contains));
  const search = searchGroup?.OR ?? [];
  const term = search.find(condition => condition.email?.contains)?.email?.contains
    ?? search.find(condition => condition.name?.contains)?.name?.contains
    ?? search.find(condition => condition.id?.contains)?.id?.contains
    ?? where?.id?.contains;
  return !term || [record.name, record.email, record.id].some(value =>
    (value || "").toLowerCase().includes(String(term).toLowerCase()));
}
function createDb() {
  let filteredUsers = users;
  let filteredGuests = guests;
  const db = {
    // A route request owns one synthetic snapshot, including the production
    // route's interactive transaction. Concurrent fixture requests cannot leak
    // their filtered cohorts into another request's ordered page.
    async $transaction(callback) {
      return callback(db);
    },
    user: {
      async count({ where }) {
        filteredUsers = users.filter(user => (!where.role || user.role === where.role)
          && (!where.status || user.status === where.status)
          && matchSearch(where, user));
        return filteredUsers.length;
      },
      async findMany({ where }) {
        return users.filter(user => where.id.in.includes(user.id) && matchSearch(where, user));
      },
    },
    // Synthetic observations cover newer account sessions and a distinct
    // account search. No guest identity is merged into these records.
    accountSession: {
      async groupBy({ where }) {
        return where.userId.in.includes("qa-admin-001")
          ? [{ userId: "qa-admin-001", _max: { lastSeenAt: new Date(pivot + 1000) } }]
          : [];
      },
    },
    searchHistory: {
      async groupBy({ where }) {
        return where.userId.in.includes("qa-support-001")
          ? [{ userId: "qa-support-001", _max: { createdAt: new Date(pivot + 2000) } }]
          : [];
      },
    },
    redirectLog: { async groupBy() { return []; } },
    analyticsEvent: { async groupBy() { return []; } },
    visitor: {
      async count({ where }) {
        filteredGuests = guests.filter(guest => matchSearch(where, guest));
        return filteredGuests.length;
      },
      async findMany({ where }) {
        return guests.filter(guest => where.id.in.includes(guest.id) && matchSearch(where, guest));
      },
    },
    async $queryRaw(sql) {
      const statement = sql.strings.join("?");
      if (statement.includes('SELECT COUNT(*) AS "count" FROM "User" u')) {
        const parameter = fragment => sql.values[sql.strings.findIndex(part => part.endsWith(fragment))];
        const role = parameter('u."role"::text = ');
        const status = parameter('u."status"::text = ');
        const query = parameter("strpos(lower(COALESCE(u.\"name\", '')), lower(");
        filteredUsers = users.filter(user => (!role || user.role === role) && (!status || user.status === status)
          && matchSearch(query ? { OR: [{ name: { contains: query } }] } : undefined, user));
        return [{ count: BigInt(filteredUsers.length) }];
      }
      // This fixture has no location-bearing guest observations. Do not return
      // directory identities for the separate, bounded location enrichment read.
      if (statement.includes('SELECT DISTINCT ON ("guestId", "guestSource")')) return [];
      if (statement.includes('SELECT DISTINCT ON (s."userId")')) {
        if (!sql.values.includes("qa-admin-001")) return [];
        const networkLocationObservedAt = new Date("2026-10-22T12:30:00.000Z");
        return [{
          userId: "qa-admin-001", id: "qa-admin-session-001", lastSeenAt: networkLocationObservedAt,
          locationLabel: "Lagos, Nigeria", networkLocationObservedAt,
          networkLocation: {
            version: 1, countryCode: "NG", city: "Lagos", subdivisionCode: "NG-LA", subdivisionName: "Lagos State",
            observedAt: networkLocationObservedAt.toISOString(), resolvedAt: null, source: "edge", precision: "city",
            accuracy: "approximate-ip",
          },
        }];
      }
      // The new population read is one statement snapshot over durable records.
      // Keep fixture counts independent of prior directory-filtered queries.
      if (statement.includes('SELECT accounts."registered"')) {
        const dates = sql.values.filter(value => value instanceof Date);
        const from = dates[0] ?? null;
        const to = dates.length > 1 ? dates[1] : null;
        const inWindow = recordDate => !from || (recordDate >= from && (!to || recordDate < to));
        return [{
          registered: BigInt(users.length),
          newRegistrations: BigInt(users.filter(user => inWindow(user.createdAt)).length),
          guests: BigInt(guests.length),
          newGuests: BigInt(guests.filter(guest => inWindow(guest.firstSeenAt)).length),
        }];
      }
      // The isolated fixture has no essential-only operational sessions.
      // The production directory returns counts and timestamps in one read.
      if (statement.includes('COUNT(*)::bigint AS "count"')) return [{ count: 0n }];
      if (statement.includes('AS "firstSeenAt", MAX(a."createdAt") AS "lastSeenAt"')) return [];
      const all = [
        ...(statement.includes('FROM "User"') ? filteredUsers.map(record => ({ kind: "user", record })) : []),
        ...(statement.includes('FROM "Visitor"') ? filteredGuests.map(record => ({ kind: "guest", record })) : []),
      ];
      const name = row => row.kind === "guest" ? "Guest visitor" : row.record.name || "Unnamed user";
      const created = row => +(row.kind === "guest" ? row.record.firstSeenAt : row.record.createdAt);
      all.sort((a, b) => {
        if (statement.includes('ORDER BY lower("displayName") ASC')) {
          return name(a).localeCompare(name(b)) || created(b) - created(a) || a.record.id.localeCompare(b.record.id);
        }
        if (statement.includes('ORDER BY lower("displayName") DESC')) {
          return name(b).localeCompare(name(a)) || created(b) - created(a) || a.record.id.localeCompare(b.record.id);
        }
        if (statement.includes('ORDER BY "joinedAt" ASC')) return created(a) - created(b) || a.record.id.localeCompare(b.record.id);
        if (statement.includes('ORDER BY "lastSeenAt" DESC NULLS LAST')) {
          const latest = item => item.record.lastSeenAt ? +item.record.lastSeenAt : Number.NEGATIVE_INFINITY;
          return latest(b) - latest(a) || created(b) - created(a) ||
            a.kind.localeCompare(b.kind) || b.record.id.localeCompare(a.record.id);
        }
        return created(b) - created(a) || a.record.id.localeCompare(b.record.id);
      });
      const hasPage = statement.includes("LIMIT");
      const limit = hasPage ? sql.values.at(-2) : all.length;
      const offset = hasPage ? sql.values.at(-1) : 0;
      const page = all.slice(offset, offset + limit);
      // Production joins the independent totals after slicing. An empty or
      // out-of-range page still returns the counts needed to clamp its URL.
      if (!page.length && statement.includes("operational_summary AS")) {
        return [{ id: null, kind: null, firstSeenAt: null, lastSeenAt: null,
          operationalGuestCount: 0n, operationalAllTimeCount: 0n, operationalNewCount: 0n }];
      }
      return page.map(item => ({
        id: item.record.id, kind: item.kind,
        firstSeenAt: item.kind === "guest" ? item.record.firstSeenAt : null,
        lastSeenAt: item.record.lastSeenAt ?? null, guestSource: item.kind === "guest" ? "visitor" : null,
        guestStatus: item.kind === "guest" ? "ACTIVE" : null, operationalGuestCount: 0n,
        operationalAllTimeCount: 0n, operationalNewCount: 0n,
      }));
    },
  };
  return db;
}
export async function withOptionalDb(callback) {
  return callback(createDb());
}
export function getOptionalPrisma() {
  return createDb();
}
