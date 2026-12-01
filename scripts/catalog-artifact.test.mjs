import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeExpectedCatalogArtifact } from './catalog-artifact-output.mjs';
import { catalogClasses, unsupportedClasses, classDigest } from './lib/catalog-manifest.mjs';
import { catalogExtractorDigest } from './lib/catalog-query.mjs';
import { canonicalJson, artifactDigest, catalogArtifactBasename, catalogArtifactMaximumBytes,
  parseCatalogArtifact } from './lib/catalog-artifact.mjs';
const source = 'a'.repeat(40), tree = 'b'.repeat(40);
function manifest() {
  return { version: 1, postgresMajor: 18, capturedAt: '2026-12-01T22:00:00.123456Z', extractorDigest: catalogExtractorDigest,
    classes: Object.fromEntries(catalogClasses.map(kind => {
      const records = ['columns', 'relations'].includes(kind) ? [{ identity: '1'.repeat(64), definition: '2'.repeat(64) }] : [];
      return [kind, { count: records.length, digest: classDigest(records), records }];
    })), unsupported: Object.fromEntries(unsupportedClasses.map(kind => [kind, 0])) };
}
function fixture(run) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'catalog-artifact-test-')));
  const cwd = process.cwd();
  mkdirSync(join(directory, 'prisma/migrations/20260101000000_fixture'), { recursive: true });
  writeFileSync(join(directory, 'prisma/migrations/20260101000000_fixture/migration.sql'), 'SELECT 1;\n');
  const env = { CI: 'true', GITHUB_ACTIONS: 'true', POSTGRES_TEST_CONTAINER: 'c'.repeat(64), RUNNER_TEMP: directory,
    GITHUB_SHA: source, GITHUB_EVENT_NAME: 'pull_request', GITHUB_REPOSITORY: 'Zentric-Analytics/Kurioticket.com',
    GITHUB_WORKFLOW_REF: 'Zentric-Analytics/Kurioticket.com/.github/workflows/hotel-search-resilience.yml@refs/pull/1/merge',
    GITHUB_WORKFLOW_SHA: 'd'.repeat(40), GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2' };
  const execute = (program, args) => {
    assert.equal(program, 'git');
    const command = args.join(' ');
    if (command === 'rev-parse --verify HEAD') return `${source}\n`;
    if (command === 'rev-parse --verify HEAD^{tree}') return `${tree}\n`;
    if (command === 'diff --quiet HEAD -- .') return '';
    if (command === 'ls-tree -r --name-only HEAD -- prisma/migrations') return 'prisma/migrations/20260101000000_fixture/migration.sql\n';
    throw new Error('Unexpected process');
  };
  try { process.chdir(directory); run({ directory, env, execute, path: join(directory, catalogArtifactBasename) }); }
  finally { process.chdir(cwd); }
}
test('retains validated full digest-only expected manifest with source and workflow bindings', () => fixture(({ env, execute, path }) => {
  const summary = writeExpectedCatalogArtifact(manifest(), env, execute);
  const value = parseCatalogArtifact(readFileSync(path));
  assert.equal(value.sourceSha, source); assert.equal(value.sourceTree, tree);
  assert.equal(value.runId, '123'); assert.equal(value.runAttempt, '2');
  assert.equal(value.migrationCount, 1); assert.equal(value.manifestDigest, artifactDigest(manifest()));
  assert.deepEqual(value.manifest, manifest()); assert.equal(summary.basename, catalogArtifactBasename);
  assert.ok(!readFileSync(path, 'utf8').includes('20260101000000_fixture'));
}));
test('invalid run metadata, source mismatch and unsafe targets create no file', () => {
  for (const [key, value] of [['CI','false'], ['DATABASE_URL','postgresql://live'], ['GITHUB_EVENT_NAME','push'],
    ['GITHUB_SHA','e'.repeat(40)], ['GITHUB_REPOSITORY','other/repo'], ['GITHUB_RUN_ATTEMPT','0'],
    ['GITHUB_RUN_ID','01'], ['GITHUB_WORKFLOW_SHA','invalid'], ['GITHUB_WORKFLOW_REF','other.yml@refs/heads/dev']]) {
    fixture(({env,execute,path}) => {
      assert.throws(() => writeExpectedCatalogArtifact(manifest(), {...env,[key]:value},execute));
      assert.equal(existsSync(path),false);
    });
  }
});
test('existing artifact is never overwritten', () => fixture(({env,execute,path}) => {
  writeFileSync(path,'preserved');
  assert.throws(() => writeExpectedCatalogArtifact(manifest(),env,execute));
  assert.equal(readFileSync(path,'utf8'),'preserved');
}));
test('existing output symlink is never followed', t => fixture(({env,execute,path,directory}) => {
  const preserved = join(directory,'preserved.json'); writeFileSync(preserved,'preserved');
  try { symlinkSync(preserved,path); } catch(error) { if(error.code==='EPERM' && process.platform==='win32') { t.skip('Symlink privileges unavailable; CI Linux must exercise'); return; } throw error; }
  assert.throws(() => writeExpectedCatalogArtifact(manifest(),env,execute));
  assert.equal(readFileSync(preserved,'utf8'),'preserved');
}));
test('symlink temporary directory is rejected before any process', t => fixture(({env,directory}) => {
  const alias=join(directory,'temporary-alias');
  try { symlinkSync(directory,alias,'junction'); } catch(error) { if(error.code==='EPERM' && process.platform==='win32') { t.skip('Symlink privileges unavailable; CI Linux must exercise'); return; } throw error; }
  let calls=0;
  assert.throws(() => writeExpectedCatalogArtifact(manifest(),{...env,RUNNER_TEMP:alias},()=>{calls++;}));
  assert.equal(calls,0);
}));
test('migration SQL symlink cannot bind external bytes to a source tree', t => fixture(({env,execute,path,directory}) => {
  const external=join(directory,'external.sql'); writeFileSync(external,'SELECT 42;');
  const migration=join(directory,'prisma/migrations/20260202000000_link'); mkdirSync(migration);
  try { symlinkSync(external,join(migration,'migration.sql')); }
  catch(error) { if(error.code==='EPERM' && process.platform==='win32') { t.skip('Symlink privileges unavailable; CI Linux must exercise'); return; } throw error; }
  assert.throws(() => writeExpectedCatalogArtifact(manifest(),env,execute), /regular source file/);
  assert.equal(existsSync(path),false);
}));
test('migration directory symlink is rejected', () => fixture(({env,execute,path,directory}) => {
  const external=join(directory,'outside-migrations'); mkdirSync(external); writeFileSync(join(external,'migration.sql'),'SELECT 42;');
  symlinkSync(external,join(directory,'prisma/migrations/20260202000000_link'),'junction');
  assert.throws(() => writeExpectedCatalogArtifact(manifest(),env,execute), /Symlink migration entries/);
  assert.equal(existsSync(path),false);
}));
test('invalid manifest and untracked migration cannot create an artifact', () => fixture(({env,execute,path,directory}) => {
  const bad=manifest(); bad.classes.columns.count++;
  assert.throws(() => writeExpectedCatalogArtifact(bad,env,execute)); assert.equal(existsSync(path),false);
  mkdirSync(join(directory,'prisma/migrations/untracked'));
  writeFileSync(join(directory,'prisma/migrations/untracked/migration.sql'),'SELECT 2;');
  assert.throws(() => writeExpectedCatalogArtifact(manifest(),env,execute)); assert.equal(existsSync(path),false);
}));
test('canonical parser rejects duplicates, trailing content, mutation, oversized and invalid UTF8', () => fixture(({env,execute,path}) => {
  writeExpectedCatalogArtifact(manifest(),env,execute);
  const raw=readFileSync(path,'utf8'), value=JSON.parse(raw);
  const cases = [Buffer.from(raw.trim()), Buffer.from(raw+'{}'), Buffer.from(raw.replace('"version":1','"version":1,"version":1')),
    Buffer.from(canonicalJson({...value,private:'sentinel'})+'\n'), Buffer.alloc(catalogArtifactMaximumBytes+1), Buffer.from([0xff])];
  const changed=structuredClone(value); changed.manifest.classes.columns.records[0].definition='3'.repeat(64);
  cases.push(Buffer.from(canonicalJson(changed)+'\n'));
  for(const bytes of cases) assert.throws(() => parseCatalogArtifact(bytes));
}));
