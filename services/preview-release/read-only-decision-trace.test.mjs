import assert from "node:assert/strict";
import test from "node:test";
import { withReadOnlyLedgerSnapshot } from "./read-only-decision-trace.mjs";

function fixture({ failQuery, failRollback = false, failRelease = false } = {}) {
  const calls = [];
  const client = {
    async query(query) {
      calls.push(query.text);
      if (query.text === failQuery || (failRollback && query.text === "ROLLBACK")) throw new Error("private database detail");
      return { rows: query.text.includes("transaction_timestamp") ? [{ captured_at: "2026-12-01T18:00:00Z" }] : [] };
    },
    release(destroy) { calls.push({ release: destroy }); if (failRelease) throw new Error("private release detail"); },
    async end() { calls.push("end"); },
  };
  return { calls, pool: { connect: async () => client } };
}

test("snapshot establishes database-enforced read-only scope and revokes it before returning", async () => {
  const { calls, pool } = fixture();
  let scope;
  const result = await withReadOnlyLedgerSnapshot(pool, async (reader) => {
    scope = reader;
    assert.deepEqual(Object.keys(reader), ["query"]);
    await reader.query("SELECT 1");
    return "observed";
  });
  assert.equal(calls[0], "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  assert.equal(result.capturedAt, "2026-12-01T18:00:00.000Z");
  assert.equal(result.value, "observed");
  assert.deepEqual(calls.slice(-2), ["ROLLBACK", { release: false }]);
  await assert.rejects(scope.query("SELECT 2"), /no longer available/);
});

test("failed SQL rolls back and destroys the acquired connection", async () => {
  const { calls, pool } = fixture({ failQuery: "SELECT broken" });
  await assert.rejects(withReadOnlyLedgerSnapshot(pool, reader => reader.query("SELECT broken")));
  assert.deepEqual(calls.slice(-2), ["ROLLBACK", { release: true }]);
});

test("uncertain BEGIN failure destroys its connection", async () => {
  const { calls, pool } = fixture({ failQuery: "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" });
  await assert.rejects(withReadOnlyLedgerSnapshot(pool, async () => null));
  assert.deepEqual(calls.at(-1), { release: true });
});

test("rollback and release failures fail closed with generic cleanup errors", async () => {
  for (const options of [{ failRollback: true }, { failRelease: true }]) {
    const { calls, pool } = fixture(options);
    await assert.rejects(withReadOnlyLedgerSnapshot(pool, async () => null), { message: "Read-only ledger snapshot cleanup failed." });
    if (options.failRollback) assert.deepEqual(calls.at(-1), { release: true });
    if (options.failRelease) assert.equal(calls.at(-1), "end");
  }
});

test("expired acquisition releases a late connection without starting SQL", async () => {
  let resolveConnection;
  const calls = [];
  const pool = { connect: () => new Promise(resolve => { resolveConnection = resolve; }) };
  await assert.rejects(withReadOnlyLedgerSnapshot(pool, async () => null, { timeoutMs: 10 }), /deadline exceeded/);
  resolveConnection({ release: destroy => calls.push(destroy), query: () => { throw new Error("SQL must not start"); } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [true]);
});

test("hung capture times out, destroys connection and revokes retained reader", async () => {
  const { calls, pool } = fixture();
  let scope;
  await assert.rejects(withReadOnlyLedgerSnapshot(pool, reader => {
    scope = reader;
    return new Promise(() => {});
  }, { timeoutMs: 10 }), /deadline exceeded/);
  assert.deepEqual(calls.at(-1), { release: true });
  await assert.rejects(scope.query("SELECT 1"), /no longer available/);
});

test("invalid deadlines fail before acquiring a database connection", async () => {
  let acquired = false;
  await assert.rejects(withReadOnlyLedgerSnapshot({ connect() { acquired = true; } }, async () => null, { timeoutMs: 0 }), /Invalid/);
  assert.equal(acquired, false);
});
