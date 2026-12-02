import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { PreviewLedger } from "./ledger.mjs";
import { PREVIEW_IDENTITY } from "./config.mjs";
import { readOnlyDecisionTrace, withReadOnlyLedgerSnapshot } from "./read-only-decision-trace.mjs";
import { readHistoricalLedgerReport } from "./historical-report-cli.mjs";

const connectionString = process.env.PREVIEW_RELEASE_TEST_DATABASE_URL;

test("PostgreSQL historical report preserves stranded rows and action facts without inferring delivery", { skip: !connectionString }, async () => {
  const ledger = new PreviewLedger(connectionString, { maxConnections: 1, connectionTimeoutMs: 3_000 });
  const sources = ['b'.repeat(40), 'f'.repeat(40)];
  try {
    await resetLedger(ledger);
    for (const source of sources) {
      await ledger.pool.query("INSERT INTO preview_release(source_sha,mode,state,validation_state,classification) VALUES($1,'active','DELIVERING','PASSED','OTA+WEB')", [source]);
      await ledger.pool.query("INSERT INTO preview_release_action(source_sha,kind,identity_key,state,evidence) VALUES($1,'WEB',$1,'LIVE','{\"private\":\"do-not-report\"}')", [source]);
    }
    const before = (await ledger.pool.query('SELECT row_to_json(r) AS row FROM preview_release r ORDER BY source_sha')).rows;
    const beforeActions = (await ledger.pool.query('SELECT row_to_json(a) AS row FROM preview_release_action a ORDER BY id')).rows;
    const digest = (await ledger.pool.query("SELECT encode(sha256(convert_to(current_database(),'UTF8')),'hex') AS digest")).rows[0].digest;
    const report = await readHistoricalLedgerReport(ledger.pool, sources, digest);
    assert.equal(report.sources.length, 2);
    for (const item of report.sources) {
      assert.equal(item.recordedRelease.state, 'DELIVERING');
      assert.equal(item.recordedRelease.completedAt, null);
      assert.equal(item.recordedActions.length, 1);
      assert.equal(item.deliveryConclusion, 'UNKNOWN_REQUIRES_INDEPENDENT_EVIDENCE');
    }
    assert.doesNotMatch(JSON.stringify(report), /do-not-report|identity_key|evidence/);
    assert.deepEqual((await ledger.pool.query('SELECT row_to_json(r) AS row FROM preview_release r ORDER BY source_sha')).rows, before);
    assert.deepEqual((await ledger.pool.query('SELECT row_to_json(a) AS row FROM preview_release_action a ORDER BY id')).rows, beforeActions);
    assert.equal(ledger.pool.waitingCount, 0);
    await assert.rejects(() => readHistoricalLedgerReport(ledger.pool, sources, 'wrong-database'));
  } finally { await ledger.close(); }
});

test("PostgreSQL read-only trace rejects permanent writes, writable CTEs and sequence advancement", { skip: !connectionString }, async () => {
  const ledger = new PreviewLedger(connectionString, { maxConnections: 1, connectionTimeoutMs: 3_000 });
  const source = "e".repeat(40);
  try {
    await resetLedger(ledger);
    await ledger.pool.query("INSERT INTO preview_release(source_sha,mode,state) VALUES($1,'active','DETECTED')", [source]);
    const before = (await ledger.pool.query("SELECT last_value, is_called FROM preview_release_progression_order_seq")).rows;
    for (const sql of [
      "UPDATE preview_release SET state='COMPLETE'",
      "WITH changed AS (UPDATE preview_release SET state='COMPLETE' RETURNING source_sha) SELECT * FROM changed",
      "SELECT nextval('preview_release_progression_order_seq')",
    ]) {
      await assert.rejects(withReadOnlyLedgerSnapshot(ledger.pool, reader => reader.query(sql)), error => error.code === "25006");
      assert.equal((await ledger.releaseBySha(source)).state, "DETECTED");
      assert.deepEqual((await ledger.pool.query("SELECT last_value, is_called FROM preview_release_progression_order_seq")).rows, before);
    }
  } finally { await ledger.close(); }
});

