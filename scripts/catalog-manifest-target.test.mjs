import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { verifyCatalogs, catalogTargets } from './catalog-manifest.integration.mjs';
import { catalogQuery, catalogExtractorDigest } from './lib/catalog-query.mjs';
const safe = { CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_SHA: 'b'.repeat(40),
  POSTGRES_TEST_CONTAINER: 'a'.repeat(64), RUNNER_TEMP: tmpdir() };
test('catalog extraction has fixed disposable targets and static fingerprinted SQL', () => {
  assert.equal(catalogTargets(safe).mutation, 'kurioticket_catalog_mutation_test');
  assert.match(catalogExtractorDigest, /^[a-f0-9]{64}$/);
  assert.ok(catalogQuery.includes(`'extractorDigest', '${catalogExtractorDigest}'`));
  assert.ok(!catalogQuery.includes('__EXTRACTOR_DIGEST__'));
});
for (const [key,value] of [['CI','false'],['GITHUB_ACTIONS','false'],['GITHUB_SHA','bad'],
  ['POSTGRES_TEST_CONTAINER','unsafe'],['DATABASE_URL','postgresql://localhost/live'],
  ['POSTGRES_URL','postgresql://localhost/live'],['POSTGRES_PRISMA_URL','postgresql://localhost/live'],
  ['POSTGRES_URL_NON_POOLING','postgresql://localhost/live'],['RUNNER_TEMP','relative']]) {
  test(`reject unsafe ${key} before a process`, () => {
    let calls=0;
    assert.throws(()=>verifyCatalogs({...safe,[key]:value},()=>{calls++;throw Error('must not execute');}));
    assert.equal(calls,0);
  });
}
