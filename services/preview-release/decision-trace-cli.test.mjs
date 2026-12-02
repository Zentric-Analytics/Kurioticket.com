import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { runDecisionTrace, runDecisionProcess } from "./decision-trace.mjs";
import { Writable } from "node:stream";
import { GitHubClient } from "./remote-clients.mjs";
import { PREVIEW_IDENTITY, requirePreviewDiagnosticEnvironment } from "./config.mjs";

test("diagnostic configuration requires only database and GitHub read credentials", () => {
  const env = { DATABASE_URL: "postgres://localhost/scratch", GITHUB_READ_TOKEN: "read", PREVIEW_RELEASE_MODE: "active" };
  for (const key of ["RENDER_API_KEY", "EXPO_TOKEN", "GITHUB_STATUS_TOKEN", "APP_STORE_CONNECT_PRIVATE_KEY"]) {
    Object.defineProperty(env, key, { get() { throw new Error("Write credential must not be accessed"); } });
  }
  const config = requirePreviewDiagnosticEnvironment(env);
  assert.equal(config.mode, "active");
  assert.equal(config.repository, PREVIEW_IDENTITY.repository);
  assert.deepEqual(Object.keys(config).sort(), ["branch", "databaseUrl", "githubReadToken", "iosNativeBackfillSha", "mode", "repository"]);
  assert.throws(() => requirePreviewDiagnosticEnvironment({ ...env, PREVIEW_REPOSITORY: "other/repo" }), /identity mismatch/);
  assert.throws(() => requirePreviewDiagnosticEnvironment({ ...env, PREVIEW_BRANCH: "main" }), /identity mismatch/);
  assert.throws(() => requirePreviewDiagnosticEnvironment({ ...env, RENDER_STAGING_SERVICE_ID: "production" }), /identity mismatch/);
  assert.throws(() => requirePreviewDiagnosticEnvironment({ ...env, PREVIEW_IOS_NATIVE_BACKFILL_SHA: "short" }), /full lowercase/);
  assert.throws(() => requirePreviewDiagnosticEnvironment({ DATABASE_URL: env.DATABASE_URL }), /Missing/);
});

test("CLI deadline fails closed when ledger cleanup never settles", async () => {
  const f = fixture();
  const options = { ...f.options, createLedger: () => ({ close: () => new Promise(() => {}) }), cleanupTimeoutMs: 10 };
  delete options.cleanup;
  assert.equal(await runDecisionTrace(options), 1);
  assert.deepEqual(f.output, []);
  assert.equal(f.errors.length, 1);
});

