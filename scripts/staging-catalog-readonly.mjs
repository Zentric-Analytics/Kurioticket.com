import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { parseCatalogArguments, resolveCatalogContext } from './lib/staging-catalog-context.mjs';
import { boundedCatalogSelect, parseBoundedCatalog, catalogMaximumEnvelopeBytes } from './lib/catalog-query-bounds.mjs';
import { catalogExtractorDigest } from './lib/catalog-query.mjs';
import { writeDiagnosticOutput } from './lib/diagnostic-output.mjs';
import { stagingSourceFailureCategory, stagingSourceFailurePhase } from './lib/private-git-source-failure.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const identitySql = `SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.current_database(), 'UTF8')), 'hex') AS database_digest,
  pg_catalog.current_setting('transaction_read_only') AS read_only,
  pg_catalog.current_setting('server_version_num') AS server_version_num,
  pg_catalog.current_setting('transaction_timeout') AS transaction_timeout,
  pg_catalog.current_setting('idle_in_transaction_session_timeout') AS idle_timeout,
  EXISTS (SELECT 1 FROM public._prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL) AS unfinished_migration;`;
function oneRow(result) {
  assert.ok(result && !Array.isArray(result) && result.command === 'SELECT' && result.rows?.length === 1);
  return result.rows[0];
}
export function catalogClientConfig(context) {
  // pg parses connectionString after ordinary options, including an undefined
  // URL port. Make the already validated default explicit in that URL itself.
  const url = new URL(context.connectionString);
  url.port = '5432';
  return { connectionString: url.href, port: 5432, connectionTimeoutMillis: 3000, query_timeout: 3000 };
}
/** No side effects on import; only explicit CLI invocation uses process exit. */
export async function runCatalogCli({ argv = process.argv.slice(2), env = process.env,
  execute = (program, args) => execFileSync(program, args, { cwd: root, encoding: 'utf8', maxBuffer: 65536, timeout: 2000 }),
  loadContext = resolveCatalogContext,
  loadPg = () => import('pg'), createClient,
  stdout = process.stdout, stderr = process.stderr,
  schedule = (callback, delay) => { const timer = setTimeout(callback, delay); return () => clearTimeout(timer); },
} = {}) {
  let client, transaction = false, failed = false, idleFailure = false, response;
  let stage = 'CATALOG_GUARD_FAILED', sourceFailureCategory, sourceFailurePhase;
  const within = async (task, milliseconds) => {
    let cancel;
    try {
      return await Promise.race([Promise.resolve().then(task), new Promise((_, reject) => {
        cancel = schedule(() => reject(new Error('Bounded operation expired')), milliseconds);
      })]);
    } finally { cancel?.(); }
  };
  const writeOutput = text => writeDiagnosticOutput(stdout, text, { schedule });
  try {
    const args = parseCatalogArguments(argv);
    const context = await loadContext(args, env, execute);
    // Existing dependency only; no download/install, and no import until guards.
    stage = 'CATALOG_DEPENDENCY_FAILED';
    const pg = createClient ? null : await within(loadPg, 2500);
    if (!createClient) assert.equal(typeof pg?.default?.Client, 'function');
    if (args.check) {
      stage = 'CATALOG_OUTPUT_FAILED';
      await writeOutput(`${JSON.stringify({ status: 'READY', mode: context.mode, sourceSha: context.sourceSha,
        sourceTree: context.sourceTree, databaseResource: context.resource, extractorDigest: catalogExtractorDigest })}\n`);
      return 0;
    }
    stage = 'CATALOG_CONNECTION_FAILED';
    const configuration = catalogClientConfig(context);
    client = createClient ? createClient(configuration) : new pg.default.Client(configuration);
    client.on('error', () => { idleFailure = true; });
    await within(() => client.connect(), 3500);
    const query = sql => within(() => client.query(sql), 3500);
    stage = 'CATALOG_TRANSACTION_FAILED';
    // Separate commands on this one owned connection. No prepared batch trick.
    await query('BEGIN READ ONLY'); transaction = true;
    await query("SET LOCAL statement_timeout = '2000ms'");
    await query("SET LOCAL lock_timeout = '500ms'");
    await query("SET LOCAL transaction_timeout = '10000ms'");
    await query("SET LOCAL idle_in_transaction_session_timeout = '5000ms'");
    stage = 'CATALOG_IDENTITY_FAILED';
    const identity = oneRow(await query(identitySql));
    assert.deepEqual(Object.keys(identity).sort(), ['database_digest', 'idle_timeout', 'read_only', 'server_version_num', 'transaction_timeout', 'unfinished_migration']);
    assert.equal(identity.database_digest, context.nameDigest);
    assert.equal(identity.read_only, 'on');
    assert.match(identity.server_version_num, /^18[0-9]{4}$/);
    assert.equal(identity.transaction_timeout, '10s');
    assert.equal(identity.idle_timeout, '5s');
    assert.equal(identity.unfinished_migration, false);
    stage = 'CATALOG_RESPONSE_FAILED';
    const row = oneRow(await query(boundedCatalogSelect));
    assert.deepEqual(Object.keys(row), ['bounded_catalog']);
    const captured = parseBoundedCatalog(JSON.stringify(row.bounded_catalog));
    response = { version: 1, mode: context.mode, sourceSha: context.sourceSha, sourceTree: context.sourceTree,
      databaseResource: context.resource, extractorDigest: catalogExtractorDigest, unfinishedMigrationObserved: false,
      transactionTimeoutMs: 10000, idleTransactionTimeoutMs: 5000,
      ...captured };
    assert.ok(Buffer.byteLength(JSON.stringify(response), 'utf8') <= catalogMaximumEnvelopeBytes + 1024);
  } catch (error) {
    failed = true;
    if (stage === 'CATALOG_GUARD_FAILED') {
      sourceFailureCategory = stagingSourceFailureCategory(error);
      sourceFailurePhase = stagingSourceFailurePhase(error);
    }
  }
  finally {
    if (client) {
      if (transaction) {
        try { await within(() => client.query('ROLLBACK'), 3500); }
        catch { failed = true; stage = 'CATALOG_CLEANUP_FAILED'; }
      }
      try { await within(() => client.end(), 2500); }
      catch { failed = true; stage = 'CATALOG_CLEANUP_FAILED'; }
    }
  }
  // No success can escape before rollback/disconnect and idle-error checks.
  if (failed || idleFailure || !response) {
    stderr.write(`${idleFailure ? 'CATALOG_CONNECTION_FAILED' : stage}\n`);
    if (sourceFailureCategory !== undefined) stderr.write(`CATALOG_SOURCE_GUARD_REASON ${sourceFailureCategory}\n`);
    if (sourceFailurePhase !== undefined) stderr.write(`CATALOG_SOURCE_GUARD_PHASE ${sourceFailurePhase}\n`);
    return 1;
  }
  try { await writeOutput(`${JSON.stringify(response)}\n`); }
  catch { stderr.write('CATALOG_OUTPUT_FAILED\n'); return 1; }
  return 0;
}
export async function runCatalogProcess({ run = runCatalogCli, stdout = process.stdout, stderr = process.stderr,
  schedule = (callback, delay) => { const timer = setTimeout(callback, delay); return () => clearTimeout(timer); },
} = {}) {
  let expired = false, cancel;
  try {
    return await Promise.race([
      Promise.resolve().then(() => run({ stdout: { write: (text, callback) => {
        if (!expired) stdout.write(text, callback); else callback?.(new Error('Output deadline expired'));
      }, on: (...args) => stdout.on?.(...args), removeListener: (...args) => stdout.removeListener?.(...args) },
        stderr: { write: text => { if (!expired) stderr.write(text); } } })),
      new Promise(resolve => { cancel = schedule(() => {
        expired = true; stderr.write('CATALOG_TOTAL_DEADLINE\n'); resolve(1);
      }, 20000); }),
    ]);
  } catch {
    expired = true; stderr.write('CATALOG_PROCESS_FAILED\n'); return 1;
  } finally { cancel?.(); }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  // This dedicated process owns only its diagnostic connection. Fatal exit
  // closes that connection; never cancel any other session or service process.
  const status = await runCatalogProcess();
  if (status !== 0) process.exit(1);
}
