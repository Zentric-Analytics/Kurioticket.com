import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { optionalAnalyticsPurpose } from "@/lib/activityTrackingContract";
import { adminLiveGuestReference } from "@/lib/adminLiveGuestReference";
import type { AdminNetworkIpReference } from "@/lib/adminNetworkIpReference";
import { publicVisitorIp } from "@/lib/geo/ipinfo";
import { networkLocationRecordedIp, readNetworkLocationObservation } from "@/lib/networkLocationObservation";
import { onlinePresenceWindowSeconds } from "@/lib/onlinePresence";
import { presenceSigningSecret } from "@/lib/onlinePresenceCredential";
import { pageViewInfo } from "@/lib/pageViewCatalog";
import { liveGuestNetworkEnabled, presenceLocationRetentionMs, readStoredPresenceNetworkLocation } from "@/lib/presenceNetworkLocation";
import { recordedPackageStageIp, recordedPackageStageLocation, recordedSearchLocation, recordedSearchNetwork } from "@/lib/searchNetworkObservation";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import { lockConsentedVisitor } from "@/services/visitorActivityIdentity";

type RevealRecord = { ipAddress: string; targetType: string; observedAt?: string | null; expiresAt?: number };
type NetworkIpScope = { environment: PublicEnvironment; reference: AdminNetworkIpReference; now: Date };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function exactObservedIp(value: unknown, expectedAt: string | null | undefined, now: Date) {
  const observation = readNetworkLocationObservation(value);
  return observation && (!expectedAt || observation.observedAt === expectedAt) && Date.parse(observation.observedAt) <= +now
    ? networkLocationRecordedIp(value) : null;
}

async function canRevealTravelIp(tx: Prisma.TransactionClient, owner: { userId: string | null; visitorId: string | null }) {
  if (owner.userId) return true;
  // A guest observation remains within its original, currently consented owner.
  return Boolean(owner.visitorId && await lockConsentedVisitor(tx, owner.visitorId, null, { requireExclusiveLink: true }));
}

async function findSearchIp(tx: Prisma.TransactionClient, { environment, reference, now }: NetworkIpScope) {
  const search = await tx.searchHistory.findFirst({
    where: { id: reference.id, query: { path: ["environment"], equals: environment } },
    select: { query: true, type: true, countAsSearch: true, userId: true, visitorId: true },
  });
  if (!search) return null;
  if (reference.kind === "package-stage") {
    const location = search.type === "PACKAGE" && recordedPackageStageLocation(search.query, reference.stage);
    if (!location || location.observedAt !== reference.observedAt || Date.parse(location.observedAt) > +now) return null;
    const ipAddress = publicVisitorIp(recordedPackageStageIp(search.query, reference.stage));
    return ipAddress && await canRevealTravelIp(tx, search)
      ? { ipAddress, targetType: "SearchHistory", observedAt: location.observedAt } : null;
  }

  const storedLocation = record(record(search.query).networkLocation);
  const expanded = storedLocation.version === 2;
  // Only historical search records may lack an observation time in the request.
  if (expanded && !reference.observedAt) return null;
  const location = recordedSearchLocation(search.query);
  if (reference.observedAt && location?.observedAt !== reference.observedAt) return null;
  if (location && Date.parse(location.observedAt) > +now) return null;
  const ipAddress = expanded ? networkLocationRecordedIp(storedLocation)
    : search.countAsSearch ? publicVisitorIp(recordedSearchNetwork(search.query).ipAddress) : null;
  if (expanded && ipAddress && !await canRevealTravelIp(tx, search)) return null;
  return ipAddress ? { ipAddress, targetType: "SearchHistory", observedAt: location?.observedAt } : null;
}

async function findGuestPageIp(tx: Prisma.TransactionClient, { environment, reference, now }: NetworkIpScope) {
  if (environment !== "staging") return null;
  const event = await tx.analyticsEvent.findFirst({
    where: { id: reference.id, type: "PAGE_VIEW", name: "page_viewed", userId: null,
      metadata: { path: ["environment"], equals: environment } },
    select: { metadata: true, visitorId: true, createdAt: true },
  });
  if (!event?.visitorId || +event.createdAt > +now) return null;
  const metadata = record(event.metadata);
  const page = pageViewInfo(metadata.pageKey);
  const validPage = metadata.transport === "native" ? page?.nativePath : metadata.transport === "web" && page?.webPath;
  if (!validPage || metadata.interface !== "customer" || metadata.originalIdentity !== "guest" ||
      metadata.recordPurpose !== optionalAnalyticsPurpose || record(metadata.guestAccess).version !== 1) return null;
  // Use the current optional-analytics owner while the disclosure is audited.
  if (!await lockConsentedVisitor(tx, event.visitorId, null, { requireExclusiveLink: true })) return null;
  const ipAddress = exactObservedIp(record(metadata.guestAccess).networkLocation, reference.observedAt, now);
  return ipAddress ? { ipAddress, targetType: "AnalyticsEvent", observedAt: reference.observedAt } : null;
}

