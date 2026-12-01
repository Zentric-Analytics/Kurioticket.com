import { PreviewLedger } from "./ledger.mjs";
import { PreviewOrchestrator } from "./orchestrator.mjs";
import { assertExactSha } from "./config.mjs";

const operations = ["CURRENT_RELEASE_EVALUATION", "CURRENT_NATIVE_RECONCILIATION", "CURRENT_OTA_RECONCILIATION", "IOS_DISTRIBUTION_RECONCILIATION"];
async function boundedCleanup(operation, milliseconds) {
  let timer;
  try { return await Promise.race([Promise.resolve().then(operation), new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Read-only cleanup deadline exceeded.")), milliseconds);
  })]); }
  finally { clearTimeout(timer); }
}

/** Only local SQL belongs here. Never await a remote provider inside capture. */
export async function withReadOnlyLedgerSnapshot(pool, capture, { timeoutMs = 8_000, statementTimeoutMs = 3_000, cleanupTimeoutMs = 1_000 } = {}) {
  for (const value of [timeoutMs, statementTimeoutMs, cleanupTimeoutMs]) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 30_000) throw new Error("Invalid read-only snapshot deadline.");
  }
  let client = null, expired = false, active = true, destroy = false, begun = false, timer;
  const deadlineError = new Error("Read-only ledger snapshot deadline exceeded.");
  const query = async (text, values) => {
    if (!active || !client || typeof text !== "string") throw new Error("Read-only snapshot query is no longer available.");
    return client.query({ text, values, query_timeout: statementTimeoutMs + 500 });
  };
  const work = Promise.resolve().then(async () => {
    const acquired = await pool.connect();
    if (expired) { acquired.release(true); throw deadlineError; }
    client = acquired;
    await query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"); begun = true;
    await query(`SET LOCAL statement_timeout = '${statementTimeoutMs}ms'`);
    await query(`SET LOCAL idle_in_transaction_session_timeout = '${statementTimeoutMs}ms'`);
    const observed = await query("SELECT transaction_timestamp() AS captured_at");
    const capturedAt = new Date(observed.rows[0]?.captured_at).toISOString();
    const value = await capture(Object.freeze({ query }));
    return { capturedAt, value };
  });
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => { expired = true; active = false; destroy = true; reject(deadlineError); }, timeoutMs);
  });
  try { return await Promise.race([work, deadline]); }
  catch (error) { destroy = true; throw error; }
  finally {
    clearTimeout(timer); active = false;
    if (client) {
      let cleanupFailed = false;
      if (begun && !expired) {
        try { await boundedCleanup(() => client.query({ text: "ROLLBACK", query_timeout: cleanupTimeoutMs }), cleanupTimeoutMs); }
        catch { destroy = true; cleanupFailed = true; }
      }
      try { client.release(destroy); }
      catch { cleanupFailed = true; try { await boundedCleanup(() => client.end?.(), cleanupTimeoutMs); } catch { /* The owner also closes its pool. */ } }
      // Destroying an expired connection aborts its transaction server-side.
      if (cleanupFailed) throw new Error("Read-only ledger snapshot cleanup failed.");
    }
  }
}

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Bounded read set for the shared decision policy; no write method is exposed. */
export async function collectDecisionSnapshot(ledger, currentDevSha, config) {
  assertExactSha(currentDevSha);
  const previous = await ledger.lastSuccessful();
  const pendingOta = await ledger.pendingPlatformOta();
  const candidate = previous?.source_sha !== currentDevSha ? await ledger.completedCurrentDevProgressionCandidate(currentDevSha) : null;
  const storedCurrent = await ledger.releaseBySha(currentDevSha);
  const fingerprints = {};
  for (const platform of ["ios", "android"]) {
    const value = storedCurrent?.evidence?.fingerprints?.[platform];
    if (value !== undefined && value !== null) {
      if (!/^[0-9a-f]{40,128}$/.test(value)) throw new Error("Stored native fingerprint is malformed.");
      fingerprints[platform] = value;
    }
  }
  // Only this field is consumed by decision derivation. Do not carry arbitrary
  // evidence keys into the operator trace through currentFingerprints.
  const currentRecord = storedCurrent ? { source_sha: storedCurrent.source_sha, evidence: { fingerprints: storedCurrent.evidence?.fingerprints ? fingerprints : null } } : null;
  const deliveredNative = {}, nativeRecovery = {};
  for (const platform of ["ios", "android"]) {
    deliveredNative[platform] = await ledger.lastSuccessfulNative(platform);
    const fingerprint = currentRecord?.evidence?.fingerprints?.[platform];
    if (fingerprint) nativeRecovery[platform] = { fingerprint, state: await ledger.nativeRecoveryState({ platform, fingerprint }) };
  }
  const pendingDistribution = config.iosNativeBackfillSha ? null : await ledger.pendingIosDistribution();
  const sources = [...new Set([currentDevSha, config.iosNativeBackfillSha, pendingDistribution?.source_sha].filter(Boolean))];
  const distributionRequired = {}, eligibility = {};
  for (const source of sources) {
    assertExactSha(source);
    distributionRequired[source] = await ledger.requiresIosDistribution(source);
    eligibility[source] = {};
    // Reuse the authoritative eligibility implementation rather than duplicating
    // state/lease rules. At most three sources and four known operations.
    for (const operation of operations) eligibility[source][operation] = await ledger.claimEligibility(source, operation);
  }
  return freeze(structuredClone({ currentDevSha, previous, pendingOta, candidate, currentRecord, deliveredNative, nativeRecovery, pendingDistribution, distributionRequired, eligibility }));
}

