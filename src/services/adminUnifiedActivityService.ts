import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { getOptionalPrisma } from "@/lib/prisma";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { ACTIVITY_PAGE_SIZE, activityWindow, decodeActivityCursor, encodeActivityCursor, type ActivityCursor, type ActivityFilters } from "@/lib/adminIdentityActivity";
import type { ActivityRow, IdentityKind } from "@/lib/adminIdentityJourney";
import { mergeUnifiedActivityPage } from "@/lib/adminUnifiedActivityPage";
import { guestAccessRecordsSql, accessDatePredicate } from "@/lib/adminGuestAccessSql";
import { loadAdminIdentityActivity, type ActivityReadResult } from "@/services/adminIdentityActivityService";
import { canReadAdminAudit } from "@/services/adminAuditReadService";
import { getAdminBehavioralViewerScope } from "@/services/adminBehavioralPolicy";
import { projectGuestAccessLocation, safeGuestDeviceDescription } from "@/lib/guestAccessObservation";
import { accountSessionIpReference, projectAccountSessionLocation } from "@/lib/accountSessionNetworkLocation";
import { formatViewerTimestamp } from "@/lib/adminLocalTime";

type DeviceRow = {
  id: string; at: Date; platform: string; label: string;
  guestId?: string; guestSource?: string; evidence?: string;
  recordId?: string; recordedSearchIp?: string | null;
  deviceLabel?: string | null; browser?: string | null;
  os?: string | null; locationLabel?: string | null; recordedCountryCode?: string | null;
  networkLocation?: unknown; networkLocationObservedAt?: Date | null;
};
const pageSize = ACTIVITY_PAGE_SIZE;
function deviceSeek(cursor: ActivityCursor | undefined) {
  if (!cursor) return Prisma.empty;
  const at = new Date(cursor.at);
  // d sorts before all of the existing event sources at the same instant.
  return cursor.id.startsWith("d-")
    ? Prisma.sql`AND ("at" < ${at} OR ("at" = ${at} AND "id" > ${cursor.id}))`
    : Prisma.sql`AND "at" < ${at}`;
}

function accessNetwork(row: DeviceRow, kind: IdentityKind, now: Date): NonNullable<ActivityRow["network"]> {
  const accountLocation = kind === "user" ? projectAccountSessionLocation(row) : null;
  const guestLocation = kind === "guest" ? projectGuestAccessLocation(row, now) : null;
  const label = accountLocation?.locationLabel ?? guestLocation?.label ?? null;
  const observedAt = accountLocation?.locationObservedAt ?? guestLocation?.observedAt;
  const ipReference = accountLocation ? accountSessionIpReference(row.id.slice(2), accountLocation) : guestLocation?.ipReference;
  return { label, observedAt: observedAt?.toISOString() ?? null, ...(ipReference ? { ipReference } : {}) };
}

/** Reuse the existing consent- and environment-scoped reader for every travel,
 * account and page event. Access observations are projected independently;
 * they never enter funnel totals or create a search/journey event. */
