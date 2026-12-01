import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const source = 'kurioticket_schema_test';
const restored = 'kurioticket_schema_restore_test';
export function recoveryTargets(env) {
  assert.equal(env.CI, 'true', 'Only the disposable CI service is permitted');
  assert.equal(env.GITHUB_ACTIONS, 'true', 'Only the existing GitHub CI service is permitted');
  assert.match(env.POSTGRES_TEST_CONTAINER ?? '', /^[a-f0-9]{64}$/);
  assert.ok(env.RUNNER_TEMP && isAbsolute(env.RUNNER_TEMP), 'An absolute CI temporary directory is required');
  for (const key of ['DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'POSTGRES_URL_NON_POOLING'])
    assert.equal(env[key], undefined, 'Inherited database targets are forbidden');
  assert.notEqual(source, restored);
  return { source, restored, container: env.POSTGRES_TEST_CONTAINER,
    sourceUrl: `postgresql://postgres:postgres@127.0.0.1:5432/${source}`,
    restoreUrl: `postgresql://postgres:postgres@127.0.0.1:5432/${restored}` };
}

export function verifyHistory(text, expected) {
  const records = JSON.parse(text);
  assert.ok(Array.isArray(records) && records.length > 0, 'Migrated source must contain migration history');
  assert.ok(records.every(row => row.finished_at && !row.rolled_back_at), 'Source migrations must be complete');
  assert.deepEqual(records.map(row => [row.migration_name, row.checksum]), expected,
    'History must match every checked-out migration name and checksum');
  return records;
}

const digest = value => createHash('sha256').update(value).digest('hex');
export function verifyRecovered(schemaBefore, schemaAfter, historyBefore, historyAfter) {
  assert.equal(schemaAfter, schemaBefore, 'Restored schema must match every source dump byte');
  assert.equal(historyAfter, historyBefore, 'Migration history, checksums and applied state must match exactly');
}
export function runRecovery(env = process.env, execute = execFileSync) {
  const target = recoveryTargets(env); // All destination guards precede child processes.
  const command = (program, args, options = {}) => execute(program, args, {
    encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...options,
  });
  const docker = args => command('docker', args);
  const exec = args => ['exec', target.container, ...args];
  assert.equal(docker(['inspect', '--format', '{{.Config.Image}}', target.container]).trim(), 'postgres:18-alpine');
  const directory = mkdtempSync(join(resolve(env.RUNNER_TEMP), 'full-schema-recovery-'));
  const started = performance.now();
  const connection = ['--host=/var/run/postgresql', '--username=postgres'];
  const prisma = (url, operation) => command('npx', ['--no-install', 'prisma', 'migrate', operation], {
    env: { ...env, DATABASE_URL: url },
  });
  docker(exec(['createdb', ...connection, '--template=template0', target.source])); // Never reuse an existing database.
  prisma(target.sourceUrl, 'deploy');
  prisma(target.sourceUrl, 'status');
  // This per-run key makes only the two comparison dumps repeatable. These
  // plain-text dumps are compared in memory and are never executed by psql.
  const comparisonKey = randomBytes(32).toString('hex');
  const schema = database => docker(exec(['pg_dump', ...connection,
    '--schema-only', '--no-owner', '--no-privileges', `--restrict-key=${comparisonKey}`, database]));
  const migrations = database => docker(exec(['psql', ...connection, '--dbname', database,
    '--no-psqlrc', '--set=ON_ERROR_STOP=1', '--tuples-only', '--no-align', '--command',
    'SELECT jsonb_agg(to_jsonb(m) ORDER BY migration_name)::text FROM public._prisma_migrations m;'])).trim();
  const beforeSchema = schema(target.source);
  const beforeMigrations = migrations(target.source);
  const migrationDirectory = resolve('prisma/migrations');
  const expected = readdirSync(migrationDirectory, { withFileTypes: true }).filter(entry => entry.isDirectory())
    .map(entry => [entry.name, digest(readFileSync(join(migrationDirectory, entry.name, 'migration.sql')))])
    .sort(([a], [b]) => a.localeCompare(b));
  const records = verifyHistory(beforeMigrations, expected);
  const archive = command('docker', exec(['pg_dump', ...connection, '--format=custom', '--no-owner', '--no-privileges', target.source]), { encoding: 'buffer' });
  writeFileSync(join(directory, 'synthetic-migrated-schema.dump'), archive, { flag: 'wx' });
  docker(exec(['createdb', ...connection, '--template=template0', target.restored]));
  command('docker', ['exec', '-i', target.container, 'pg_restore', ...connection, '--dbname', target.restored,
    '--exit-on-error', '--no-owner', '--no-privileges'], { input: archive });
  verifyRecovered(beforeSchema, schema(target.restored), beforeMigrations, migrations(target.restored));
  prisma(target.restoreUrl, 'status');
  console.info(JSON.stringify({ event: 'isolated-full-schema-recovery', postgres: 18,
    migrationRows: records.length, sameRunSchemaDigest: digest(beforeSchema), migrationDigest: digest(beforeMigrations),
    elapsedMs: performance.now() - started,
    scope: 'Synthetic migrated schema/history only; not owner/ACL/global-role, customer-data, live PITR or production RPO/RTO verification' }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { runRecovery(); }
  catch { console.error('Isolated full-schema recovery failed; no live database targets are supported.'); process.exitCode = 1; }
}
