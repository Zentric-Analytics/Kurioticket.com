import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { catalogClasses, unsupportedClasses, classDigest } from './lib/catalog-manifest.mjs';
import { catalogQuery, catalogExtractorDigest } from './lib/catalog-query.mjs';
import { boundedCatalogBatch, catalogBudgetCommands, catalogMaximumEnvelopeBytes, parseBoundedCatalog } from './lib/catalog-query-bounds.mjs';
import { verifyCatalogBounds } from './catalog-bounds.integration.mjs';
function envelope() {
  return { execution: { readOnly: 'on', statementTimeout: '2s', lockTimeout: '500ms' }, manifest: {
    version: 1, postgresMajor: 18, capturedAt: '2026-12-02T00:00:00Z', extractorDigest: catalogExtractorDigest,
    classes: Object.fromEntries(catalogClasses.map(kind => {
      const records = ['columns', 'relations'].includes(kind) ? [{ identity: '1'.repeat(64), definition: '2'.repeat(64) }] : [];
      return [kind, { count: records.length, digest: classDigest(records), records }];
    })), unsupported: Object.fromEntries(unsupportedClasses.map(kind => [kind, 0])) } };
}
test('fixed budget commands precede a single bounded SELECT without transaction ownership changes', () => {
  assert.ok(boundedCatalogBatch.startsWith(catalogBudgetCommands));
  assert.ok(!/\b(BEGIN|COMMIT|ROLLBACK|SET SESSION|SET TRANSACTION)\b/.test(boundedCatalogBatch));
  assert.ok(catalogQuery.includes('FROM definitions LIMIT 20001'));
  assert.ok(catalogQuery.includes('count(*) FROM records) > 20000 THEN NULL'));
  assert.equal(parseBoundedCatalog(JSON.stringify(envelope())).execution.readOnly, 'on');
});
test('reject missing budgets, non-read-only state, overflow and incomplete/extra response', () => {
  for (const mutate of [v => v.execution.readOnly = 'off', v => v.execution.statementTimeout = '0',
    v => v.execution.lockTimeout = '0', v => delete v.execution, v => v.execution.extra = true,
    v => v.manifest.extractorDigest = '0'.repeat(64), v => v.manifest.classes.columns.count++, v => v.extra = 'private']) {
    const value = envelope(); mutate(value); assert.throws(() => parseBoundedCatalog(JSON.stringify(value)));
  }
  for (const text of ['null', '{}', '{', '[{},{}]', '{"error":"record-limit"}', '{"error":"byte-limit"}', ' '.repeat(catalogMaximumEnvelopeBytes + 1)])
    assert.throws(() => parseBoundedCatalog(text));
});
const safe = { CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_SHA: 'a'.repeat(40),
  POSTGRES_TEST_CONTAINER: 'b'.repeat(64), RUNNER_TEMP: tmpdir() };
test('wrong disposable container image is rejected before client construction', async () => {
  let clients=0;
  await assert.rejects(verifyCatalogBounds(safe, () => 'postgres:17-alpine', () => { clients++; }));
  assert.equal(clients,0);
});
for (const [key, value] of [['CI', 'false'], ['GITHUB_ACTIONS', 'false'], ['GITHUB_SHA', 'bad'],
  ['POSTGRES_TEST_CONTAINER', 'bad'], ['RUNNER_TEMP', 'relative'], ['DATABASE_URL', 'postgresql://live'],
  ['POSTGRES_URL', 'postgresql://live'], ['POSTGRES_PRISMA_URL', 'postgresql://live'], ['POSTGRES_URL_NON_POOLING', 'postgresql://live']]) {
  test(`bounds reject unsafe ${key} before processes/connections`, async () => {
    let calls = 0;
    await assert.rejects(verifyCatalogBounds({ ...safe, [key]: value }, () => { calls++; }, () => { calls++; }));
    assert.equal(calls, 0);
  });
}
