import { Prisma } from "@/generated/prisma/client";
import { onlinePresenceWindowSeconds } from "./onlinePresence";

// The epoch start fences delayed writes from earlier owners or expired live
// sessions. The heartbeat marker detects older app versions and canonical-only
// recovery writes that did not atomically maintain that epoch.
export function presenceLocationContinuitySql(now: Date, enabled: boolean, guestActivity = false) {
  const cutoff = new Date(+now - onlinePresenceWindowSeconds * 1000);
  const sameGuestActivity = guestActivity ? Prisma.sql`AND current."guestActivityId" IS NOT DISTINCT FROM EXCLUDED."guestActivityId"
    AND current."guestActivityKind" IS NOT DISTINCT FROM EXCLUDED."guestActivityKind"` : Prisma.empty;
  const continued = Prisma.sql`${enabled}
    ${enabled ? Prisma.sql`AND current."networkLocationHeartbeatAt" = current."lastSeenAt"
      AND current."networkLocationEpochStartedAt" IS NOT NULL
      AND current."lastSeenAt" > ${cutoff}
      AND current."accountSessionId" IS NOT DISTINCT FROM EXCLUDED."accountSessionId"
      AND current."platform" = EXCLUDED."platform"
      ${sameGuestActivity}` : Prisma.empty}`;
  return {
    continued,
    columns: enabled ? Prisma.sql`, "networkLocationEpochStartedAt", "networkLocationHeartbeatAt"` : Prisma.empty,
    values: enabled ? Prisma.sql`, ${now}, ${now}` : Prisma.empty,
    update: enabled ? Prisma.sql`,
      "networkLocationEpochStartedAt" = CASE WHEN ${continued}
        THEN current."networkLocationEpochStartedAt" ELSE EXCLUDED."networkLocationEpochStartedAt" END,
      "networkLocationHeartbeatAt" = EXCLUDED."networkLocationHeartbeatAt",
      "networkLocation" = CASE WHEN ${continued} THEN current."networkLocation" END,
      "networkLocationObservedAt" = CASE WHEN ${continued} THEN current."networkLocationObservedAt" END` : Prisma.empty,
  };
}
