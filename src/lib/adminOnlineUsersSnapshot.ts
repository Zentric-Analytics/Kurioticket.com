import { onlinePresenceWindowSeconds, type OnlinePresencePlatformCounts } from "@/lib/onlinePresence";
import { liveGuestCountryName, safeLiveGuestAccess, safeLiveGuestReference, type LiveGuestAccess } from "./guestFirstAccessObservation";
import { formatNetworkLocation } from "./networkLocationPresentation";
import { accountSessionIpReference, projectAccountSessionLocation } from "./accountSessionNetworkLocation";
import { readStoredPresenceNetworkLocation, presenceLocationRetentionMs } from "./presenceNetworkLocation";
import type { AdminNetworkIpReference } from "./adminNetworkIpReference";

export type OnlineIdentityRow = {
  id: string;
  kind: "registered" | "guest";
  name: string;
  email: string | null;
  role: "USER" | "SUPPORT" | "ADMIN" | null;
  /** Latest verified approximate access location, for an account or live guest. */
  locationLabel: string | null;
  locationObservedAt?: string | null;
  ipReference?: AdminNetworkIpReference;
  platforms: Array<"desktop_web" | "mobile_web" | "ios" | "android" | "unclassified">;
  lastSeenAt: string;
  liveReference?: string;
  liveAccess?: LiveGuestAccess;
};
export type AdminOnlineUsersSnapshot =
  | { status: "ok"; observedAt: string; windowSeconds: number; total: number;
      registeredAccounts: number; guestSessions: number; platforms: OnlinePresencePlatformCounts;
      rows: OnlineIdentityRow[] }
  | { status: "unavailable" | "not_configured"; observedAt: string; windowSeconds: number };

type Platform = OnlineIdentityRow["platforms"][number];
export type RawPresenceRow = {
  sourceId: string; platform: string | null; accountSessionId: string | null;
  userId: string | null; name: string | null; email: string | null; role: string | null;
  locationLabel: string | null; lastSeenAt: Date;
  networkLocation?: unknown;
  networkLocationObservedAt?: Date | null;
  networkLocationEpochStartedAt?: Date | null;
  lastKnownNetworkLocation?: unknown;
  lastKnownNetworkLocationObservedAt?: Date | null;
  /** Country and its original observation time in the verified guest source. */
  liveCountryCode?: string | null;
  liveCountryObservedAt?: Date | null;
  liveReference?: string;
  liveAccess?: LiveGuestAccess;
};
const platformKeys = ["desktop_web", "mobile_web", "ios", "android"] as const;
function normalizePlatform(value: string | null): Platform {
  return platformKeys.find(platform => platform === value) ?? "unclassified";
}
const roles = new Set(["USER", "SUPPORT", "ADMIN"]);

type LocationFields = Pick<OnlineIdentityRow, "locationLabel" | "locationObservedAt" | "ipReference">;

function accountLocation(row: RawPresenceRow): LocationFields {
  const observed = readStoredPresenceNetworkLocation(row.networkLocation, "registered", row.lastSeenAt,
    row.networkLocationEpochStartedAt ?? undefined, row.networkLocationObservedAt);
  const lastKnown = projectAccountSessionLocation({
    locationLabel: row.locationLabel,
    networkLocation: row.lastKnownNetworkLocation,
    networkLocationObservedAt: row.lastKnownNetworkLocationObservedAt,
  });
  const historicalAt = lastKnown.locationObservedAt;
  const sameSessionHistory = (lastKnown.locationLabel || lastKnown.ipAddressAvailable) && (!historicalAt || +historicalAt <= +row.lastSeenAt);
  if (observed && (!historicalAt || !sameSessionHistory || Date.parse(observed.observedAt) >= +historicalAt)) {
    return { locationLabel: formatNetworkLocation(observed), locationObservedAt: observed.observedAt,
      ...(observed.version === 2 && row.accountSessionId ? { ipReference: {
        kind: "live-account", id: row.accountSessionId, observedAt: observed.observedAt,
      } } : {}) };
  }
  const ipReference = sameSessionHistory && row.accountSessionId ? accountSessionIpReference(row.accountSessionId, lastKnown) : undefined;
  return { locationLabel: sameSessionHistory ? lastKnown.locationLabel : null,
    locationObservedAt: sameSessionHistory ? historicalAt?.toISOString() ?? null : null, ...(ipReference ? { ipReference } : {}) };
}