test("PostgreSQL diagnostic reports pending progression repair without applying it and releases before remote ancestry", { skip: !connectionString }, async () => {
  const ledger = new PreviewLedger(connectionString, { maxConnections: 1, connectionTimeoutMs: 3_000 });
  const previous = "b".repeat(40), current = "d".repeat(40), storedPrevious = "a".repeat(40);
  try {
    await resetLedger(ledger);
    await ledger.pool.query("INSERT INTO preview_release(source_sha,mode,state,progression_order,completed_at) VALUES($1,'active','COMPLETE',1,now())", [previous]);
    await ledger.pool.query("INSERT INTO preview_release(source_sha,previous_sha,mode,state,completed_at,evidence) VALUES($1,$2,'active','COMPLETE',now(),$3)", [current, storedPrevious, JSON.stringify({ privateEvidence: "must-not-appear", fingerprints: { ios: "1".repeat(40), android: "2".repeat(40), unknown: "must-not-appear" } })]);
    const comparisons = [];
    const github = {
      latestDevSha: async () => current,
      async compare(base, head) {
        // With a single-connection pool this cannot succeed while the snapshot
        // transaction is still held. Remote retries never retain that snapshot.
        const state = await ledger.pool.query("SHOW transaction_read_only");
        assert.equal(state.rows[0].transaction_read_only, "off");
        comparisons.push({ base, head });
        return [];
      },
    };
    const before = await ledger.pool.query("SELECT source_sha, progression_order, updated_at FROM preview_release ORDER BY source_sha");
    for (const mode of ["active", "dry-run"]) {
      const trace = await readOnlyDecisionTrace({ ledger, github, mode });
      assert.equal(trace.mutationPerformed, false);
      assert.equal(trace.selectedOperation, "PROGRESSION_REPAIR_REQUIRED");
      assert.equal(trace.ordinaryProgressionSha, previous);
      assert.equal(trace.claimEligibility, null);
      assert.deepEqual(trace.currentFingerprints, { ios: "1".repeat(40), android: "2".repeat(40) });
      assert.doesNotMatch(JSON.stringify(trace), /must-not-appear/);
      assert.deepEqual((await ledger.pool.query("SELECT source_sha, progression_order, updated_at FROM preview_release ORDER BY source_sha")).rows, before.rows);
    }
    assert.equal(comparisons.length, 4);
  } finally { await ledger.close(); }
});

test("PostgreSQL preserves Android OTA gaps across later aggregate completions", { skip: !connectionString }, async () => {
  const ledger = new PreviewLedger(connectionString);
  const first = "1".repeat(40), latest = "2".repeat(40);
  try {
    await resetLedger(ledger);
    await ledger.pool.query("INSERT INTO preview_release(source_sha,mode,state,progression_order,evidence) VALUES($1,'active','COMPLETE',1,$2),($3,'active','COMPLETE',2,'{}')", [first, JSON.stringify({ classification: { otaCandidates: ["apps/mobile/src/screen.tsx"] }, ios: { buildId: "ios-finished" } }), latest]);
    assert.deepEqual(await ledger.pendingPlatformOta(), ["android"]);
    const claim = await ledger.claimOtaGap({ sourceSha: latest, workerId: "owner", leaseMs: 60000, mode: "active" });
    assert.equal(claim.state, "DETECTED");
    assert.equal(await ledger.claimOtaGap({ sourceSha: latest, workerId: "other", leaseMs: 60000, mode: "active" }), null);
    await ledger.recordAction({ sourceSha: latest, kind: "OTA", identityKey: "android-catch-up", remoteId: "update", state: "PUBLISHED", evidence: { updates: [{ platforms: ["android"], runtimeVersion: "compatible" }] } });
    await ledger.transition(latest, "owner", ["DETECTED"], "COMPLETE", { evidence: {} });
    assert.deepEqual(await ledger.pendingPlatformOta(), ["android"], "unverified OTA evidence must not close the platform gap");
    const reopened = await ledger.claimOtaGap({ sourceSha: latest, workerId: "owner", leaseMs: 60000, mode: "active" });
    assert.equal(reopened.state, "DETECTED");
    await ledger.recordAction({ sourceSha: latest, kind: "OTA", identityKey: "android-catch-up", remoteId: "update", state: "PUBLISHED", evidence: { updates: [{ platforms: ["android"], runtimeVersion: "compatible" }], providerVerifiedPlatforms: ["android"] } });
    await ledger.transition(latest, "owner", ["DETECTED"], "COMPLETE", { evidence: {} });
    assert.deepEqual(await ledger.pendingPlatformOta(), []);
    assert.equal(await ledger.claimOtaGap({ sourceSha: latest, workerId: "owner", leaseMs: 60000, mode: "active" }), null);
  } finally { await ledger.close(); }
});

