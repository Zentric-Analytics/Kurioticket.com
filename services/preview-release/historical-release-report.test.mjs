import test from 'node:test';
import assert from 'node:assert/strict';
import { projectHistoricalReleases, collectHistoricalReleases, historicalSources } from './historical-release-report.mjs';
import { planPlatformOta } from './platform-ota.mjs';

const old = 'b'.repeat(40), descendant = 'f'.repeat(40), time = '2026-12-02T00:00:00.000Z';
const release = (source_sha = old, state = 'DELIVERING') => ({ source_sha, mode: 'active', state,
  validation_state: 'PASSED', classification: 'OTA+WEB', started_at: time, updated_at: time,
  completed_at: state === 'COMPLETE' ? time : null });
const action = (source_sha = old) => ({ source_sha, kind: 'OTA', state: 'FINISHED', created_at: time, updated_at: time });
const project = (extra = {}) => projectHistoricalReleases({ sources: [old], capturedAt: time,
  releases: [release()], actions: [], ...extra });

test('real classifier combinations remain readable without accepting arbitrary text', () => {
  for (const classification of ['OTA+WEB', 'ANDROID_NATIVE+IOS_NATIVE+WEB', 'NO_DELIVERY', 'UNSAFE', 'WEB']) {
    assert.equal(project({ releases: [{ ...release(), classification }] }).sources[0].recordedRelease.classification, classification);
  }
  for (const classification of ['MOBILE_JS', 'WEB+PRIVATE', 'WEB+WEB', 'WEB+OTA', 'https://private.example']) {
    assert.throws(() => project({ releases: [{ ...release(), classification }] }));
  }
});
test('actual platform OTA plans with one native target remain reportable', () => {
  for (const changed of ['ios', 'android']) {
    const fingerprints = { ios: '1'.repeat(40), android: '1'.repeat(40), [changed]: '2'.repeat(40) };
    const plan = planPlatformOta({ classification: { classification: 'OTA+WEB', otaCandidates: ['apps/mobile/src/fixture.ts'] },
      fingerprints, deliveredNative: { ios: { fingerprint: '1'.repeat(40) }, android: { fingerprint: '1'.repeat(40) } } });
    assert.equal(plan.classification.classification, `${changed.toUpperCase()}_NATIVE+OTA+WEB`);
    const result = project({ releases: [{ ...release(), classification: plan.classification.classification }] });
    assert.equal(result.sources[0].recordedRelease.classification, plan.classification.classification);
    assert.equal(result.sources[0].deliveryConclusion, 'UNKNOWN_REQUIRES_INDEPENDENT_EVIDENCE');
  }
});

test('missing OTA rows cannot establish nonpublication or complete a historical release', () => {
  const result = project();
  assert.equal(result.sources[0].recordedRelease.state, 'DELIVERING');
  assert.equal(result.sources[0].deliveryConclusion, 'UNKNOWN_REQUIRES_INDEPENDENT_EVIDENCE');
  assert.equal(result.sources[0].reconciliationConclusion, 'RECORDED_RELEASE_NOT_COMPLETE');
  assert.deepEqual(result.sources[0].recordedActions, []);
});
test('descendant completion and recorded OTA success do not confer independently verified delivery', () => {
  const result = project({ sources: [descendant, old], releases: [release(descendant, 'COMPLETE'), release()],
    actions: [action(descendant)] });
  assert.equal(result.sources.find(row => row.sourceSha === old).recordedRelease.state, 'DELIVERING');
  for (const row of result.sources) assert.equal(row.deliveryConclusion, 'UNKNOWN_REQUIRES_INDEPENDENT_EVIDENCE');
  assert.equal(result.independentDeliveryVerification, 'NOT_COLLECTED');
  assert.equal(result.deviceAdoption, 'NOT_COLLECTED');
});
test('projection allowlists output and preserves frozen inputs and deterministic ordering', () => {
  const input = { sources: Object.freeze([old]), capturedAt: time,
    releases: Object.freeze([Object.freeze({ ...release(), evidence: { secret: 'PRIVATE' }, failure_reason: 'PRIVATE' })]),
    actions: Object.freeze([Object.freeze({ ...action(), remote_id: 'PRIVATE', identity_key: 'PRIVATE', evidence: { private: 'PRIVATE' } })]) };
  const before = JSON.stringify(input);
  const result = projectHistoricalReleases(input);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(projectHistoricalReleases(input), result);
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  assert.equal(result.mutationPerformed, false);
});
test('missing release remains explicit and foreign action/source or duplicate release fails closed', () => {
  assert.equal(project({ releases: [] }).sources[0].reconciliationConclusion, 'NO_RELEASE_ROW');
  assert.throws(() => project({ actions: [action(descendant)] }));
  assert.throws(() => project({ releases: [release(), release()] }));
  assert.throws(() => project({ releases: [], actions: [action()] }));
});
test('source and row bounds reject overflow instead of publishing partial history', () => {
  for (const sources of [[], [old, old], ['dev'], Array.from({ length: 9 }, (_, n) => n.toString(16).repeat(40))]) {
    assert.throws(() => historicalSources(sources));
  }
  assert.throws(() => project({ actions: Array.from({ length: 65 }, () => action()) }));
  assert.throws(() => project({ releases: [{ ...release(), state: 'https://private.example' }] }));
  assert.throws(() => project({ capturedAt: 'invalid' }));
});
test('collector uses two bounded parameterized SELECTs and exposes no mutation or evidence columns', async () => {
  const queries = [];
  const scope = Object.freeze({ query: async (sql, parameters) => {
    queries.push({ sql, parameters });
    return { rows: sql.includes('preview_release_action') ? [action()] : [release()] };
  } });
  const collected = await collectHistoricalReleases(scope, [old]);
  assert.equal(projectHistoricalReleases({ ...collected, capturedAt: time }).sources.length, 1);
  assert.equal(queries.length, 2);
  for (const { sql, parameters } of queries) {
    assert.match(sql.trim(), /^SELECT /);
    assert.ok(!/\b(INSERT|UPDATE|DELETE|evidence|remote_id|identity_key|failure_reason)\b/i.test(sql));
    assert.ok(!sql.includes(old));
    assert.deepEqual(parameters, [[old]]);
  }
  assert.match(queries[1].sql, /LIMIT 65/);
});
test('collector rejects truncated action sets before any projection can succeed', async () => {
  const scope = { query: async sql => ({ rows: sql.includes('preview_release_action')
    ? Array.from({ length: 65 }, () => action()) : [release()] }) };
  await assert.rejects(() => collectHistoricalReleases(scope, [old]));
});
