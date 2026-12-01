import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { recoveryTargets, runRecovery, verifyHistory, verifyRecovered } from './full-schema-recovery.mjs';

const safe = { CI:'true', GITHUB_ACTIONS:'true', POSTGRES_TEST_CONTAINER:'a'.repeat(64), RUNNER_TEMP:tmpdir() };
test('only fixed distinct disposable source/restore URLs can be constructed',()=>{
  const target=recoveryTargets(safe);
  assert.notEqual(target.source,target.restored);
  assert.equal(target.sourceUrl,'postgresql://postgres:postgres@127.0.0.1:5432/kurioticket_schema_test');
  assert.equal(target.restoreUrl,'postgresql://postgres:postgres@127.0.0.1:5432/kurioticket_schema_restore_test');
});
for(const [key,value] of [['CI','false'],['GITHUB_ACTIONS','false'],['POSTGRES_TEST_CONTAINER','postgres'],['POSTGRES_TEST_CONTAINER','a'.repeat(64)+' --evil'],['RUNNER_TEMP','relative']]) {
  test(`reject ${key} before any process or connection`,()=>{
    let calls=0;
    assert.throws(()=>runRecovery({...safe,[key]:value},()=>{calls++;throw Error('must not execute');}));
    assert.equal(calls,0);
  });
}
for(const key of ['DATABASE_URL','POSTGRES_URL','POSTGRES_PRISMA_URL','POSTGRES_URL_NON_POOLING']) {
  for(const value of ['postgresql://example.invalid/live','postgresql://localhost:5432/kurioticket_schema_test','postgresql://127.0.0.1:5433/kurioticket_schema_test','postgresql://127.0.0.1:5432/kurioticket_schema_test?host=example.invalid','postgresql://127.0.0.1:5432/kurioticket_schema_test#fragment']) {
    test(`reject inherited ${key} target before any command: ${value}`,()=>{
      let calls=0;
      assert.throws(()=>runRecovery({...safe,[key]:value},()=>{calls++;throw Error('must not execute');}));
      assert.equal(calls,0);
    });
  }
}
const row={id:'synthetic-id',migration_name:'20350101000000_test',checksum:'a'.repeat(64),started_at:'2035-01-01T00:00:00.123456+00:00',finished_at:'2035-01-01T00:00:01.123456+00:00',rolled_back_at:null,logs:null,applied_steps_count:1};
const history=JSON.stringify([row]),expected=[[row.migration_name,row.checksum]];
test('history must match checked-out names/checksums and completed state',()=>{
  assert.equal(verifyHistory(history,expected)[0].started_at,row.started_at);
  for(const bad of [[],[{...row,finished_at:null}],[{...row,rolled_back_at:'2035-01-02'}],[{...row,checksum:'b'.repeat(64)}],[{...row,migration_name:'other'}]])
    assert.throws(()=>verifyHistory(JSON.stringify(bad),expected));
});
test('schema comparison retains constraints, indexes, functions and all directive bytes',()=>{
  const schema='\\restrict samekey\nCREATE TABLE x(id integer PRIMARY KEY);\nCREATE INDEX ix ON x(id);\nCREATE FUNCTION f() RETURNS text AS $$\\restrict literal$$ LANGUAGE sql;\n\\unrestrict samekey\n';
  verifyRecovered(schema,schema,history,history);
  for(const after of [schema.replace('PRIMARY KEY',''),schema.replace('CREATE INDEX ix ON x(id);',''),schema.replace('literal','changed'),schema.replace('samekey','otherkey')])
    assert.throws(()=>verifyRecovered(schema,after,history,history));
  for(const key of Object.keys(row))
    assert.throws(()=>verifyRecovered(schema,schema,history,JSON.stringify([{...row,[key]:String(row[key])+'changed'}])));
});
