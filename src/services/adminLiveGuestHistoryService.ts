import "server-only";

import { getOptionalPrisma } from "@/lib/prisma";
import { presenceSigningSecret } from "@/lib/onlinePresenceCredential";
import type { OnlineIdentityRow } from "@/lib/adminOnlineUsersSnapshot";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import {
  liveGuestHistoryTargetSql, resolveVerifiedLiveGuestHistory,
  type LiveGuestHistoryCandidate, type LiveGuestHistoryConfirmation,
} from "@/lib/adminLiveGuestHistory";

/** The calling Admin page must authenticate first. Never return a credential
 * or attach this association to the general online-roster API. */
export async function resolveAdminLiveGuestHistory(
  row: OnlineIdentityRow, candidates: LiveGuestHistoryCandidate[], environment: PublicEnvironment, now = new Date(),
): Promise<{ kind: "visitor" | "operational"; id: string } | null> {
  if (environment !== "staging" || row.kind !== "guest" || !row.liveReference) return null;
  const db = getOptionalPrisma();
  const secret = presenceSigningSecret();
  if (!db || !secret) return null;
  try {
    return await resolveVerifiedLiveGuestHistory(row, candidates, environment, now, secret, {
      clock: () => new Date(),
      confirmTarget: async (candidate, identity, at) => {
        const [target] = await db.$queryRaw<LiveGuestHistoryConfirmation[]>(liveGuestHistoryTargetSql(candidate, identity, environment, at));
        return target ?? null;
      },
    });
  } catch {
    // Missing migration, expired proof, or read failure keeps the live fallback.
    return null;
  }
}
