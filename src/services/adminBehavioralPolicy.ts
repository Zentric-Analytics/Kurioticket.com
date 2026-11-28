import { createHmac, timingSafeEqual } from "node:crypto";
import { cache } from "react";
import { isAdminBehavioralRuntimeDestinationKey } from "@/lib/adminBehavioralActivity";
import { resolveAuthSecret } from "@/lib/authSecret";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import type { ActivityEnvironment } from "@/lib/activityTrackingContract";

export type VerifiedAdminBehavioralActor = { userId: string; accountSessionId: string };

export type ApprovedAdminBehavioralPolicy = {
  policyId: string;
  environment: ActivityEnvironment;
  purpose: "admin_workspace_navigation";
  authorizationReference: string;
  noticeReference: string;
  viewerPermission: string;
  retentionPolicyReference: string;
  deletionPolicyReference: string;
  startsAt: Date;
  expiresAt: Date;
  retentionMilliseconds: number;
  actorUserIds: ReadonlySet<string>;
  viewerUserIds: ReadonlySet<string>;
  destinationKeys: ReadonlySet<string>;
};

type PolicyDependencies = {
  loadPolicy: () => Promise<ApprovedAdminBehavioralPolicy | null>;
  authenticate: () => Promise<VerifiedAdminBehavioralActor | null>;
  environment: () => ActivityEnvironment;
  secret: () => string;
  now?: () => Date;
};

export function createAdminBehavioralPolicy(dependencies: PolicyDependencies) {
  const clock = dependencies.now ?? (() => new Date());

  async function resolve() {
    const policy = await dependencies.loadPolicy().catch(() => null);
    if (!policy || policy.environment !== dependencies.environment() || policy.purpose !== "admin_workspace_navigation"
      || !/^[a-zA-Z0-9_-]{1,80}$/.test(policy.policyId)
      || ![policy.authorizationReference, policy.noticeReference, policy.viewerPermission,
        policy.retentionPolicyReference, policy.deletionPolicyReference].every(reference => typeof reference === "string" && reference.trim())
      || !Number.isSafeInteger(policy.retentionMilliseconds) || policy.retentionMilliseconds <= 0) return null;
    const now = clock();
    if (!(policy.startsAt <= now && now < policy.expiresAt)) return null;
    const actor = await dependencies.authenticate().catch(() => null);
    if (!actor?.userId || !actor.accountSessionId) return null;
    const destinationKeys = [...policy.destinationKeys].filter(isAdminBehavioralRuntimeDestinationKey);
    return { policy, actor, now, destinationKeys };
  }

  return {
    async collectionScope() {
      const scope = await resolve();
      if (!scope || !scope.destinationKeys.length || !scope.policy.actorUserIds.has(scope.actor.userId)) return null;
      const secret = dependencies.secret();
      if (!secret) return null;
      const context = createHmac("sha256", secret).update(JSON.stringify([
        "admin-behavioral-collection-v1", scope.policy.policyId, scope.policy.environment,
        scope.actor.userId, scope.actor.accountSessionId,
      ])).digest("base64url");
      return { ...scope, context };
    },
    async viewerScope(actorUserId: string) {
      const scope = await resolve();
      if (!scope || !scope.destinationKeys.length || !scope.policy.viewerUserIds.has(scope.actor.userId)
        || !scope.policy.actorUserIds.has(actorUserId)) return null;
      return {
        policyId: scope.policy.policyId,
        from: new Date(Math.max(+scope.policy.startsAt, +scope.now - scope.policy.retentionMilliseconds)),
        until: scope.now,
        destinationKeys: scope.destinationKeys,
      };
    },
  };
}

export function matchesAdminBehavioralContext(expected: string, supplied: string) {
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  return expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes);
}

// A production policy source must be wired after separate employee-monitoring
// approval. Environment flags, customer consent and security-audit access have
// no authority to turn on this observer or expose its records.
export const readAdminBehavioralPolicy = async (): Promise<ApprovedAdminBehavioralPolicy | null> => null;

const runtimePolicy = createAdminBehavioralPolicy({
  loadPolicy: readAdminBehavioralPolicy,
  authenticate: async () => {
    const { isProtectedAdminEmail, requireAdminApiSession } = await import("@/lib/admin");
    const result = await requireAdminApiSession();
    const session = result.accountSession;
    const user = session?.user;
    return session?.client === "WEB" && user?.role === "ADMIN" && isProtectedAdminEmail(user.email)
      ? { userId: user.id, accountSessionId: session.id } : null;
  },
  environment: getPublicEnvironment,
  secret: () => resolveAuthSecret(process.env),
});

export const getAdminBehavioralCollectionScope = cache(runtimePolicy.collectionScope);
export const getAdminBehavioralViewerScope = runtimePolicy.viewerScope;