async function resetLedger(ledger) {
  await ledger.pool.query("DROP TABLE IF EXISTS preview_native_ownership_incident, preview_native_notification, preview_delivered_native_state, preview_release_action, preview_release CASCADE; DROP SEQUENCE IF EXISTS preview_release_progression_order_seq CASCADE");
  for (const file of (await readdir(resolve(import.meta.dirname, "sql"))).filter((name) => /^\d+_.+\.sql$/.test(name)).sort()) {
    await ledger.migrate(await readFile(resolve(import.meta.dirname, "sql", file), "utf8"));
  }
}

test("PostgreSQL canonical native projection is numeric, monotonic, and platform-independent", { skip: !connectionString }, async () => {
  const ledger = new PreviewLedger(connectionString);
  try {
    await resetLedger(ledger);
    for (const source of ["9".repeat(40), "a".repeat(40), "b".repeat(40)]) {
      await ledger.pool.query("INSERT INTO preview_release(source_sha,mode,state) VALUES($1,'active','COMPLETE')", [source]);
    }
    await ledger.advanceDeliveredNative({ platform: "ios", sourceSha: "a".repeat(40), fingerprint: "1".repeat(40), buildId: "ios-10", appVersion: "0.3.0", buildNumber: "10", submissionId: "sub-10", appleBuildId: "apple-10", distributionId: "apple-10:group" });
    await ledger.advanceDeliveredNative({ platform: "android", sourceSha: "b".repeat(40), fingerprint: "2".repeat(40), buildId: "android-11", appVersion: "0.3.0", buildNumber: "11" });
    const historical = await ledger.advanceDeliveredNative({ platform: "ios", sourceSha: "9".repeat(40), fingerprint: "3".repeat(40), buildId: "ios-9", appVersion: "0.3.0", buildNumber: "9", submissionId: "sub-9", appleBuildId: "apple-9", distributionId: "apple-9:group" });
    assert.equal(historical.advanced, false);
    assert.equal((await ledger.currentDeliveredNative("ios")).native_build_id, "ios-10");
    assert.equal((await ledger.currentDeliveredNative("android")).native_build_id, "android-11");
    await assert.rejects(
      ledger.advanceDeliveredNative({ platform: "ios", sourceSha: "b".repeat(40), fingerprint: "4".repeat(40), buildId: "ios-conflict", appVersion: "0.3.0", buildNumber: "10", submissionId: "sub-x", appleBuildId: "apple-x", distributionId: "apple-x:group" }),
      /conflicting build identities/,
    );
  } finally {
    await ledger.close();
  }
});

