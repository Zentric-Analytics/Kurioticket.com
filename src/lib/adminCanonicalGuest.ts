import { Prisma } from "@/generated/prisma/client";
import type { PublicEnvironment } from "./stagingSafety";

export const canonicalGuestIdPattern = /^g_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Historical identity retention is distinct from credential recognition.
 * Expired or retired credentials do not remove necessary recorded history
 * before its independently approved retention boundary. */
export function retainedCanonicalGuestSql(id: Prisma.Sql, environment: PublicEnvironment) {
  return Prisma.sql`(SELECT g."id" FROM "GuestIdentity" g
    WHERE g."id" = ${id} AND g."environment" = ${environment}
      AND g."retainUntil" > CURRENT_TIMESTAMP)`;
}

export function retainedCanonicalGuestWhere(environment: PublicEnvironment, now = new Date()) {
  return { environment, retainUntil: { gt: now } };
}

export function legacyGuestOwnerWhere(environment: PublicEnvironment, now = new Date()) {
  return { NOT: { guestIdentity: { is: retainedCanonicalGuestWhere(environment, now) } } };
}

export function canonicalGuestVisitorWhere(id: string, environment: PublicEnvironment, now = new Date()): Prisma.VisitorWhereInput {
  return {
    guestIdentityId: id, guestIdentity: { is: retainedCanonicalGuestWhere(environment, now) },
    consentStatus: "GRANTED", trackingDisabledAt: null, currentUserId: null, identityLinks: { none: {} },
  };
}


/** Requires the existing verified guest-origin correlation join. An exact
 * originating search takes precedence over the currently observed browser;
 * unresolved/conflicting origin evidence never borrows another guest owner. */
export function retainedCanonicalHandoffSql(environment: PublicEnvironment) {
  return Prisma.sql`CASE WHEN correlation."suppressObservedGuest" THEN NULL
    WHEN correlation."originatingGuestSessionId" IS NOT NULL
      THEN ${retainedCanonicalGuestSql(Prisma.sql`correlation."originGuestIdentityId"`, environment)}
    ELSE ${retainedCanonicalGuestSql(Prisma.sql`r."guestIdentityId"`, environment)} END`;
}