async function findLiveIp(tx: Prisma.TransactionClient, { environment, reference, now }: NetworkIpScope): Promise<RevealRecord | null> {
  const guest = reference.kind === "live-guest";
  const secret = guest ? presenceSigningSecret() : undefined;
  if (guest && (!secret || !liveGuestNetworkEnabled(environment))) return null;
  const observedAt = new Date(reference.observedAt!);
  const cutoff = new Date(+now - onlinePresenceWindowSeconds * 1000);
  if (+observedAt <= +now - presenceLocationRetentionMs) return null;

  const candidates = await tx.onlinePresenceSession.findMany({
    where: { environment, accountSessionId: guest ? null : reference.id, networkLocationObservedAt: observedAt,
      lastSeenAt: { gt: cutoff, lte: now }, platform: { in: ["desktop_web", "mobile_web", "ios", "android"] } },
    select: { sourceId: true }, take: guest ? 65 : 2,
  });
  if (guest && candidates.length > 64) return null;
  const matching = guest ? candidates.filter(({ sourceId }) => adminLiveGuestReference(environment, sourceId, secret) === reference.id)
    : candidates;
  if (matching.length !== 1) return null;
  const [presence] = await tx.$queryRaw<Array<{
    networkLocation: unknown; networkLocationEpochStartedAt: Date; lastSeenAt: Date; accountExpiresAt: Date | null;
  }>>`
    SELECT p."networkLocation", p."networkLocationEpochStartedAt", p."lastSeenAt", s."expiresAt" AS "accountExpiresAt"
    FROM "OnlinePresenceSession" p
    LEFT JOIN "AccountSession" s ON s."id" = p."accountSessionId"
    LEFT JOIN "User" u ON u."id" = s."userId"
    LEFT JOIN "UserSecuritySettings" security ON security."userId" = u."id"
    WHERE p."environment" = ${environment} AND p."sourceId" = ${matching[0].sourceId}
      AND p."accountSessionId" IS NOT DISTINCT FROM CAST(${guest ? null : reference.id} AS text)
      AND p."networkLocationObservedAt" = ${observedAt}
      AND p."platform" IN ('desktop_web', 'mobile_web', 'ios', 'android')
      AND p."lastSeenAt" > ${cutoff} AND p."lastSeenAt" <= ${now}
      AND p."networkLocationHeartbeatAt" = p."lastSeenAt" AND p."networkLocationEpochStartedAt" <= ${observedAt}
      AND (${guest} OR (
        s."createdAt" <= ${observedAt}
          AND s."revokedAt" IS NULL AND s."expiresAt" > ${now} AND s."sessionVersion" = u."sessionVersion"
          AND u."status" = 'ACTIVE' AND u."role" IN ('USER', 'SUPPORT', 'ADMIN') AND u."emailVerified" IS NOT NULL
          AND (NOT COALESCE(security."twoFactorEnabled", FALSE) OR s."assuranceLevel" <> 'PRIMARY')
      ))
    FOR SHARE OF p
  `;
  if (!presence) return null;
  const location = readStoredPresenceNetworkLocation(presence.networkLocation, guest ? "guest" : "registered",
    presence.lastSeenAt, presence.networkLocationEpochStartedAt);
  if (location?.version !== 2 || location.observedAt !== reference.observedAt) return null;
  return { ipAddress: location.publicIp, targetType: "OnlinePresenceSession", observedAt: location.observedAt,
    expiresAt: Math.min(+presence.lastSeenAt + onlinePresenceWindowSeconds * 1000, +observedAt + presenceLocationRetentionMs,
      presence.accountExpiresAt ? +presence.accountExpiresAt : Number.POSITIVE_INFINITY) };
}

export async function findAdminNetworkIp(tx: Prisma.TransactionClient, scope: NetworkIpScope): Promise<RevealRecord | null> {
  const { environment, reference, now } = scope;
  switch (reference.kind) {
    case "search":
    case "package-stage":
      return findSearchIp(tx, scope);
    case "guest-page":
      return findGuestPageIp(tx, scope);
    case "live-account":
    case "live-guest":
      return findLiveIp(tx, scope);
    case "handoff": {
      const handoff = await tx.redirectLog.findFirst({
        where: { id: reference.id, metadata: { path: ["environment"], equals: environment } },
        select: { metadata: true, userId: true, visitorId: true },
      });
      if (!handoff) return null;
      const ipAddress = exactObservedIp(record(handoff.metadata).networkLocation, reference.observedAt, now);
      return ipAddress && await canRevealTravelIp(tx, handoff)
        ? { ipAddress, targetType: "RedirectLog", observedAt: reference.observedAt } : null;
    }
    case "account-session": {
      const session = await tx.accountSession.findFirst({
        where: { id: reference.id, networkLocationObservedAt: new Date(reference.observedAt!) },
        select: { networkLocation: true, networkLocationObservedAt: true, createdAt: true },
      });
      if (!session?.networkLocationObservedAt || +session.createdAt > +session.networkLocationObservedAt) return null;
      const ipAddress = exactObservedIp(session.networkLocation, reference.observedAt, now);
      return ipAddress ? { ipAddress, targetType: "AccountSession", observedAt: reference.observedAt } : null;
    }
  }
}
