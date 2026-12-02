import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { catalogTargets } from './catalog-manifest.integration.mjs';
import { boundedCatalogBatch, catalogBudgetCommands, catalogBudgetAttestation, parseBoundedCatalog } from './lib/catalog-query-bounds.mjs';

function finalSelect(result) {
  assert.ok(Array.isArray(result) && result.length === 3, 'Two SET results and one SELECT required');
  assert.deepEqual(result.map(row => row.command), ['SET', 'SET', 'SELECT']);
  assert.equal(result[2].rows.length, 1);
  return result[2].rows[0];
}
export async function verifyCatalogBounds(env = process.env, execute = execFileSync, createClient = async config => {
  const { default: pg } = await import('pg');
  return new pg.Client(config);
}) {
  const target = catalogTargets(env); // Reject live/inherited targets before a process or connection.
  const image = execute('docker', ['inspect', '--format', '{{.Config.Image}}', target.container],
    { encoding: 'utf8', timeout: 10000, maxBuffer: 1024 }).trim();
  assert.equal(image, 'postgres:18-alpine');
  const connectionString = `postgresql://postgres:postgres@127.0.0.1:5432/${target.mutation}`;
  const client = await createClient({ connectionString, connectionTimeoutMillis: 3000, query_timeout: 3000 });
  const holder = await createClient({ connectionString, connectionTimeoutMillis: 3000, query_timeout: 3000 });
  const settings = async () => (await client.query(catalogBudgetAttestation)).rows[0];
  let controls = 0;
  let stage = 'connect';
  try {
    await client.connect(); await holder.connect();
    const before = await settings();
    stage = 'budget-and-readonly-attestation';
    await client.query('BEGIN READ ONLY');
    const attested = finalSelect(await client.query(`${catalogBudgetCommands}\n${catalogBudgetAttestation}`));
    assert.deepEqual(attested, { read_only: 'on', statement_timeout: '2s', lock_timeout: '500ms' });
    const captured = finalSelect(await client.query(boundedCatalogBatch));
    assert.ok(parseBoundedCatalog(JSON.stringify(captured.bounded_catalog)).manifest.classes.columns.count > 0);
    await client.query('ROLLBACK'); assert.deepEqual(await settings(), before); controls++;

    stage = 'statement-cancellation';
    await client.query('BEGIN READ ONLY');
    await assert.rejects(client.query("SET LOCAL statement_timeout='50ms'; SELECT pg_catalog.pg_sleep(0.2);"),
      error => error.code === '57014', 'Server must cancel the isolated sleeping statement');
    await client.query('ROLLBACK'); assert.deepEqual(await settings(), before); controls++;

    stage = 'lock-cancellation';
    await holder.query('BEGIN');
    await holder.query(`${catalogBudgetCommands}\nLOCK TABLE public.__catalog_probe IN ACCESS EXCLUSIVE MODE;`);
    try {
      await client.query('BEGIN READ ONLY');
      await assert.rejects(client.query("SET LOCAL statement_timeout='2000ms'; SET LOCAL lock_timeout='50ms'; SELECT 1 FROM public.__catalog_probe LIMIT 0;"),
        error => error.code === '55P03', 'Server must cancel the isolated lock wait');
      await client.query('ROLLBACK');
    } finally { await holder.query('ROLLBACK'); }
    assert.deepEqual(await settings(), before); controls++;

    stage = 'readonly-enforcement';
    await client.query('BEGIN READ ONLY');
    await assert.rejects(client.query(`${catalogBudgetCommands}\nCREATE TABLE public.__catalog_bounds_forbidden (id integer);`),
      error => error.code === '25006', 'Read-only protection must remain active');
    await client.query('ROLLBACK'); assert.deepEqual(await settings(), before); controls++;

    // Fixed synthetic schema growth only, rolled back on the disposable clone.
    // No application rows, large live queries, persistent settings or repair.
    for (const [tables, expected] of [[13, 'byte-limit'], [20, 'record-limit']]) {
      stage = expected;
      await client.query('BEGIN');
      try {
        await client.query(catalogBudgetCommands);
        const columns = Array.from({ length: 1000 }, (_, index) => `c${index} text`).join(',');
        for (let index = 0; index < tables; index++)
          await client.query(`CREATE TABLE public.__catalog_bounds_${index} (${columns});`);
        const row = finalSelect(await client.query(boundedCatalogBatch));
        assert.deepEqual(row.bounded_catalog, { error: expected });
        assert.throws(() => parseBoundedCatalog(JSON.stringify(row.bounded_catalog)));
      } finally { await client.query('ROLLBACK'); }
      assert.deepEqual(await settings(), before); controls++;
    }
    assert.equal(controls, 6);
    console.info(JSON.stringify({ event: 'isolated-catalog-bounds', controls,
      statementTimeoutMs: 2000, lockTimeoutMs: 500, statementCancellation: true, lockCancellation: true,
      readOnlyPreserved: true, settingsRestored: true, byteOverflowRejected: true, recordOverflowRejected: true,
      scope: 'Fixed disposable PostgreSQL18 and node-postgres simple-query protocol only; no live connector capability or collection acceptance.' }));
  } catch (error) {
    console.error(JSON.stringify({ event: 'isolated-catalog-bounds-failure', stage, controls,
      code: typeof error.code === 'string' && /^[A-Z0-9]{5}$/.test(error.code) ? error.code : null }));
    throw new Error('Isolated catalog bounds control failed');
  } finally { await Promise.allSettled([client.end(), holder.end()]); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await verifyCatalogBounds(); }
  catch { console.error('Isolated catalog bounds failed; live collection remains unavailable.'); process.exitCode = 1; }
}
