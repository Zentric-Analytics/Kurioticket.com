import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { providerDiagnosticProvenance } from "./providerDiagnosticProvenance";

test("provenance accepts only release commits and declared opaque UUID revisions, never secret material", () => {
  const result = providerDiagnosticProvenance({ RENDER_GIT_COMMIT:"a".repeat(40), TRAVEL_DIAGNOSTIC_CONFIG_REVISION:"00000000-0000-4000-8000-000000000001", KAYAK_SANDBOX_API_KEY:"private-credential", OTHER:"private-customer" });
  assert.equal(result.sourceCommit, "a".repeat(40));
  assert.equal(result.declaredConfigurationRevision, "00000000-0000-4000-8000-000000000001");
  assert.equal(result.credentialRevision, "unattested");
  assert.equal(result.processId, process.pid);
  const invalid = providerDiagnosticProvenance({ RENDER_GIT_COMMIT:"private-url?token=secret", TRAVEL_DIAGNOSTIC_CONFIG_REVISION:"private-key" });
  assert.equal(invalid.sourceCommit, undefined);
  assert.equal(invalid.declaredConfigurationRevision, "unavailable");
  assert.doesNotMatch(JSON.stringify([result,invalid]), /private|customer|apiKey|token/);
});

test("backend process epoch is stable within a process and changes in an isolated child process", () => {
  const first = providerDiagnosticProvenance({});
  assert.equal(first.processEpoch, providerDiagnosticProvenance({}).processEpoch);
  const script = 'const {createJiti}=require("jiti");const jiti=createJiti(process.cwd()+"/diagnostic-process-probe.cjs");console.log(JSON.stringify(jiti("./src/services/travel/providerDiagnosticProvenance.ts").providerDiagnosticProvenance({})));';
  const child = JSON.parse(execFileSync(process.execPath,["-e",script],{cwd:process.cwd(),encoding:"utf8"}));
  assert.notEqual(first.processEpoch, child.processEpoch);
  assert.notEqual(first.processId, child.processId);
  assert.equal(child.credentialRevision, "unattested");
});