export async function loadAdminUnifiedActivity(kind: IdentityKind, id: string, filters: ActivityFilters, cursorInput: string | undefined, now: Date): Promise<ActivityReadResult> {
  const environment = getPublicEnvironment();
  const cursor = decodeActivityCursor(cursorInput, kind, id, filters, environment);
  if (cursor === null || filters.order === "oldest") return { status: "invalid_cursor" };
  const result = await loadAdminIdentityActivity(kind, id, filters, cursorInput, "page", undefined, canReadAdminAudit, getAdminBehavioralViewerScope);
  if (result.status !== "ok") return result;
  // Device sessions and derived guest access evidence are observations, not
  // additional customer actions. Both identity types show them only in Access.
  if (filters.tab !== "access" || filters.stage !== "all" || filters.product !== "all" || filters.interface)
    return result;
  try {
    const db = getOptionalPrisma();
    if (!db) return { status: "unavailable" };
    const window = { ...activityWindow(filters), lte: now };
    const q = filters.q.toLowerCase();
    // Guest access observations derived from a page/search/handoff are already
    // represented in the main activity list. Show that access evidence in the
    // Access tab without treating it as a second customer action.
    const timeZone = filters.timeZone ?? "UTC";
    const accessAt = Prisma.sql`GREATEST(s."lastSeenAt", s."networkLocationObservedAt")`;
    const source = kind === "guest" ? Prisma.sql`
      SELECT 'd-' || replace("recordId", ':', '-') AS "id", "at",
        CASE "evidence" WHEN 'page' THEN 'Page access observation'
          WHEN 'search' THEN 'Search access observation' ELSE 'Handoff access observation' END AS "label",
        CASE "platform" WHEN 'desktop' THEN 'Desktop web' WHEN 'mobile' THEN 'Mobile web'
          WHEN 'ios' THEN 'iOS app' WHEN 'android' THEN 'Android app' WHEN 'web' THEN 'Website'
          WHEN 'native' THEN 'Mobile app' ELSE 'Unknown' END AS "platform",
        "guestId", "guestSource", "evidence", "recordId",
        "deviceLabel", "browser", "os", "locationLabel", "recordedCountryCode", "networkLocation", "recordedSearchIp"
      FROM (${guestAccessRecordsSql({range:"all",page:1}, environment, now, id, timeZone)}) observed
      WHERE ${accessDatePredicate(Prisma.sql`"at"`, window)}
    ` : Prisma.sql`
      SELECT 'd-' || s."id" AS "id", ${accessAt} AS "at", 'Recorded device access' AS "label",
        CASE WHEN s."client" = 'MOBILE' AND s."platform" = 'ios' THEN 'iOS app'
          WHEN s."client" = 'MOBILE' AND s."platform" = 'android' THEN 'Android app'
          WHEN s."client" = 'MOBILE' THEN 'Mobile app'
          WHEN s."client" <> 'WEB' THEN 'Unknown'
          WHEN s."deviceLabel" = 'Mobile device' OR strpos(s."deviceLabel", 'iPhone') > 0 OR strpos(s."deviceLabel", 'iPad') > 0 OR strpos(s."deviceLabel", 'Android') > 0 THEN 'Mobile web'
          WHEN s."deviceLabel" = 'Desktop device' OR strpos(s."deviceLabel", 'computer') > 0 OR right(s."deviceLabel", 3) = 'Mac' THEN 'Desktop web'
          ELSE 'Website' END AS "platform",
        s."deviceLabel", s."browser", s."os", s."locationLabel", s."networkLocation", s."networkLocationObservedAt"
      FROM "AccountSession" s WHERE s."userId" = ${id}
        AND ${accessDatePredicate(accessAt, window)}
    `;
    const safeAccess: ActivityRow[] = [];
    const scanSize = q ? 250 : pageSize + 1;
    let scanCursor = cursor;
    // Apply exactly the displayed, sanitized text before selecting the page.
    // The owner and time window bound the history. Seek strictly backwards so sparse
    // matches remain discoverable without repeatedly reading or loading the entire history.
    while (safeAccess.length <= pageSize) {
      const batch = await db.$queryRaw<DeviceRow[]>(Prisma.sql`
        SELECT * FROM (${source}) access_rows
        WHERE TRUE ${deviceSeek(scanCursor)}
        ORDER BY "at" DESC, "id" ASC
        LIMIT ${scanSize}
      `);
      for (const row of batch) {
        if (!/^d-[a-z0-9_-]{6,100}$/i.test(row.id) || !(row.at instanceof Date) || !Number.isFinite(+row.at)) return { status: "unavailable" };
        if (kind === "guest" && (row.guestId !== id || !["consented", "operational"].includes(row.guestSource ?? "")
          || !["page", "search", "handoff"].includes(row.evidence ?? "") || (row.evidence === "page" && row.guestSource !== "consented"))) {
          return { status: "unavailable" };
        }
        const network = accessNetwork(row, kind, now);
        const detail = [row.platform, safeGuestDeviceDescription(row.deviceLabel, "deviceLabel"),
          safeGuestDeviceDescription(row.browser, "browser"), safeGuestDeviceDescription(row.os, "os")].filter(Boolean).join(" · ");
        const observationDate = network.observedAt ? formatViewerTimestamp(network.observedAt, timeZone, now) : "";
        if (!q || `${row.label} ${detail} ${network.label ?? "Country unavailable"} ${observationDate}`.toLowerCase().includes(q)) {
          safeAccess.push({ id: row.id, at: row.at, label: row.label, detail, network });
        }
        if (safeAccess.length > pageSize) break;
      }
      if (safeAccess.length > pageSize || batch.length < scanSize) break;
      const last = batch[scanSize - 1];
      if (last.id === scanCursor?.id && last.at.toISOString() === scanCursor.at) return { status: "unavailable" };
      scanCursor = { at: last.at.toISOString(), id: last.id };
    }

    const merged = mergeUnifiedActivityPage(result.data.events, safeAccess, Boolean(result.data.nextCursor), pageSize);
    const last = merged.rows.at(-1);
    return { status:"ok", data: {...result.data, events: merged.rows,
      nextCursor: merged.hasMore && last ? encodeActivityCursor(last, kind, id, filters, environment) : null }};
  } catch {
    return {status:"unavailable"};
  }
}
