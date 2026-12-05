import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@/generated/prisma/client";
import { guestCleanupBatchSize, guestCleanupMaxBatches, pruneGuestIdentityBatch, runGuestIdentityCleanup } from "./guestIdentityCleanup";
const now = new Date("2026-12-05T00:00:00Z");
type Row = { id: string; environment: "staging" | "production"; retainUntil: Date };
function fixture(rows: Row[], beforeDelete?: () => void) {
  const db = { guestIdentity: {
    async findMany(input: { where: { environment: string; retainUntil: { lte: Date } }; take: number }) {
      return rows.filter(row => row.environment === input.where.environment && row.retainUntil <= input.where.retainUntil.lte)
        .sort((a, b) => +a.retainUntil - +b.retainUntil || a.id.localeCompare(b.id)).slice(0, input.take).map(row => ({ id: row.id }));
    },
    async deleteMany(input: { where: { environment: string; id: { in: string[] }; retainUntil: { lte: Date } } }) {
      beforeDelete?.();
      let count = 0;
      for (let i = rows.length - 1; i >= 0; i--) {
        const row = rows[i];
        if (row.environment === input.where.environment && input.where.id.in.includes(row.id)
            && row.retainUntil <= input.where.retainUntil.lte) { rows.splice(i, 1); count++; }
      }
      return { count };
    },
  } } as unknown as Pick<Prisma.TransactionClient, "guestIdentity">;
  return db;
}
test("cleanup rechecks current deadline and environment before deletion", async () => {
  const rows: Row[] = [
    { id: "expired", environment: "staging", retainUntil: now },
    { id: "renewed", environment: "staging", retainUntil: now },
    { id: "future", environment: "staging", retainUntil: new Date(+now + 1) },
    { id: "other-environment", environment: "production", retainUntil: now },
  ];
  const db = fixture(rows, () => { rows.find(row => row.id === "renewed")!.retainUntil = new Date(+now + 1000); });
  assert.deepEqual(await pruneGuestIdentityBatch(db, "staging", now), { selected: 2, deleted: 1 });
  assert.deepEqual(rows.map(row => row.id), ["renewed", "future", "other-environment"]);
  assert.deepEqual(await runGuestIdentityCleanup(db, "staging", now), { deleted: 0, batchLimitReached: false });
});
test("cleanup is bounded and a later invocation drains the backlog", async () => {
  const limit = guestCleanupBatchSize * guestCleanupMaxBatches;
  const rows: Row[] = Array.from({ length: limit + 1 }, (_, i) => ({ id: String(i), environment: "staging", retainUntil: now }));
  const db = fixture(rows);
  assert.deepEqual(await runGuestIdentityCleanup(db, "staging", now), { deleted: limit, batchLimitReached: true });
  assert.equal(rows.length, 1);
  assert.deepEqual(await runGuestIdentityCleanup(db, "staging", now), { deleted: 1, batchLimitReached: false });
  assert.equal(rows.length, 0);
});
