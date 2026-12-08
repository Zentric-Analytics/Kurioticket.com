import "server-only";

import { getOptionalPrisma } from "@/lib/prisma";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { guestAccessHistorySql, guestAccessIdentityExistsSql } from "@/lib/adminGuestAccessSql";
import { DEVICE_HISTORY_PAGE_SIZE, type DeviceHistoryQuery } from "@/lib/adminDeviceHistory";
import { recordedDevicePlatformLabels, type RecordedDevicePlatform } from "@/lib/adminDevicePlatform";
import { projectGuestAccessLocation, safeGuestDeviceDescription } from "@/lib/guestAccessObservation";
import { validActivityIdentity } from "@/lib/adminIdentityActivity";
import type { AdminNetworkIpReference } from "@/lib/adminNetworkIpReference";

export type GuestAccessRecord = {
  id: string; source: "consented" | "operational"; evidence: "page" | "search" | "handoff";
  platform: string; deviceLabel: string | null; browser: string | null; os: string | null; locationLabel: string | null; at: Date;
  locationObservedAt: Date | null;
  ipReference?: AdminNetworkIpReference;
};
type Stored = { guestId: string | null; guestSource: string | null; recordId: string | null; evidence: string | null; platform: string | null;
  deviceLabel: string | null; browser: string | null; os: string | null; locationLabel: string | null; recordedCountryCode: string | null; at: Date | null;
  networkLocation?: unknown;
  recordedSearchIp?: string | null;
  total: bigint; firstSeenAt: Date | null; lastSeenAt: Date | null };
export type GuestAccessHistoryResult = { status: "ok"; records: GuestAccessRecord[]; total: number; firstSeenAt: Date | null; lastSeenAt: Date | null } | { status: "unavailable" | "not_found" };

export async function loadAdminGuestAccessHistory(id: string, query: DeviceHistoryQuery, timeZone = "UTC", now = new Date()): Promise<GuestAccessHistoryResult> {
  if (!validActivityIdentity("guest", id)) return { status: "not_found" };
  try {
    const db = getOptionalPrisma();
    if (!db) return { status: "unavailable" };
    const environment = getPublicEnvironment();
    const stored = await db.$queryRaw<Stored[]>(guestAccessHistorySql(id, query, environment, now, timeZone));
    const total = Number(stored[0]?.total);
    if (!Number.isSafeInteger(total) || total < 0 || stored.length > DEVICE_HISTORY_PAGE_SIZE) throw new Error("Invalid guest access history");
    const firstSeenAt = stored[0].firstSeenAt, lastSeenAt = stored[0].lastSeenAt;
    if (total === 0) {
      const [identity] = await db.$queryRaw<Array<{ verified: boolean }>>(guestAccessIdentityExistsSql(id, environment, now));
      if (!identity?.verified) return { status: "not_found" };
    }
    if (total > 0 && (!(firstSeenAt instanceof Date) || !(lastSeenAt instanceof Date))) throw new Error("Invalid observation dates");
    const records: GuestAccessRecord[] = [];
    for (const row of stored) {
      if (Number(row.total) !== total) throw new Error("Invalid guest access total");
      if (row.recordId === null) continue;
      if (row.guestId !== id || (row.guestSource !== "consented" && row.guestSource !== "operational")
        || (row.evidence !== "page" && row.evidence !== "search" && row.evidence !== "handoff")
        || (row.evidence === "page" && row.guestSource !== "consented")
        || !row.recordId.startsWith(row.evidence + ":")
        || !(row.at instanceof Date) || !Number.isFinite(+row.at)) throw new Error("Invalid guest observation");
      const platform = row.platform && Object.prototype.hasOwnProperty.call(recordedDevicePlatformLabels, row.platform)
        ? recordedDevicePlatformLabels[row.platform as RecordedDevicePlatform] : "Unknown";
      const location = projectGuestAccessLocation(row, now);
      records.push({ id: row.recordId, source: row.guestSource, evidence: row.evidence, platform, at: row.at,
        deviceLabel: safeGuestDeviceDescription(row.deviceLabel, "deviceLabel"),
        browser: safeGuestDeviceDescription(row.browser, "browser"),
        os: safeGuestDeviceDescription(row.os, "os"),
        locationLabel: location?.label ?? null, locationObservedAt: location?.observedAt ?? null,
        ...(location?.ipReference ? { ipReference: location.ipReference } : {}) });
    }
    if (records.length !== Math.max(0, Math.min(DEVICE_HISTORY_PAGE_SIZE, total - (query.page - 1) * DEVICE_HISTORY_PAGE_SIZE)))
      throw new Error("Incomplete guest history page");
    return { status: "ok", records, total, firstSeenAt, lastSeenAt };
  } catch {
    return { status: "unavailable" };
  }
}
