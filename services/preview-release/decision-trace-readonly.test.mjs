import assert from "node:assert/strict";
import test from "node:test";
import { PreviewOrchestrator } from "./orchestrator.mjs";

for (const mode of ["active", "dry-run"]) {
  test(`deriving a diagnostic decision does not repair progression in ${mode} environment`, async () => {
    const currentDevSha = "d".repeat(40);
    const candidate = { source_sha: currentDevSha, previous_sha: "b".repeat(40), state: "COMPLETE", evidence: {} };
    let repairs = 0;
    const worker = new PreviewOrchestrator({
      config: { mode, iosNativeBackfillSha: null }, render: null,
      github: { latestDevSha: async () => currentDevSha, compare: async () => [] },
      ledger: {
        lastSuccessful: async () => ({ source_sha: "c".repeat(40), progression_order: 21 }),
        pendingPlatformOta: async () => [],
        completedCurrentDevProgressionCandidate: async () => candidate,
        reconcileCompletedCurrentDevProgression: async () => { repairs++; return candidate; },
        releaseBySha: async () => candidate,
        pendingIosDistribution: async () => null,
        requiresIosDistribution: async () => false,
      },
      sleep: async () => {},
    });
    worker.deliveredNativeBaselines = async () => ({});
    worker.nativeChangeTargets = async () => [];
    const decision = await worker.deriveDecision();
    assert.equal(repairs, 0, "a read-only trace must never advance the release progression pointer");
    assert.equal(decision.trace.ordinaryProgressionSha, "c".repeat(40));
    assert.equal(decision.trace.selectedOperation, "PROGRESSION_REPAIR_REQUIRED");
    assert.equal(decision.trace.claimEligibility, null);
    assert.deepEqual(decision.trace.progressionRepairRequired, { sourceSha: currentDevSha, storedPreviousSha: "b".repeat(40), latestProgressionSha: "c".repeat(40) });
    const operational = await worker.deriveDecision({ allowProgressionRepair: true });
    assert.equal(repairs, 1, "the explicit worker repair retains its original behavior");
    assert.equal(operational.noChange, true);
    assert.equal(operational.trace.ordinaryProgressionSha, currentDevSha);
  });
}
