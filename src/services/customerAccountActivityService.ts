import { after } from "next/server";
import { z } from "zod";
import { customerObservedPlatform, customerPageProvenance, optionalAnalyticsPurpose } from "@/lib/activityTrackingContract";
import { customerAccountActivityHeader, isCustomerAccountAction, type CustomerAccountAction } from "@/lib/customerAccountActivity";
import { getOptionalPrisma } from "@/lib/prisma";
import { withEnvironmentMetadata } from "@/lib/stagingSafety";
import { isNativeVisitorRequest, isSameOriginRequest } from "@/lib/visitor-identity";
import { resolveObservedAccountActivityIdentity } from "@/services/requestActivityIdentity";
import { lockConsentedVisitor } from "@/services/visitorActivityIdentity";

type Dependencies = {
  database: typeof getOptionalPrisma;
  identity: typeof resolveObservedAccountActivityIdentity;
  schedule: (task: () => Promise<void>) => void;
};

export function createCustomerAccountActivityRecorder({ database, identity, schedule }: Dependencies) {
  return (request: Request, userId: string, action: CustomerAccountAction) => {
    const occurrence = z.uuid().safeParse(request.headers.get(customerAccountActivityHeader));
    const expectedMethod = action === "notification_removed" ? "DELETE" : "PATCH";
    if (!occurrence.success || !userId || !isCustomerAccountAction(action)
      || request.method !== expectedMethod || !isSameOriginRequest(request)) return;
    const eventId = occurrence.data.toLowerCase();
    const occurredAt = new Date();

    try {
      schedule(async () => {
        try {
          const actor = await identity(request, occurredAt);
          if (actor.userId !== userId || !actor.visitorId) return;
          const visitorId = actor.visitorId;
          const db = database();
          if (!db) return;
          await db.$transaction(async tx => {
            if (!await lockConsentedVisitor(tx, visitorId, userId, { requireExclusiveLink: true })) return;
            // The existing unique activity occurrence index makes repeats harmless.
            await tx.analyticsEvent.create({ data: {
              userId, visitorId, type: "ACCOUNT_ACTION", name: action, createdAt: occurredAt,
              metadata: withEnvironmentMetadata({
                ...customerPageProvenance(userId),
                recordPurpose: optionalAnalyticsPurpose,
                eventId,
                outcome: "confirmed",
                platform: customerObservedPlatform(request, isNativeVisitorRequest(request), actor.applicationSource),
                applicationSource: actor.applicationSource ?? "UNKNOWN",
              }),
            } });
          });
        } catch {
          // Optional delivery and repeated occurrences cannot change the saved account response.
        }
      });
    } catch {
      // A caller outside a Next request lifecycle can still save account settings.
    }
  };
}

export const recordCustomerAccountActivity = createCustomerAccountActivityRecorder({
  database: getOptionalPrisma,
  identity: resolveObservedAccountActivityIdentity,
  schedule: after,
});
