import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { guestSessionEvidenceSql, operationalGuestRowSql } from "@/lib/adminGuestSessionOwnership";
import { operationalSearchTransport, readOperationalSearchSession } from "@/lib/operationalSearchSession";
import { hashVisitorToken, readVisitorToken, visitorTrackingDenied } from "@/lib/visitor-identity";
import { visitorDenialCookieName } from "@/lib/visitor-consent-constants";
import { lockConsentedVisitor } from "@/services/visitorActivityIdentity";

/** Record an explicit privacy decision, not a behavioural event. Never create
 * or renew a guest credential, infer a choice, or persist a raw token. */
export function createGuestAnalyticsObservationService(getDatabase: () => Pick<PrismaClient, "$transaction"> | null) {
return async function recordGuestAnalyticsObservation(request: Request, choice: "granted" | "declined"): Promise<boolean> {
  if (request.headers.has("authorization")) return false;
  const transport = operationalSearchTransport(request);
  const reference = readOperationalSearchSession(request);
  if (!reference || !transport || (transport === "web" ? reference.nativePlatform !== undefined : reference.nativePlatform !== transport)) return false;
  if (transport === "web" && choice === "declined" &&
      !(request.headers.get("cookie") ?? "").split(";").some(value => value.trim() === visitorDenialCookieName + "=1")) return false;
  const db = getDatabase();
  if (!db) return false;
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('guest-analytics-observation'), hashtext(${reference.environment + ":" + reference.id}))`;
      if (+reference.expiresAt <= Date.now()) return false;
      let visitorId: string | null = null;
      if (choice === "granted") {
        const token = visitorTrackingDenied(request, transport === "web" ? "web" : "native") ? null : readVisitorToken(request, transport === "web" ? "web" : "native");
        if (!token) return false;
        const visitor = await tx.visitor.findFirst({ where: { tokenHash: hashVisitorToken(token) }, select: { id: true } });
        if (!visitor || !(await lockConsentedVisitor(tx, visitor.id, null))) return false;
        visitorId = visitor.id;
      }
      const records = (type: "search" | "handoff") => {
        const table = type === "search" ? Prisma.sql`"SearchHistory" x` : Prisma.sql`"RedirectLog" x`;
        const meta = type === "search" ? Prisma.sql`x."query"` : Prisma.sql`x."metadata"`;
        return Prisma.sql`SELECT x."id", ${type}::text AS "type", x."createdAt", x."userId", x."visitorId",
          ${guestSessionEvidenceSql(meta, Prisma.sql`x."createdAt"`)} AND COALESCE(${meta}->>'applicationSource', 'UNKNOWN') <> 'BOT' AS proved,
          ${meta}->>'operationalSessionExpiresAtMs' AS expiry,
          (${operationalGuestRowSql(meta, Prisma.sql`x."createdAt"`, Prisma.sql`x."userId"`, Prisma.sql`x."visitorId"`)}) AS operational
          FROM ${table} WHERE ${meta}->>'environment' = ${reference.environment}
            AND ${meta}->>'operationalSessionId' = ${reference.id}`;
      };
      const [source] = await tx.$queryRaw<Array<{ id: string; type: "search" | "handoff"; retired: boolean }>>(Prisma.sql`
        WITH records AS MATERIALIZED (${records("search")} UNION ALL ${records("handoff")})
        SELECT r."id", r."type", r."visitorId" IS NOT NULL AS retired
        FROM records r
        WHERE r.operational AND r.proved AND r.expiry = ${String(+reference.expiresAt)}
          AND NOT EXISTS (SELECT 1 FROM "Visitor" collision WHERE collision."id" = ${reference.id})
          AND NOT EXISTS (
            SELECT 1 FROM records other LEFT JOIN "Visitor" v ON v."id" = other."visitorId"
            WHERE other."userId" IS NOT NULL OR NOT other.proved OR v."currentUserId" IS NOT NULL
              OR EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = other."visitorId")
              OR (${choice === "granted"} AND v."consentStatus" = 'GRANTED' AND v."id" IS DISTINCT FROM ${visitorId})
          )
        ORDER BY r."createdAt" DESC, r."type", r."id" LIMIT 1
      `);
      if (!source) return false;
      const key = { environment: reference.environment, sessionId: reference.id };
      const previous = await tx.guestAnalyticsObservation.findUnique({ where: { environment_sessionId: key }, select: { choice: true } });
      const observedChoice = choice === "granted" ? "accepted" :
        source.retired || previous?.choice === "accepted" || previous?.choice === "withdrawn" ? "withdrawn" : "declined";
      const observation = { choice: observedChoice, observedAt: new Date(),
        searchHistoryId: source.type === "search" ? source.id : null,
        redirectLogId: source.type === "handoff" ? source.id : null };
      await tx.guestAnalyticsObservation.upsert({ where: { environment_sessionId: key },
        create: { ...key, ...observation }, update: observation });
      return true;
    });
  } catch { return false; }
};
}