export function snapshotDecisionReaders(snapshot) {
  const current = sha => { if (sha !== snapshot.currentDevSha) throw new Error("Source is outside the captured decision snapshot."); };
  return Object.freeze({
    lastSuccessful: async () => snapshot.previous,
    pendingPlatformOta: async () => snapshot.pendingOta,
    completedCurrentDevProgressionCandidate: async sha => { current(sha); return snapshot.candidate; },
    releaseBySha: async sha => { current(sha); return snapshot.currentRecord; },
    lastSuccessfulNative: async platform => {
      if (!["ios", "android"].includes(platform)) throw new Error("Platform is outside the captured decision snapshot.");
      return snapshot.deliveredNative[platform];
    },
    nativeRecoveryState: async ({ platform, fingerprint }) => {
      if (!["ios", "android"].includes(platform)) throw new Error("Platform is outside the captured decision snapshot.");
      const recovery = snapshot.nativeRecovery[platform];
      if (!recovery || recovery.fingerprint !== fingerprint) throw new Error("Recovery is outside the captured decision snapshot.");
      return recovery.state;
    },
    pendingIosDistribution: async () => snapshot.pendingDistribution,
    requiresIosDistribution: async sha => {
      if (!Object.hasOwn(snapshot.distributionRequired, sha)) throw new Error("Distribution is outside the captured decision snapshot.");
      return snapshot.distributionRequired[sha];
    },
    claimEligibility: async (sha, operation) => {
      if (!Object.hasOwn(snapshot.eligibility, sha) || !Object.hasOwn(snapshot.eligibility[sha], operation)) throw new Error("Eligibility is outside the captured decision snapshot.");
      return snapshot.eligibility[sha][operation];
    },
  });
}

/** The caller owns closing ledger.pool. No delivery/write credentials are accepted. */
export async function readOnlyDecisionTrace({ ledger, github, mode, iosNativeBackfillSha = null, now = () => new Date().toISOString(), snapshotOptions }) {
  const currentDevSha = await github.latestDevSha(); assertExactSha(currentDevSha);
  const devRefObservedAt = now();
  const config = { mode, iosNativeBackfillSha };
  const captured = await withReadOnlyLedgerSnapshot(ledger.pool, scope =>
    collectDecisionSnapshot(new PreviewLedger("", { pool: scope }), currentDevSha, config), snapshotOptions);
  const verified = new Map();
  const compare = async (base, head) => {
    assertExactSha(base); assertExactSha(head);
    const key = `${base}:${head}`;
    if (!verified.has(key)) {
      if (verified.size >= 8) throw new Error("Read-only decision comparison budget exceeded.");
      verified.set(key, Promise.resolve().then(() => github.compare(base, head)));
    }
    return verified.get(key);
  };
  const unavailable = () => { throw new Error("Operational capability is unavailable in a read-only trace."); };
  const observer = new PreviewOrchestrator({ config, ledger: snapshotDecisionReaders(captured.value),
    github: Object.freeze({ latestDevSha: async () => currentDevSha, compare }), render: null,
    easFactory: unavailable, appleFactory: unavailable, checkoutFactory: unavailable, changeSetFactory: unavailable,
    prepareCheckoutFactory: unavailable, identityFactory: unavailable, fingerprintsFactory: unavailable, stagingWait: unavailable, sleep: unavailable });
  const decision = await observer.deriveDecision({ allowProgressionRepair: false });
  return { event: "PREVIEW_DECISION_TRACE", mutationPerformed: false, devRefObservedAt, ledgerSnapshotAt: captured.capturedAt,
    ancestryVerifiedAt: verified.size ? now() : null,
    verifiedSourceRanges: [...verified.keys()].map(key => { const [base, head] = key.split(":"); return { base, head }; }), ...decision.trace };
}
