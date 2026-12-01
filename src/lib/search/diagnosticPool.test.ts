import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { SearchDiagnosticPool } from "./diagnosticPool";
import { SearchDiagnosticPrismaPg } from "./diagnosticPrismaAdapter";

type Client = { release: () => void };
type Callback = (error: Error | undefined, client: Client | undefined, done: () => void) => void;
function fixture(options: { traced?: boolean; sinkFails?: boolean; clockFails?: boolean; synchronousError?: Error; synchronousCallback?: boolean } = {}) {
  let now = 10, calls = 0, releases = 0;
  const client = { release: () => { releases++; } };
  const events: Array<{ phase: string; metrics: Record<string, unknown> }> = [];
  const pending: Array<(error?: Error) => void> = [];
  class Pool {
    waitingCount = 2; totalCount = 3; idleCount = 1;
    connect(callback?: Callback) {
      calls++;
      if (options.synchronousError) throw options.synchronousError;
      if (callback) {
        if (options.synchronousCallback) { callback(undefined, client, client.release); return; }
        pending.push(error => callback(error, error ? undefined : client, client.release)); return;
      }
      return new Promise((resolve, reject) => pending.push(error => error ? reject(error) : resolve(client)));
    }
  }
  const exports = {} as { SearchDiagnosticPool: new () => { connect(): Promise<Client>; connect(callback: Callback): void } };
  const dependencies: Record<string, unknown> = {
    pg: { Pool }, "./diagnosticContext": { currentSearchDiagnostics: () => options.traced === false ? undefined :
      (phase: string, metrics: Record<string, unknown>) => { if (options.sinkFails) throw Error("sink failed"); events.push({ phase, metrics }); } },
  };
  runInNewContext(ts.transpileModule(readFileSync("src/lib/search/diagnosticPool.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, { exports, require: (name: string) => { assert.ok(name in dependencies, name); return dependencies[name]; },
    performance: { now: () => { if (options.clockFails) throw Error("clock failed"); return now; } } });
  return { pool: new exports.SearchDiagnosticPool(), client, events, pending, advance: () => { now = 35; },
    calls: () => calls, releases: () => releases };
}

test("pool acquisition measures pending time and returns the exact caller-owned client", async () => {
  const f = fixture(); const work = f.pool.connect();
  assert.equal(f.events.length, 1); assert.equal(f.calls(), 1); assert.equal(f.releases(), 0);
  assert.deepEqual({ ...f.events[0].metrics }, { waitingConnections: 2, totalConnections: 3, idleConnections: 1 });
  f.advance(); f.pending[0](); assert.equal(await work, f.client);
  assert.equal(f.events[1].phase, "pool-acquire-complete"); assert.equal(f.events[1].metrics.durationMs, 25);
  assert.equal(f.events[1].metrics.category, "success"); assert.equal(f.releases(), 0);
  f.client.release(); assert.equal(f.releases(), 1);
});

test("promise and callback failures preserve exact errors without logging their values", async () => {
  const failure = new Error("private-database-url-and-password");
  for (const callbackMode of [false, true]) {
    const f = fixture();
    const work = callbackMode ? new Promise<void>(resolve => {
      assert.equal(f.pool.connect((error, client, done) => { assert.equal(error, failure); assert.equal(client, undefined); assert.equal(done, f.client.release); resolve(); }), undefined);
    }) : f.pool.connect();
    const observed = callbackMode ? work : assert.rejects(work, error => error === failure);
    f.advance(); f.pending[0](failure); await observed;
    assert.equal(f.events[1].metrics.category, "failed");
    assert.doesNotMatch(JSON.stringify(f.events), /private|password|database-url/);
    assert.equal(f.releases(), 0);
  }
});

test("callback success preserves client and release ownership and does not swallow caller errors", () => {
  const f = fixture(); const failure = new Error("callback failure");
  f.pool.connect((error, client, done) => { assert.equal(error, undefined); assert.equal(client, f.client); assert.equal(done, f.client.release); throw failure; });
  assert.throws(() => f.pending[0](), error => error === failure);
  assert.equal(f.events.filter(event => event.phase === "pool-acquire-complete").length, 1);
  assert.equal(f.events[1].metrics.category, "success"); assert.equal(f.releases(), 0);
});

test("a synchronously invoked caller callback cannot relabel acquisition or emit completion twice", () => {
  const f = fixture({ synchronousCallback: true }); const failure = new Error("caller failure");
  assert.throws(() => f.pool.connect(() => { throw failure; }), error => error === failure);
  assert.equal(f.events.filter(event => event.phase === "pool-acquire-complete").length, 1);
  assert.equal(f.events[1].metrics.category, "success");
});

test("untraced acquisition is passed through and optional diagnostic failures cannot fail acquisition", async () => {
  for (const options of [{ traced: false }, { sinkFails: true }, { clockFails: true }]) {
    const f = fixture(options); const work = f.pool.connect(); f.pending[0](); assert.equal(await work, f.client);
    assert.equal(f.calls(), 1); assert.equal(f.releases(), 0);
    if (options.clockFails) assert.equal(f.events[1].metrics.durationMs, undefined);
    else assert.equal(f.events.length, 0);
    let called = false;
    assert.equal(f.pool.connect((error, client, done) => {
      called = true; assert.equal(error, undefined); assert.equal(client, f.client); assert.equal(done, f.client.release);
    }), undefined);
    f.pending[1](); assert.equal(called, true); assert.equal(f.releases(), 0);
  }
});

test("synchronous pool errors are preserved in both acquisition styles", () => {
  const failure = new Error("private connect failure");
  for (const callbackMode of [false, true]) {
    const f = fixture({ synchronousError: failure });
    assert.throws(() => callbackMode ? f.pool.connect(() => {}) : f.pool.connect(), error => error === failure);
    assert.equal(f.events[1].metrics.category, "failed");
    assert.doesNotMatch(JSON.stringify(f.events), /private/);
  }
});

test("the installed Prisma adapter retains instrumentation and disposal across reconnects without opening a connection", async () => {
  const factory = new SearchDiagnosticPrismaPg({ connectionString: "postgresql://unused:unused@127.0.0.1:1/unused" });
  const first = await factory.connect(); const firstPool = first.underlyingDriver();
  assert.ok(firstPool instanceof SearchDiagnosticPool);
  assert.equal(firstPool.totalCount, 0); assert.equal(firstPool.ended, false);
  await first.dispose(); assert.equal(firstPool.ended, true);
  const second = await factory.connect(); const secondPool = second.underlyingDriver();
  assert.ok(secondPool instanceof SearchDiagnosticPool); assert.notEqual(secondPool, firstPool);
  assert.equal(secondPool.totalCount, 0); assert.equal(secondPool.ended, false);
  await second.dispose(); assert.equal(secondPool.ended, true);
});
