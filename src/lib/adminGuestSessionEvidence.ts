import { Prisma } from "@/generated/prisma/client";

/** Only server-recorded search session references can connect operational rows.
 * Never use location, timestamps alone, presence IDs, or a retired Visitor ID
 * as the operational identity. The join is derived at read time: no new
 * persistent identifier, no retroactive optional Analytics events. */
export const guestOperationalIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function hasRecordedGuestSessionEvidence(meta: unknown, at: Date): boolean {
  if (!meta || typeof meta !== "object" || Array.isArray(meta) || !Number.isFinite(+at)) return false;
  const value = meta as Record<string, unknown>;
  const expiry = value.operationalSessionExpiresAtMs;
  return typeof value.operationalSessionId === "string" && guestOperationalIdPattern.test(value.operationalSessionId)
    && typeof expiry === "number" && Number.isSafeInteger(expiry) && expiry >= +at && expiry <= +at + 1800000
    && value.applicationSource !== "BOT";
}

export function guestSessionEvidenceSql(meta: Prisma.Sql, at: Prisma.Sql) {
  return Prisma.sql`CASE WHEN jsonb_typeof(${meta}->'operationalSessionExpiresAtMs') = 'number'
    AND ${meta}->>'operationalSessionExpiresAtMs' ~ '^[0-9]{13}$'
    THEN (${meta}->>'operationalSessionExpiresAtMs')::bigint >= EXTRACT(EPOCH FROM ${at}) * 1000
      AND (${meta}->>'operationalSessionExpiresAtMs')::bigint <= EXTRACT(EPOCH FROM ${at}) * 1000 + 1800000
    ELSE FALSE END`;
}

/** Retired Analytics identities never become operational identifiers. Only the
 * separate, already-recorded signed session can retain necessary guest history. */
export function retiredGuestVisitorSql(visitorId: Prisma.Sql) {
  return Prisma.sql`EXISTS (SELECT 1 FROM "Visitor" retired
    WHERE retired."id" = ${visitorId}
      AND retired."consentStatus" = 'WITHDRAWN' AND retired."trackingDisabledAt" IS NOT NULL
      AND retired."currentUserId" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = retired."id"))`;
}

export function operationalGuestRowSql(meta: Prisma.Sql, at: Prisma.Sql, userId: Prisma.Sql, visitorId: Prisma.Sql) {
  return Prisma.sql`${userId} IS NULL
    AND COALESCE(${meta}->>'applicationSource', 'UNKNOWN') <> 'BOT'
    AND (${visitorId} IS NULL OR (${guestSessionEvidenceSql(meta, at)} AND ${retiredGuestVisitorSql(visitorId)}))`;
}
