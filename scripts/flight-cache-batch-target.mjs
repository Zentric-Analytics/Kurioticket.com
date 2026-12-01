import assert from 'node:assert/strict';
export function flightBatchTarget(env) {
  assert.equal(env.CI, 'true');
  assert.equal(env.GITHUB_ACTIONS, 'true');
  const expected = 'postgresql://postgres:postgres@127.0.0.1:5432/kurioticket_schema_restore_test';
  assert.ok(env.FLIGHT_BATCH_TEST_DATABASE_URL === expected, 'Only the restored disposable PostgreSQL18 test database is permitted');
  return expected;
}
