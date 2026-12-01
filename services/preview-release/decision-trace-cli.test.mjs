import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { runDecisionTrace } from "./decision-trace.mjs";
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
    stdout: { write(value) { calls.push(["stdout"]); output.push(value); } },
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