test("importing decision trace has no executable environment or network side effects", () => {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(new URL("./decision-trace.mjs", import.meta.url).href)});`], { encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
});

function fixture(failure) {
  const calls = [], output = [], errors = [];
  const secret = "do-not-print-test-secret";
  const config = { databaseUrl: "database", githubReadToken: "read", repository: "repo", mode: "active", iosNativeBackfillSha: null, githubStatusToken: secret, renderApiKey: secret, expoToken: secret, appStoreConnect: { privateKey: secret } };
  return { calls, output, errors, options: {
    loadConfig() { if (failure === "config") throw new Error(secret); return config; },
    createLedger(value) { calls.push(["ledger", value]); return { close: async () => {} }; },
    createGitHub(value) { calls.push(["github", value]); if (failure === "github") throw new Error(secret); return {}; },
    async trace(value) {
      calls.push(["trace", Object.keys(value).sort()]);
      assert.equal(value.mode, "active");
      if (failure === "trace") throw new Error(secret);
      return { event: "PREVIEW_DECISION_TRACE", mutationPerformed: false };
    },
    async cleanup() { calls.push(["cleanup"]); if (failure === "cleanup") throw new Error(secret); },
    stdout: { write(value, callback) { calls.push(["stdout"]); output.push(value); callback?.(); } },
    stderr: { write(value) { errors.push(value); } },
  } };
}

test("CLI passes only read capability configuration and closes before publishing success", async () => {
  const f = fixture();
  assert.equal(await runDecisionTrace(f.options), 0);
  assert.deepEqual(f.calls.slice(0, 2), [["ledger", { databaseUrl: "database" }], ["github", { githubReadToken: "read", repository: "repo" }]]);
  assert.deepEqual(f.calls.slice(-2), [["cleanup"], ["stdout"]]);
  assert.equal(JSON.parse(f.output[0]).mutationPerformed, false);
  assert.deepEqual(f.errors, []);
});

test("CLI waits for stdout completion before successful return", async () => {
  const f = fixture(); let complete, settled = false;
  f.options.stdout = { write(value, callback) { complete = callback; return false; } };
  const pending = runDecisionTrace(f.options).then(status => { settled = true; return status; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  complete(); assert.equal(await pending, 0);
});

for (const kind of ["callback-error", "stream-error", "hung"]) test(`CLI rejects ${kind} output without exposing errors`, async () => {
  const f = fixture(); f.options.outputTimeoutMs = 15;
  f.options.stdout = kind === "stream-error" ? new Writable({ write(_chunk, _encoding, callback) { callback(new Error("private-output-error")); } })
    : { write(_value, callback) { if (kind === "callback-error") callback(new Error("private-output-error")); return false; } };
  assert.equal(await runDecisionTrace(f.options), 1);
  assert.equal(f.errors.length, 1); assert.doesNotMatch(f.errors[0], /private-output-error/);
});

test("dedicated watchdog bounds stalled work and suppresses late output", async () => {
  let expire, finish, lateWrite, cancelled = 0; const output = [], errors = [];
  const pending = runDecisionProcess({
    run: async ({stdout}) => { lateWrite = () => stdout.write("late"); await new Promise(resolve => { finish = resolve; }); return 0; },
    stdout: { write: text => output.push(text) }, stderr: { write: text => errors.push(text) },
    schedule(callback, delay) { assert.equal(delay, 60000); expire = callback; return () => { cancelled++; }; },
  });
  await new Promise(resolve => setImmediate(resolve)); expire();
  assert.equal(await pending, 1); assert.equal(cancelled, 1);
  lateWrite(); finish(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(output, []); assert.equal(errors.length, 1);
});

test("process cancels watchdog after callback-complete success", async () => {
  const f=fixture(); let cancelled=0;
  assert.equal(await runDecisionProcess({ run: options => runDecisionTrace({...f.options,...options}),
    stdout:f.options.stdout,stderr:f.options.stderr,schedule:()=>()=>{cancelled++;} }), 0);
  assert.equal(cancelled,1); assert.equal(f.output.length,1);
});

test("watchdog covers a GitHub response body after headers resolve", async () => {
  const f=fixture(); let expire, bodyEntered=false;
  const github=new GitHubClient({readToken:"synthetic",fetchImpl:async()=>({ok:true,status:200,json(){bodyEntered=true;return new Promise(()=>{});}})});
  const pending=runDecisionProcess({
    run: options=>runDecisionTrace({...f.options,...options,trace:undefined,createGitHub:()=>github}),
    stdout:f.options.stdout,stderr:f.options.stderr,schedule:callback=>{expire=callback;return()=>{};},
  });
  await new Promise(resolve=>setImmediate(resolve));assert.equal(bodyEntered,true);
  expire();assert.equal(await pending,1);assert.deepEqual(f.output,[]);assert.equal(f.errors.length,1);
});

test("dedicated failure exit terminates only its diagnostic child despite lingering handles", () => {
  const moduleUrl=new URL("./decision-trace.mjs",import.meta.url).href;
  const source=`import {runDecisionProcess} from ${JSON.stringify(moduleUrl)};
    const status=await runDecisionProcess({run:async()=>{setInterval(()=>{},1000);await new Promise(()=>{});},
      schedule:callback=>{const timer=setTimeout(callback,15);return()=>clearTimeout(timer);}});
    if(status!==0)process.exit(1);`;
  const result=spawnSync(process.execPath,["--input-type=module","-e",source],{encoding:"utf8",timeout:3000,
    env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}});
  assert.equal(result.error,undefined);assert.equal(result.status,1);assert.equal(result.stdout,"");
  assert.match(result.stderr,/deadline exceeded/);
});

for (const phase of ["config", "github", "trace", "cleanup"]) {
  test(`CLI fails closed and redacts ${phase} failures`, async () => {
    const f = fixture(phase);
    assert.equal(await runDecisionTrace(f.options), 1);
    assert.deepEqual(f.output, []);
    assert.equal(f.errors.length, 1);
    assert.doesNotMatch(f.errors[0], /do-not-print-test-secret/);
    assert.equal(f.calls.filter(([name]) => name === "cleanup").length, phase === "config" ? 0 : 1);
  });
}