export function buildAdminOnlineUsersSnapshot(
  observations: RawPresenceRow[], now: Date,
): Extract<AdminOnlineUsersSnapshot, { status: "ok" }> {
  const cutoff = now.getTime() - onlinePresenceWindowSeconds * 1000;
  const oldestLocation = +now - presenceLocationRetentionMs;
  const accounts = new Map<string, {
    row: OnlineIdentityRow;
    platforms: Set<Platform>;
  }>();
  const guests = new Map<string, { platforms: Set<Platform>; lastSeenAt: Date; liveReference: string | null; liveAccess: LiveGuestAccess | null; location: LocationFields }>();
  for (const observation of observations) {
    const at = observation.lastSeenAt.getTime();
    if (!Number.isFinite(at) || at <= cutoff || at > now.getTime()) continue;
    const platform = normalizePlatform(observation.platform);
    if (observation.accountSessionId === null) {
      // The signed anonymous source is a temporary presence credential,
      // NOT a linked visitor ID; never reveal it or invent a customer identity.
      const reference = safeLiveGuestReference(observation.liveReference);
      const access = safeLiveGuestAccess(observation.liveAccess, observation.lastSeenAt);
      const countryAt = observation.liveCountryObservedAt;
      const countryTime = countryAt instanceof Date ? +countryAt : NaN;
      const epochTime = observation.networkLocationEpochStartedAt ?? observation.lastSeenAt;
      const countryLabel = reference && countryTime <= at && countryTime >= +epochTime && countryTime > oldestLocation
        ? liveGuestCountryName(observation.liveCountryCode) : null;
      const stored = reference ? readStoredPresenceNetworkLocation(observation.networkLocation, "guest", observation.lastSeenAt,
        epochTime, observation.networkLocationObservedAt) : null;
      const location: LocationFields = stored && Date.parse(stored.observedAt) > oldestLocation && (!countryLabel || Date.parse(stored.observedAt) >= countryTime)
        ? { locationLabel: formatNetworkLocation(stored), locationObservedAt: stored.observedAt,
          ...(stored.version === 2 && reference ? { ipReference: { kind: "live-guest", id: reference, observedAt: stored.observedAt } } : {}) }
        : { locationLabel: countryLabel, locationObservedAt: countryLabel ? countryAt?.toISOString() ?? null : null };
      const verifiedAccess = reference && access?.reference === reference
        ? safeLiveGuestAccess({...access, countryCode:countryLabel ? observation.liveCountryCode ?? null : null}, observation.lastSeenAt) : null;
      const prior = guests.get(observation.sourceId);
      if (prior) {
        prior.platforms.add(platform);
        if (at > prior.lastSeenAt.getTime()) {
          prior.lastSeenAt = observation.lastSeenAt;
          prior.liveReference = reference;
          prior.liveAccess = verifiedAccess;
          prior.location = location;
        }
      } else guests.set(observation.sourceId, { platforms: new Set([platform]), lastSeenAt: observation.lastSeenAt,
        liveReference: reference, liveAccess: verifiedAccess, location });
      continue;
    }
    // Missing or invalid session joins must not count as guests or users.
    if (!observation.userId || !roles.has(observation.role ?? "")) continue;
    const existing = accounts.get(observation.userId);
    if (existing) {
      existing.platforms.add(platform);
      if (at > Date.parse(existing.row.lastSeenAt)) {
        existing.row = { ...existing.row, lastSeenAt: observation.lastSeenAt.toISOString(), ipReference: undefined, ...accountLocation(observation) };
      }
    } else {
      accounts.set(observation.userId, {
        row: {
          id: observation.userId, kind: "registered",
          name: observation.name?.trim() || "Unnamed user",
          email: observation.email, role: observation.role as "USER" | "SUPPORT" | "ADMIN",
          ...accountLocation(observation),
          platforms: [], lastSeenAt: observation.lastSeenAt.toISOString(),
        },
        platforms: new Set([platform]),
      });
    }
  }
  const registered = [...accounts.values()].map(({ row, platforms }) => ({
    ...row, platforms: [...platforms].sort(),
  }));
  const anonymous = [...guests.values()].sort((a, b) =>
    b.lastSeenAt.getTime() - a.lastSeenAt.getTime()).map((guest, index): OnlineIdentityRow => ({
    // This is only a per-snapshot display key; never a stable anonymous identifier.
    id: "guest-" + (index + 1),
    kind: "guest", name: "Guest session", email: null, role: null,
    ...guest.location,
    ...(guest.liveReference ? { liveReference: guest.liveReference } : {}),
    ...(guest.liveAccess ? { liveAccess: guest.liveAccess } : {}),
    platforms: [...guest.platforms].sort(), lastSeenAt: guest.lastSeenAt.toISOString(),
  }));
  const rows = [...registered, ...anonymous].sort((a, b) =>
    Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt) || a.id.localeCompare(b.id));
  const counts = { desktop_web: 0, mobile_web: 0, ios: 0, android: 0, website: 0, unclassified: 0 };
  for (const row of rows) {
    for (const platform of row.platforms) counts[platform]++;
    if (row.platforms.some(platform => platform === "desktop_web" || platform === "mobile_web")) counts.website++;
  }
  return {
    status: "ok", observedAt: now.toISOString(), windowSeconds: onlinePresenceWindowSeconds,
    total: rows.length, registeredAccounts: registered.length, guestSessions: anonymous.length,
    platforms: counts, rows,
  };
}

/** Resolve one fresh live roster entry, never a historical identity or authorization.
 * Recheck elapsed time after the asynchronous roster read. */
export function resolveLiveGuestActivity(snapshot: AdminOnlineUsersSnapshot | null, reference: unknown, now: Date): OnlineIdentityRow | null {
  if (!safeLiveGuestReference(reference) || snapshot?.status !== "ok" ||
      snapshot.windowSeconds !== onlinePresenceWindowSeconds || !Number.isFinite(+now)) return null;
  const observed = Date.parse(snapshot.observedAt);
  const cutoff = +now - onlinePresenceWindowSeconds * 1000;
  if (!Number.isFinite(observed) || observed <= cutoff || observed > +now) return null;
  const matches = snapshot.rows.filter(row => row.liveReference === reference);
  if (matches.length !== 1 || matches[0].kind !== "guest") return null;
  const row = matches[0];
  const seen = Date.parse(row.lastSeenAt);
  return Number.isFinite(seen) && seen > cutoff && seen <= observed ? row : null;
}
