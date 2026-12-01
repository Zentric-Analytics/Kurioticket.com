import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { catalogClasses, unsupportedClasses, classDigest, validateCatalogManifest, compareCatalogManifests } from './catalog-manifest.mjs';
const hash = text => createHash('sha256').update(text).digest('hex');
const provenance = { expectedSource: 'a'.repeat(40), verifiedSource: 'a'.repeat(40), deploymentStable: true, verifiedExtractorDigest: hash('reviewed static query and coverage') };
function manifest() {
  return { version: 1, postgresMajor: 18, capturedAt: '2026-12-01T22:00:00Z', extractorDigest: provenance.verifiedExtractorDigest,
    classes: Object.fromEntries(catalogClasses.map(kind => {
      const records = ['columns', 'relations'].includes(kind) ? [{ identity: hash(kind), definition: hash('definition') }] : [];
      return [kind, { count: records.length, digest: classDigest(records), records }];
    })), unsupported: Object.fromEntries(unsupportedClasses.map(kind => [kind, 0])) };
}
function changed(kind, mutation) {
  const value = manifest(); mutation(value.classes[kind].records);
  const group = value.classes[kind]; group.records.sort((a,b) => a.identity.localeCompare(b.identity));
  group.count = group.records.length; group.digest = classDigest(group.records); return value;
}
test('matching covered metadata preserves explicit limitations and independent provenance', () => {
  const a = manifest(), b = manifest(); b.capturedAt = '2026-12-01T22:01:00Z';
  assert.equal(validateCatalogManifest(a), true);
  const result = compareCatalogManifests(a, b, provenance);
  assert.equal(result.status, 'COVERED_METADATA_MATCHES'); assert.equal(result.differenceCount, 0);
  assert.ok(result.limitations.some(value => value.includes('not complete')));
  b.unsupported.routines = 2;
  assert.deepEqual(compareCatalogManifests(a,b,provenance).unsupportedPresent, ['routines']);
});
test('unknown metadata never appears raw in differences', () => {
  const actual = changed('indexes', rows => rows.push({ identity: hash('private customer name'), definition: hash('private literal') }));
  const result = compareCatalogManifests(manifest(), actual, provenance);
  assert.equal(result.status,'DIFFERENT'); assert.equal(result.differences[0].change,'unexpected');
  assert.ok(!JSON.stringify(result).includes('private'));
});
test('definition and missing differences survive unchanged counts and recomputed digests', () => {
  const actual = changed('columns', rows => rows[0].definition = hash('changed nullability/default/type'));
  assert.equal(compareCatalogManifests(manifest(),actual,provenance).differences[0].change,'definition');
  const missing = changed('indexes', rows => rows.push({ identity: hash('source index'), definition: hash('index') }));
  assert.equal(compareCatalogManifests(missing,manifest(),provenance).differences[0].change,'missing');
});
test('reject missing classes, truncated records, tampered digests and duplicate identities', () => {
  const mutations = [v=>delete v.classes.triggers, v=>v.classes.columns.records.pop(),
    v=>v.classes.columns.digest='0'.repeat(64), v=>v.classes.columns.count++,
    v=>{v.classes.columns.records.push(v.classes.columns.records[0]);v.classes.columns.count=2;v.classes.columns.digest=classDigest(v.classes.columns.records);},
    v=>v.classes.columns.records[0].raw='sensitive', v=>v.postgresMajor=19,
    v=>v.unsupported.routines=-1, v=>v.capturedAt='bad', v=>v.extra='secret',
    v=>{v.classes.relations={count:0,digest:classDigest([]),records:[]};}];
  for (const mutate of mutations) {
    const value=manifest(); mutate(value);
    const result=compareCatalogManifests(manifest(),value,provenance);
    assert.equal(result.status,'INDETERMINATE'); assert.ok(!JSON.stringify(result).includes('sensitive'));
  }
});
test('missing provenance, source mismatch and changing deployment cannot produce match', () => {
  for (const p of [null, {}, {...provenance,verifiedSource:'b'.repeat(40)}, {...provenance,deploymentStable:false}, {...provenance,extra:true}])
    assert.equal(compareCatalogManifests(manifest(),manifest(),p).status,'INDETERMINATE');
});
test('difference reports are bounded without hiding total differences', () => {
  const actual=changed('indexes',rows=>{for(let i=0;i<120;i++)rows.push({identity:hash(`index${i}`),definition:hash('index')});});
  const result=compareCatalogManifests(manifest(),actual,provenance);
  assert.equal(result.differenceCount,120);assert.equal(result.differences.length,100);assert.equal(result.differencesCapped,true);
});

test('calendar overflow fails while valid leap days and microseconds survive', () => {
  for (const capturedAt of ['2026-02-31T22:00:00Z','2026-02-29T22:00:00Z','2026-04-31T22:00:00Z','2026-13-01T22:00:00Z','2026-12-01T24:00:00Z','2026-12-01T22:60:00Z','2026-12-01T22:00:60Z']) {
    const value=manifest();value.capturedAt=capturedAt;assert.equal(validateCatalogManifest(value),false,capturedAt);
  }
  for(const capturedAt of ['2028-02-29T22:00:00.123456Z','2026-12-01T00:00:00Z']) {
    const value=manifest();value.capturedAt=capturedAt;assert.equal(validateCatalogManifest(value),true,capturedAt);
  }
});
test('extractor provenance and actual string source types are mandatory', () => {
  const a=manifest(),b=manifest(); b.extractorDigest=hash('different extractor omits default expressions');
  assert.equal(compareCatalogManifests(a,b,provenance).status,'INDETERMINATE');
  for(const p of [{...provenance,verifiedExtractorDigest:undefined},{...provenance,expectedSource:new String('a'.repeat(40)),verifiedSource:new String('a'.repeat(40))}])
    assert.equal(compareCatalogManifests(a,a,p).status,'INDETERMINATE');
});
