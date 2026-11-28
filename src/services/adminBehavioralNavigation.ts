import { randomUUID } from "node:crypto";
import { z } from "zod";
import { adminBehavioralDestinationKey, adminBehavioralRecordName, adminBehavioralRecordPurpose } from "@/lib/adminBehavioralActivity";
import { adminBehavioralContextHeader, type ActivityEnvironment, type ActivityPlatform } from "@/lib/activityTrackingContract";
import { readBoundedJsonBody } from "@/lib/bounded-json-body";
import type { PrismaClient } from "@/generated/prisma/client";
import { isSameOriginRequest } from "@/lib/visitor-identity";
import { isProtectedAdminEmail } from "@/lib/admin";
import { matchesAdminBehavioralContext, type createAdminBehavioralPolicy } from "./adminBehavioralPolicy";
import { lockVisitorAccount } from "./visitorActivityIdentity";

type Platform = Extract<ActivityPlatform, "desktop_web" | "mobile_web">;
export type AdminBehavioralNavigationRecord = {
  actorUserId: string;
  createdAt: Date;
  metadata: {
    recordPurpose: typeof adminBehavioralRecordPurpose;
    interface: "admin";
    originalIdentity: "administrator";
    transport: "web";
    platform: Platform;
    environment: ActivityEnvironment;
    policyId: string;
    eventId: string;
    category: "page_visit" | "section_visit";
    destinationKey: string;
  };
};

type AppendResult = "recorded" | "duplicate" | "conflict" | "denied";
type CollectionScope = ReturnType<typeof createAdminBehavioralPolicy>["collectionScope"];
type RecorderDependencies = {
  collectionScope: CollectionScope;
  appendOnce: (record: AdminBehavioralNavigationRecord, accountSessionId: string, policyExpiresAt: Date) => Promise<AppendResult>;
  allow?: (actorUserId: string) => { allowed: boolean; resetAt: number };
  storageUnavailable?: () => void;
};

const bodySchema = z.object({
  eventId: z.string().uuid(),
  routeTemplate: z.string().min(1).max(128),
  section: z.string().min(1).max(80).optional(),
}).strict();

function json(accepted: boolean, status: number, retryAfter?: number) {
  return Response.json({ accepted }, { status, headers: {
    "Cache-Control": "private, no-store",
    ...(retryAfter === undefined ? {} : { "Retry-After": String(retryAfter) }),
  } });
}

export function createAdminBehavioralNavigationHandler(dependencies: RecorderDependencies) {
  return async function POST(request: Request) {
    // An Admin document can send this same-origin fetch. Native and Origin-less
    // requests have no entry point into employee behavioral observation.
    if (!request.headers.has("origin") || !isSameOriginRequest(request)) return json(false, 403);
    const context = request.headers.get(adminBehavioralContextHeader);
    if (!context || !/^[a-zA-Z0-9_-]{43}$/.test(context)) return json(false, 404);
    const payload = bodySchema.safeParse(await readBoundedJsonBody(request, 512).catch(() => null));
    if (!payload.success) return json(false, 400);
    const { eventId, routeTemplate, section } = payload.data;
    const destinationKey = adminBehavioralDestinationKey(routeTemplate, section);
    if (destinationKey === null) return json(false, 400);

    try {
      const scope = await dependencies.collectionScope();
      if (!scope || !matchesAdminBehavioralContext(scope.context, context) || !scope.destinationKeys.includes(destinationKey)) {
        return json(false, 404);
      }
      const rate = dependencies.allow?.(scope.actor.userId);
      if (rate && !rate.allowed) return json(false, 429, Math.max(1, Math.ceil((rate.resetAt - Date.now()) / 1000)));
      const platform = request.headers.get("sec-ch-ua-mobile") === "?1"
        || /Mobile|Android|iPhone|iPad/i.test(request.headers.get("user-agent") ?? "") ? "mobile_web" : "desktop_web";
      const result = await dependencies.appendOnce({
        actorUserId: scope.actor.userId,
        createdAt: scope.now,
        metadata: {
          recordPurpose: adminBehavioralRecordPurpose,
          interface: "admin",
          originalIdentity: "administrator",
          transport: "web",
          platform,
          environment: scope.policy.environment,
          policyId: scope.policy.policyId,
          eventId: eventId.toLowerCase(),
          category: section === undefined ? "page_visit" : "section_visit",
          destinationKey,
        },
      }, scope.actor.accountSessionId, scope.policy.expiresAt);
      if (result === "denied") return json(false, 404);
      return result === "conflict" ? json(false, 409) : json(true, result === "recorded" ? 201 : 200);
    } catch {
      dependencies.storageUnavailable?.();
      return json(false, 503);
    }
  };
}

export async function appendAdminBehavioralNavigation(db: Pick<PrismaClient, "$transaction">, record: AdminBehavioralNavigationRecord,
  accountSessionId: string, policyExpiresAt: Date): Promise<AppendResult> {
  const { actorUserId, createdAt, metadata } = record;
  return db.$transaction(async tx => {
    // Account then session is the order used by account lifecycle services.
    // A request queued across role loss, deletion or revocation cannot write.
    const account = await lockVisitorAccount(tx, actorUserId);
    if (account?.role !== "ADMIN" || account.status !== "ACTIVE" || !account.emailVerified || !isProtectedAdminEmail(account.email)) return "denied";
    const [session] = await tx.$queryRaw<{ id: string }[]>`
      SELECT s."id" FROM "AccountSession" s JOIN "User" u ON u."id" = s."userId"
      LEFT JOIN "UserSecuritySettings" settings ON settings."userId" = u."id"
      WHERE s."id" = ${accountSessionId} AND s."userId" = ${actorUserId} AND s."client" = 'WEB'
        AND s."revokedAt" IS NULL AND s."expiresAt" > clock_timestamp()
        AND s."sessionVersion" = u."sessionVersion"
        AND (settings."twoFactorEnabled" IS DISTINCT FROM true OR s."assuranceLevel" <> 'PRIMARY')
      FOR NO KEY UPDATE OF s
    `;
    if (!session || new Date() >= policyExpiresAt) return "denied";
    const changed = await tx.$executeRaw`
      INSERT INTO "AnalyticsEvent" ("id", "userId", "type", "name", "metadata", "createdAt")
      VALUES (${randomUUID()}, ${actorUserId}, 'PAGE_VIEW', ${adminBehavioralRecordName}, ${JSON.stringify(metadata)}::jsonb, ${createdAt})
      ON CONFLICT (("metadata"->>'eventId')) WHERE "metadata"->>'eventId' IS NOT NULL DO NOTHING
    `;
    if (changed) return "recorded";

    const [duplicate] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "AnalyticsEvent"
      WHERE "metadata"->>'eventId' = ${metadata.eventId}
        AND "userId" = ${actorUserId} AND "visitorId" IS NULL
        AND "name" = ${adminBehavioralRecordName} AND "type" = 'PAGE_VIEW'
        AND "metadata"->>'recordPurpose' = ${adminBehavioralRecordPurpose}
        AND "metadata"->>'interface' = 'admin'
        AND "metadata"->>'environment' = ${metadata.environment}
        AND "metadata"->>'policyId' = ${metadata.policyId}
        AND "metadata"->>'destinationKey' = ${metadata.destinationKey}
        AND "metadata"->>'category' = ${metadata.category}
    `;
    return duplicate ? "duplicate" : "conflict";
  });
}
