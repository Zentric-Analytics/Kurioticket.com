import test from 'node:test';
import assert from 'node:assert/strict';
import {flightBatchTarget} from './flight-cache-batch-target.mjs';
const safe={CI:'true',GITHUB_ACTIONS:'true',FLIGHT_BATCH_TEST_DATABASE_URL:'postgresql://postgres:postgres@127.0.0.1:5432/kurioticket_schema_restore_test'};
test('batch experiment permits only the existing restored isolated database',()=>assert.equal(flightBatchTarget(safe),safe.FLIGHT_BATCH_TEST_DATABASE_URL));
for(const url of ['', 'postgresql://postgres:postgres@localhost:5432/kurioticket_schema_restore_test','postgresql://postgres:postgres@127.0.0.1:5432/kurioticket_schema_test','postgresql://postgres:postgres@127.0.0.1:5433/kurioticket_schema_restore_test',safe.FLIGHT_BATCH_TEST_DATABASE_URL+'?host=example.invalid',safe.FLIGHT_BATCH_TEST_DATABASE_URL+'#fragment','postgresql://example.invalid/live'])
  test(`reject unsupported batch destination ${url}`,()=>assert.throws(()=>flightBatchTarget({...safe,FLIGHT_BATCH_TEST_DATABASE_URL:url})));
for(const key of ['CI','GITHUB_ACTIONS']) test(`reject non-CI ${key}`,()=>assert.throws(()=>flightBatchTarget({...safe,[key]:'false'})));
test('rejected connection strings never appear in assertion diagnostics',()=>{
  const marker='synthetic_DO_NOT_ECHO';
  assert.throws(()=>flightBatchTarget({...safe,FLIGHT_BATCH_TEST_DATABASE_URL:`postgresql://owner:${marker}@example.invalid/live`}),error=>{
    assert.doesNotMatch(String(error),new RegExp(marker));
    assert.doesNotMatch(JSON.stringify(error),new RegExp(marker));
    return true;
  });
});
