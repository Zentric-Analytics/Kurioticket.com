import { getOptionalPrisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { appendAdminBehavioralNavigation, createAdminBehavioralNavigationHandler } from "@/services/adminBehavioralNavigation";
import { getAdminBehavioralCollectionScope } from "@/services/adminBehavioralPolicy";

export const runtime = "nodejs";

export const POST = createAdminBehavioralNavigationHandler({
  collectionScope: getAdminBehavioralCollectionScope,
  allow: (actorId) => checkRateLimit(`admin-behavioral-activity:${actorId}`, 60, 60_000),
  appendOnce: (record, accountSessionId, policyExpiresAt) => {
    const db = getOptionalPrisma();
    if (!db) throw new Error("Admin behavioral activity storage unavailable");
    return appendAdminBehavioralNavigation(db, record, accountSessionId, policyExpiresAt);
  },
  storageUnavailable: () => console.warn("[admin:behavioral-activity] service unavailable"),
});
