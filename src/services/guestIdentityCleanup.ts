import type { Prisma } from "@/generated/prisma/client";
import type { PublicEnvironment } from "@/lib/stagingSafety";

export const guestCleanupBatchSize = 100;
export const guestCleanupMaxBatches = 10;
type Database = Pick<Prisma.TransactionClient, "guestIdentity">;

/** Only the canonical profile is deleted, never its dependent event rows.
 * The existing foreign keys detach SearchHistory, RedirectLog and Visitor.
 * Recheck the retention deadline in the actual DELETE so a concurrent
 * successful renewal after candidate selection is protected. */
export async function pruneGuestIdentityBatch(db: Database, environment: PublicEnvironment, now: Date) {
  if ((environment !== "staging" && environment !== "production") || !Number.isFinite(+now))
    throw new Error("Invalid guest cleanup scope or time");
  const expired = await db.guestIdentity.findMany({
    where: { environment, retainUntil: { lte: now } },
    orderBy: [{ retainUntil: "asc" }, { id: "asc" }],
    take: guestCleanupBatchSize, select: { id: true },
  });
  const deleted = expired.length ? (await db.guestIdentity.deleteMany({
    where: { environment, id: { in: expired.map(row => row.id) }, retainUntil: { lte: now } },
  })).count : 0;
  return { selected: expired.length, deleted };
}

/** One scheduled invocation has a hard work limit. The caller uses a fixed
 * server timestamp for every batch; subsequent runs can drain any backlog. */
export async function runGuestIdentityCleanup(db: Database, environment: PublicEnvironment, now: Date) {
  let deleted = 0;
  for (let i = 0; i < guestCleanupMaxBatches; i++) {
    const batch = await pruneGuestIdentityBatch(db, environment, now);
    deleted += batch.deleted;
    if (batch.selected < guestCleanupBatchSize) return { deleted, batchLimitReached: false };
  }
  return { deleted, batchLimitReached: true };
}
