import test from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { parseHistoricalArguments, historicalContext, historicalLedgerDatabase,
  readHistoricalLedgerReport, runHistoricalCli, runHistoricalProcess } from './historical-report-cli.mjs';
const sha = 'b'.repeat(40), tree='c'.repeat(40),time = '2026-12-02T00:00:00Z';
const argv = ['--staging', '--expected-source', sha, '--expected-tree',tree,'--source', sha];
const record = { source_sha: sha, mode: 'active', state: 'DELIVERING', validation_state: 'PASSED',
  classification: 'OTA+WEB', started_at: time, updated_at: time, completed_at: null };
function fixture(failure) {
  const calls = [], output = [], errors = [];
  return { calls, output, errors, options: { argv,
    loadContext: () => ({ sourceSha: sha,sourceTree:tree,connectionString: 'postgres://user:private@localhost/test', databaseDigest: 'digest' }),
    createPool(options) { calls.push(['pool', options]); return { on() {}, end: async () => {} }; },
    readReport: async () => { if (failure === 'read') throw Error('private detail'); return { event: 'REPORT', mutationPerformed: false }; },
    cleanup: async () => { calls.push(['cleanup']); if (failure === 'cleanup') throw Error('private cleanup'); },
    stdout: { write(text, callback) { calls.push(['output']); output.push(text); callback?.(); } },
    stderr: { write(text) { errors.push(text); } },
  } };
}
test('arguments reject missing mode, implicit/all history, duplicate sources and unexpected flags', () => {
  assert.deepEqual(parseHistoricalArguments(argv), { sourceSha: sha,sourceTree:tree,sources: [sha], check: false });
  for (const args of [argv.slice(1), argv.slice(0, 3), [...argv, '--source', sha], [...argv, '--all'], [...argv, '--expected-source', sha],
    ['--staging','--expected-source',sha,'--source',sha],[...argv,'--expected-tree',tree]]) {
    assert.throws(() => parseHistoricalArguments(args));
  }
});
test('check establishes no database connection and malformed arguments fail before target access', async () => {
  const f = fixture(); f.options.argv = [...argv, '--check'];
  f.options.createPool = () => { throw Error('Must not connect'); };
  assert.equal(await runHistoricalCli(f.options), 0);
  assert.equal(JSON.parse(f.output[0]).databaseConnectionOpened, false);
  assert.equal(JSON.parse(f.output[0]).sourceTree,tree);
  f.options.argv = ['--source', 'main']; f.options.loadContext = () => { throw Error('Must not load'); };
  assert.equal(await runHistoricalCli(f.options), 1);
});
test('historical source guard completion precedes pool construction and rejection stays redacted',async()=>{
  const policy={resource:historicalLedgerDatabase.resource,nameDigest:createHash('sha256').update('isolated_ledger_fixture').digest('hex')};
  const env={RENDER:'true',RENDER_SERVICE_ID:'srv-d9qisaaju40c73bbago0',RENDER_GIT_COMMIT:sha,
    DATABASE_URL:`postgresql://fixture:synthetic@${policy.resource}/isolated_ledger_fixture`};
  let finish,constructions=0;
  const f=fixture();f.options.env=env;f.options.loadContext=(args,values)=>historicalContext(args,values,policy,
    ()=>new Promise(resolve=>{finish=resolve;}));
  f.options.createPool=()=>{constructions++;return {on(){},end:async()=>{}};};
  const pending=runHistoricalCli(f.options);await new Promise(resolve=>setImmediate(resolve));assert.equal(constructions,0);
  finish({sourceSha:sha,sourceTree:tree});assert.equal(await pending,0);assert.equal(constructions,1);
  const bad=fixture();bad.options.env=env;bad.options.loadContext=(args,values)=>historicalContext(args,values,policy,
    async()=>{throw Error('synthetic-private-marker');});bad.options.createPool=()=>assert.fail('must not construct pool');
  assert.equal(await runHistoricalCli(bad.options),1);assert.deepEqual(bad.output,[]);assert.doesNotMatch(bad.errors.join(''),/synthetic-private-marker/);
});
test('configuration binds existing worker, exact clean source, aliases and approved release database', async() => {
  const url = `postgres://user:password@${historicalLedgerDatabase.resource}/preview_release_test`;
  // The database name must match the independently approved digest, so this synthetic name fails.
  const env = { RENDER: 'true', RENDER_SERVICE_ID: 'srv-d9qisaaju40c73bbago0', RENDER_GIT_COMMIT: sha, DATABASE_URL: url };
  await assert.rejects(historicalContext({ sourceSha: sha,sourceTree:tree }, env));
  for (const delta of [{ RENDER: 'false' }, { RENDER_SERVICE_ID: 'production' }, { RENDER_GIT_COMMIT: 'a'.repeat(40) },
    { PREVIEW_BRANCH: 'main' }, { PREVIEW_REPOSITORY: 'other/repo' }, { PGPORT: '6432' }, { POSTGRES_URL: 'different' }]) {
    await assert.rejects(historicalContext({ sourceSha: sha,sourceTree:tree }, { ...env, ...delta }));
  }
});
test('complete context succeeds with controlled test policy, and guarded CLI acquires only afterward', async () => {
  const policy = { resource: historicalLedgerDatabase.resource,
    nameDigest: createHash('sha256').update('isolated_ledger_fixture').digest('hex') };
  const url = `postgres://user:password@${policy.resource}/isolated_ledger_fixture`;
  const env = { RENDER: 'true', RENDER_SERVICE_ID: 'srv-d9qisaaju40c73bbago0', RENDER_GIT_COMMIT: sha,
    DATABASE_URL: url, POSTGRES_URL: url };
  const inspections = [];
  const inspect=async(role,expected,original)=>{
    assert.equal(role,'historical');assert.equal(original,env);inspections.push(expected);
    return {sourceSha:sha,sourceTree:tree};
  };
  const context = await historicalContext({ sourceSha: sha,sourceTree:tree }, env, policy,inspect);
  assert.equal(context.databaseDigest, policy.nameDigest);
  assert.equal(context.connectionString, url);
  assert.equal(inspections.length,1);assert.equal(inspections[0].sourceSha,sha);assert.equal(inspections[0].sourceTree,tree);
  await assert.rejects(historicalContext({sourceSha:sha,sourceTree:tree},env,policy,async()=>({sourceSha:'a'.repeat(40),sourceTree:tree})));
  await assert.rejects(historicalContext({sourceSha:sha,sourceTree:tree},env,policy,async()=>{throw Error('dirty checkout');}));
  const f = fixture(); let guardPassed = false;
  f.options.env = env;
  f.options.loadContext = async(args, values) => {
    const result = await historicalContext(args, values, policy,inspect); guardPassed = true; return result;
  };
  f.options.createPool = () => { assert.equal(guardPassed, true); return { on() {}, end: async () => {} }; };
  assert.equal(await runHistoricalCli(f.options), 0);
  // The same URL is rejected at the unchanged actual CLI policy boundary.
  await assert.rejects(historicalContext({ sourceSha: sha,sourceTree:tree }, env));
});
test('snapshot enforces read-only and identity before reading facts and rolls back before projection', async () => {
  const calls = [];
  const client = { query: async ({ text, values }) => {
    calls.push(text);
    if (text.includes('transaction_timestamp')) return { rows: [{ captured_at: time }] };
    if (text.includes('AS database_digest')) return { rows: [{ database_digest: 'digest', read_only: 'on' }] };
    if (text.includes('FROM preview_release_action')) return { rows: [] };
    if (text.includes('FROM preview_release ')) { assert.deepEqual(values, [[sha]]); return { rows: [record] }; }
    return { rows: [] };
  }, release: destroy => calls.push({ release: destroy }) };
  const result = await readHistoricalLedgerReport({ connect: async () => client }, [sha], 'digest');
  assert.equal(calls[0], 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.deepEqual(calls.slice(-2), ['ROLLBACK', { release: false }]);
  assert.equal(result.sources[0].recordedRelease.state, 'DELIVERING');
  assert.equal(result.independentDeliveryVerification, 'NOT_COLLECTED');
});
test('wrong database or writable identity fails before any release query', async () => {
  for (const identity of [{ database_digest: 'wrong', read_only: 'on' }, { database_digest: 'digest', read_only: 'off' }]) {
    const calls = []; const client = { query: async ({ text }) => { calls.push(text);
      return { rows: text.includes('transaction_timestamp') ? [{ captured_at: time }] : [identity] };
    }, release() {} };
    await assert.rejects(() => readHistoricalLedgerReport({ connect: async () => client }, [sha], 'digest'));
    assert.ok(!calls.some(text => text.includes('FROM preview_release')));
    assert.equal(calls.at(-1), 'ROLLBACK');
  }
});
test('CLI closes pool before output and pins implicit database port', async () => {
  const f = fixture(); assert.equal(await runHistoricalCli(f.options), 0);
  assert.equal(new URL(f.calls[0][1].connectionString).port, '5432');
  assert.deepEqual(f.calls.slice(-2), [['cleanup'], ['output']]);
  assert.equal(JSON.parse(f.output[0]).executingSource, sha);
  assert.equal(JSON.parse(f.output[0]).executingTree,tree);
});
for (const failure of ['read', 'cleanup']) test(`${failure} failure redacts details and emits no success`, async () => {
  const f = fixture(failure); assert.equal(await runHistoricalCli(f.options), 1);
  assert.deepEqual(f.output, []); assert.equal(f.errors.length, 1); assert.doesNotMatch(f.errors[0], /private/);
});
test('cleanup and output deadlines fail closed; raw Writable errors are handled', async () => {
  const f = fixture(); delete f.options.cleanup;
  f.options.createPool = () => ({ on() {}, end: () => new Promise(() => {}) });
  f.options.cleanupTimeoutMs = 10;
  assert.equal(await runHistoricalCli(f.options), 1); assert.deepEqual(f.output, []);
  for (const output of [{ write() {} }, new Writable({ write(_text, _enc, callback) { callback(Error('private stream')); } })]) {
    const g = fixture(); g.options.stdout = output; g.options.outputTimeoutMs = 10;
    assert.equal(await runHistoricalCli(g.options), 1); assert.doesNotMatch(g.errors.join(''), /private/);
  }
});
test('dedicated watchdog bounds stalls and suppresses late success', async () => {
  let expire, finish, lateWrite, cancelled = false; const output = [], errors = [];
  const pending = runHistoricalProcess({ run: async ({ stdout }) => {
    lateWrite = () => stdout.write('late', () => {}); await new Promise(resolve => { finish = resolve; }); return 0;
  }, schedule: callback => { expire = callback; return () => { cancelled = true; }; },
  stdout: { write: text => output.push(text) }, stderr: { write: text => errors.push(text) } });
  await new Promise(resolve => setImmediate(resolve)); expire(); assert.equal(await pending, 1);
  lateWrite(); finish(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(output, []); assert.equal(errors.length, 1); assert.equal(cancelled, true);
});
test('importing CLI and rejecting invalid arguments never load the database driver', () => {
  const moduleUrl = JSON.stringify(new URL('./historical-report-cli.mjs', import.meta.url).href);
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict'; import {createRequire} from 'node:module';
    const require=createRequire(${moduleUrl});
    const {runHistoricalCli}=await import(${moduleUrl});
    assert.equal(Boolean(require.cache[require.resolve('pg')]),false);
    assert.equal(await runHistoricalCli({argv:['--invalid'],env:{},stderr:{write(){}}}),1);
    assert.equal(Boolean(require.cache[require.resolve('pg')]),false);
  `],
    { encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
  assert.equal(result.status, 0, result.stderr); assert.equal(result.stdout, ''); assert.equal(result.stderr, '');
});