test("PostgreSQL atomically replaces one legacy OTA mismatch and preserves its audit evidence", { skip: !connectionString }, async () => {
  const ledger = new PreviewLedger(connectionString);
  const sourceSha = "c".repeat(40);
  const identityKey = `${sourceSha}:android=${"a".repeat(40)}:preview`;
  try {
    await resetLedger(ledger);
    await ledger.pool.query("INSERT INTO preview_release(source_sha,mode,state) VALUES($1,'active','DELIVERING')", [sourceSha]);
    await ledger.recordAction({
      sourceSha, kind: "OTA", identityKey, remoteId: "android=legacy-group", state: "RUNTIME_MISMATCH",
      evidence: { expectedRuntime: "a".repeat(40), mismatchPlatform: "android" },
    });
    const replaced = await ledger.replaceTerminalAction({
      sourceSha, kind: "OTA", identityKey, expectedRemoteId: "android=legacy-group",
      remoteId: "android=corrected-group", state: "PUBLISHED",
      evidence: {
        runtimeContextVersion: "native-platform-v1", previousRemoteId: "android=legacy-group",
        previousState: "RUNTIME_MISMATCH", previousEvidence: { expectedRuntime: "a".repeat(40), mismatchPlatform: "android" },
        replacementReason: "corrected-native-platform-runtime-context",
      },
    });
    assert.equal(replaced.remote_id, "android=corrected-group");
    assert.equal(replaced.state, "PUBLISHED");
    assert.equal(replaced.evidence.previousState, "RUNTIME_MISMATCH");
    assert.equal(replaced.evidence.previousRemoteId, "android=legacy-group");
    assert.equal(replaced.evidence.replacementReason, "corrected-native-platform-runtime-context");
    await assert.rejects(ledger.replaceTerminalAction({
      sourceSha, kind: "OTA", identityKey, expectedRemoteId: "android=legacy-group",
      remoteId: "android=duplicate-group", state: "PUBLISHED", evidence: {},
    }), /rejected/);
    const authoritative = await ledger.getAction("OTA", identityKey);
    assert.equal(authoritative.remote_id, "android=corrected-group");
  } finally {
    await ledger.close();
  }
});

test("PostgreSQL reserves an Android artifact backfill from the delivered native projection", { skip: !connectionString }, async () => {
  const ledger = new PreviewLedger(connectionString);
  const sourceSha = "d".repeat(40);
  const fingerprint = "e".repeat(40);
  const buildId = "45cd5871-2ab1-4ecf-83ef-f9a35d2c6d3c";
  const identityKey = `native-build:android:${PREVIEW_IDENTITY.easProjectId}:${fingerprint}`;
  try {
    await resetLedger(ledger);
    await ledger.pool.query("INSERT INTO preview_release(source_sha,mode,state) VALUES($1,'active','COMPLETE')", [sourceSha]);
    await ledger.recordAction({ sourceSha, kind: "ANDROID_BUILD", identityKey, remoteId: buildId, state: "FINISHED", evidence: { nativeFingerprint: fingerprint } });
    await ledger.advanceDeliveredNative({ platform: "android", sourceSha, fingerprint, buildId, appVersion: "0.3.0", buildNumber: "41" });
    await ledger.markRemoteObjectUnavailable({ kind: "ANDROID_BUILD", identityKey, remoteId: buildId, reason: "provider confirmed exact object absence" });
    const repeatedUnavailable = await ledger.markRemoteObjectUnavailable({ kind: "ANDROID_BUILD", identityKey, remoteId: buildId, reason: "provider confirmed exact object absence" });
    assert.equal(repeatedUnavailable.state, "REMOTE_OBJECT_UNAVAILABLE");
    assert.equal(repeatedUnavailable.remote_id, buildId);

    const reservation = await ledger.reserveNativeBuildRecovery({ sourceSha, platform: "android", fingerprint, allowUnavailableDelivered: true });

    assert.equal(reservation.created, true);
    assert.equal(reservation.action.state, "RESERVED");
    assert.equal(reservation.action.evidence.ownershipSource, "OWNER_AUTHORIZED_ARTIFACT_BACKFILL");
    assert.equal(reservation.action.evidence.replacesUnavailableBuildId, buildId);
  } finally {
    await ledger.close();
  }
});
