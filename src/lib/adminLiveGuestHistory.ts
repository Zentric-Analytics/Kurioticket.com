import { Prisma } from "@/generated/prisma/client";
import { adminLiveGuestReference } from "./adminLiveGuestReference";
import type { OnlineIdentityRow } from "./adminOnlineUsersSnapshot";
import { safeGuestPresenceActivityIdentity, type GuestPresenceActivityIdentity } from "./guestPresenceActivityIdentity";
import { onlinePresenceWindowSeconds } from "./onlinePresence";
import type { PublicEnvironment } from "./stagingSafety";

export type LiveGuestHistoryCandidate = {
  sourceId: string;
  platform: string | null;
  lastSeenAt: Date;
  guestActivityKind: string | null;
  guestActivityId: string | null;
  guestActivityObservedAt: Date | null;
  guestActivityExpiresAt: Date | null;
};

export const liveGuestHistoryCandidateLimit = 20000;

export type LiveGuestHistoryConfirmation = {
  lastSeenAt: Date;
  guestActivityExpiresAt: Date;
};

type HistoryDependencies = {
  confirmTarget: (candidate: LiveGuestHistoryCandidate, identity: GuestPresenceActivityIdentity, at: Date) => Promise<LiveGuestHistoryConfirmation | null>;
  clock: () => Date;
};

/** Re-evaluate the live lease after the eligibility read. A slow database
 * must not extend the presence window or a credential's signed expiry. */
export async function resolveVerifiedLiveGuestHistory(
  row: OnlineIdentityRow, candidates: LiveGuestHistoryCandidate[], environment: PublicEnvironment, now: Date,
  secret: string | undefined, dependencies: HistoryDependencies,
): Promise<{ kind: "visitor" | "operational"; id: string } | null> {
  if (environment !== "staging" || row.kind !== "guest" || !row.liveReference || !secret) return null;
  const currentTime = () => new Date(Math.max(+now, +dependencies.clock()));
  const readAt = currentTime();
  const match = matchLiveGuestHistory(row, candidates, environment, readAt, secret);
  if (!match) return null;
  const confirmed = await dependencies.confirmTarget(match.candidate, match.identity, readAt);
  if (!confirmed) return null;
  const observedAt = currentTime();
  const heartbeatAt = +confirmed.lastSeenAt;
  if (!Number.isFinite(heartbeatAt) || heartbeatAt < +match.candidate.lastSeenAt || heartbeatAt > +observedAt
      || heartbeatAt <= +observedAt - onlinePresenceWindowSeconds * 1000
      || !safeGuestPresenceActivityIdentity({ ...match.identity, expiresAt: confirmed.guestActivityExpiresAt }, environment, observedAt)) return null;
  return { kind: match.identity.kind, id: match.identity.id };
}

/** Match the opaque navigation reference, never a country/device or roster ID.
 * Optional ownership data stays entirely server-side. */
export function matchLiveGuestHistory(
  row: OnlineIdentityRow, candidates: LiveGuestHistoryCandidate[],
  environment: PublicEnvironment, now: Date, secret: string | undefined,
): { candidate: LiveGuestHistoryCandidate; identity: GuestPresenceActivityIdentity } | null {
  if (environment !== "staging" || row.kind !== "guest" || !row.liveReference
      || candidates.length > liveGuestHistoryCandidateLimit || !Number.isFinite(+now)) return null;
  const lastSeen = Date.parse(row.lastSeenAt);
  const cutoff = +now - onlinePresenceWindowSeconds * 1000;
  if (!Number.isFinite(lastSeen) || lastSeen <= cutoff || lastSeen > +now) return null;
  const matches = candidates.filter(candidate => adminLiveGuestReference(environment, candidate.sourceId, secret) === row.liveReference);
  if (matches.length !== 1) return null;
  const candidate = matches[0];
  const platform = candidate.platform;
  if ((platform !== "desktop_web" && platform !== "mobile_web" && platform !== "ios" && platform !== "android")
      || !(candidate.lastSeenAt instanceof Date) || +candidate.lastSeenAt !== lastSeen
      || !candidate.guestActivityObservedAt || +candidate.guestActivityObservedAt !== lastSeen
      || !row.platforms.includes(platform)) return null;
  const identity = safeGuestPresenceActivityIdentity({
    kind: candidate.guestActivityKind,
    id: candidate.guestActivityId,
    expiresAt: candidate.guestActivityExpiresAt,
  } as GuestPresenceActivityIdentity, environment, now);
  return identity ? { candidate, identity } : null;
}

/** Recheck current presence and current owner eligibility in one statement.
 * Heartbeats can renew the proof for the same owner while Admin reads it.
 * Operational guests need an actual matching web/native recorded observation;
 * they cannot be reinterpreted as visitors, accounts, bots, or another source. */
export function liveGuestHistoryTargetSql(
  candidate: LiveGuestHistoryCandidate, identity: GuestPresenceActivityIdentity,
  environment: PublicEnvironment, now: Date,
) {
  const cutoff = new Date(+now - onlinePresenceWindowSeconds * 1000);
  const applicationSource = candidate.platform === "ios" ? "IOS" : candidate.platform === "android" ? "ANDROID" : "WEB";
  const owner = identity.kind === "visitor" ? Prisma.sql`
    EXISTS (SELECT 1 FROM "Visitor" v WHERE v."id" = ${identity.id}
      AND v."consentStatus" = 'GRANTED' AND v."trackingDisabledAt" IS NULL AND v."currentUserId" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" link WHERE link."visitorId" = v."id"))
  ` : Prisma.sql`
    NOT EXISTS (SELECT 1 FROM "Visitor" v WHERE v."id" = ${identity.id})
    AND (
      EXISTS (SELECT 1 FROM "SearchHistory" s
        WHERE s."userId" IS NULL AND s."visitorId" IS NULL AND s."createdAt" <= ${now}
          AND s."query"->>'operationalSessionId' = ${identity.id}
          AND s."query"->>'environment' = ${environment}
          AND s."query"->>'applicationSource' = ${applicationSource})
      OR EXISTS (SELECT 1 FROM "RedirectLog" r
        WHERE r."userId" IS NULL AND r."visitorId" IS NULL AND r."createdAt" <= ${now}
          AND r."metadata"->>'operationalSessionId' = ${identity.id}
          AND r."metadata"->>'environment' = ${environment}
          AND r."metadata"->>'applicationSource' = ${applicationSource})
    )
  `;
  return Prisma.sql`
    SELECT p."lastSeenAt", p."guestActivityExpiresAt"
    FROM "OnlinePresenceSession" p
    WHERE p."environment" = ${environment} AND p."sourceId" = ${candidate.sourceId}
      AND p."accountSessionId" IS NULL AND p."platform" = ${candidate.platform}
      AND p."platform" IN ('desktop_web', 'mobile_web', 'ios', 'android')
      AND p."lastSeenAt" >= ${candidate.lastSeenAt}
      AND p."lastSeenAt" > ${cutoff}
      AND p."guestActivityObservedAt" = p."lastSeenAt"
      AND p."guestActivityKind" = ${identity.kind} AND p."guestActivityId" = ${identity.id}
      AND p."guestActivityExpiresAt" > ${now}
      AND (${owner})
  `;
}
