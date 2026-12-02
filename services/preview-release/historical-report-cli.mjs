import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { PREVIEW_IDENTITY } from './config.mjs';
import { collectHistoricalReleases, historicalSources, projectHistoricalReleases } from './historical-release-report.mjs';
import { validateCatalogDatabaseUrl } from '../../scripts/lib/staging-catalog-context.mjs';
import { writeDiagnosticOutput } from '../../scripts/lib/diagnostic-output.mjs';
import {verifyStagingDiagnosticSource} from '../../scripts/lib/private-git-staging-source.mjs';
import {stagingSourceFailureCategory,stagingSourceFailurePhase} from '../../scripts/lib/private-git-source-failure.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const historicalLedgerDatabase = Object.freeze({ resource: 'dpg-d9qifcbm8hqs738hg570-a',
  nameDigest: '20607070d50bf518ddf443e1c5ceefa9b3c87305fa93b5f51e02836e85cd54bb' });
export function parseHistoricalArguments(argv) {
  assert.ok(Array.isArray(argv) && argv.every(value => typeof value === 'string'));
  const sources = []; let staging = false, sourceSha, sourceTree, check = false;
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (key === '--staging') { assert.equal(staging, false); staging = true; }
    else if (key === '--check') { assert.equal(check, false); check = true; }
    else if (key === '--source') sources.push(argv[++index]);
    else if (key === '--expected-source') { assert.equal(sourceSha, undefined); sourceSha = argv[++index]; }
    else if (key === '--expected-tree') { assert.equal(sourceTree, undefined); sourceTree = argv[++index]; }
    else throw new Error('Unsupported historical diagnostic argument.');
  }
  assert.equal(staging, true); assert.match(sourceSha ?? '', /^[0-9a-f]{40}$/);assert.match(sourceTree??'',/^[0-9a-f]{40}$/);
  return { sourceSha, sourceTree, sources: historicalSources(sources), check };
}
// A controlled policy parameter supports pure isolated tests; CLI arguments and
// environment cannot replace the fixed default resource policy.
export async function historicalContext(args, env, policy = historicalLedgerDatabase,verifySource=verifyStagingDiagnosticSource) {
  assert.equal(env.RENDER, 'true'); assert.notEqual(env.GITHUB_ACTIONS, 'true');
  assert.equal(env.RENDER_SERVICE_ID, PREVIEW_IDENTITY.renderWorkerServiceId);
  assert.equal(env.RENDER_GIT_COMMIT, args.sourceSha);
  assert.equal(env.PREVIEW_REPOSITORY || PREVIEW_IDENTITY.repository, PREVIEW_IDENTITY.repository);
  assert.equal(env.PREVIEW_BRANCH || 'dev', 'dev');
  if (env.PGPORT?.trim()) assert.equal(env.PGPORT.trim(), '5432');
  const urls = ['DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'POSTGRES_URL_NON_POOLING']
    .map(key => env[key]?.trim()).filter(Boolean);
  assert.ok(urls.length > 0 && new Set(urls).size === 1);
  const connectionString = validateCatalogDatabaseUrl(urls[0], policy);
  assert.match(args.sourceTree??'',/^[0-9a-f]{40}$/);
  const verified=await verifySource('historical',{root,sourceSha:args.sourceSha,sourceTree:args.sourceTree},env);
  assert.equal(verified.sourceSha,args.sourceSha);assert.equal(verified.sourceTree,args.sourceTree);
  return { sourceSha: verified.sourceSha,sourceTree:verified.sourceTree,connectionString, databaseDigest: policy.nameDigest };
}
async function closePool(pool, milliseconds) {
  let timer;
  try { await Promise.race([Promise.resolve().then(() => pool.end()), new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Historical diagnostic cleanup expired.')), milliseconds);
  })]); } finally { clearTimeout(timer); }
}
export async function readHistoricalLedgerReport(pool, sources, databaseDigest, snapshotOptions) {
  // This shared snapshot module transitively imports pg. Keep it behind the
  // actual CLI's context checks, just like the direct driver import below.
  const { withReadOnlyLedgerSnapshot } = await import('./read-only-decision-trace.mjs');
  const captured = await withReadOnlyLedgerSnapshot(pool, async scope => {
    const identity = await scope.query(`SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.current_database(), 'UTF8')), 'hex') AS database_digest,
      pg_catalog.current_setting('transaction_read_only') AS read_only`);
    assert.equal(identity.rows?.length, 1);
    assert.equal(identity.rows[0].database_digest, databaseDigest);
    assert.equal(identity.rows[0].read_only, 'on');
    return collectHistoricalReleases(scope, sources);
  }, snapshotOptions);
  return projectHistoricalReleases({ ...captured.value, capturedAt: captured.capturedAt });
}
/** Only this explicitly invoked diagnostic owns its pool and process lifetime. */
export async function runHistoricalCli({ argv = process.argv.slice(2), env = process.env,
  loadContext = historicalContext, loadPg = () => import('pg'), createPool,
  readReport = readHistoricalLedgerReport, cleanup = closePool, cleanupTimeoutMs = 3000,
  outputTimeoutMs = 3000, stdout = process.stdout, stderr = process.stderr,
} = {}) {
  let pool, idleFailure = false, result, contextLoaded = false;
  try {
    for (const value of [cleanupTimeoutMs, outputTimeoutMs]) assert.ok(Number.isSafeInteger(value) && value > 0 && value <= 3000);
    const args = parseHistoricalArguments(argv);
    const context = await loadContext(args, env);
    contextLoaded = true;
    if (args.check) result = { event: 'PREVIEW_HISTORICAL_LEDGER_READY', sourceSha: context.sourceSha,sourceTree:context.sourceTree,
      databaseResource: historicalLedgerDatabase.resource, sources: args.sources, databaseConnectionOpened: false };
    else {
      const pg = createPool ? null : await loadPg();
      const url = new URL(context.connectionString); url.port = '5432';
      const options = { connectionString: url.href, max: 1, connectionTimeoutMillis: 3000, query_timeout: 3500 };
      pool = createPool ? createPool(options) : new pg.default.Pool(options);
      pool.on('error', () => { idleFailure = true; });
      result = await readReport(pool, args.sources, context.databaseDigest);
      const owned = pool; pool = null; await cleanup(owned, cleanupTimeoutMs);
      assert.equal(idleFailure, false);
      result = { ...result, executingSource: context.sourceSha,executingTree:context.sourceTree };
    }
    await writeDiagnosticOutput(stdout, `${JSON.stringify(result)}\n`, { milliseconds: outputTimeoutMs });
    return 0;
  } catch (error) {
    if (pool) { try { await cleanup(pool, cleanupTimeoutMs); } catch { /* No success on uncertain cleanup. */ } }
    stderr.write('Preview historical ledger report failed; no successful report was confirmed.\n');
    const category = contextLoaded ? undefined : stagingSourceFailureCategory(error);
    if (category !== undefined) stderr.write(`PREVIEW_SOURCE_GUARD_REASON ${category}\n`);
    const phase=contextLoaded?undefined:stagingSourceFailurePhase(error);
    if (phase !== undefined) stderr.write(`PREVIEW_SOURCE_GUARD_PHASE ${phase}\n`);
    return 1;
  }
}
export async function runHistoricalProcess({ run = runHistoricalCli, stdout = process.stdout, stderr = process.stderr,
  schedule = (callback, milliseconds) => { const timer = setTimeout(callback, milliseconds); return () => clearTimeout(timer); },
} = {}) {
  let expired = false, cancel;
  try { return await Promise.race([
    Promise.resolve().then(() => run({ stdout: {
      write(text, callback) { if (expired) { callback?.(new Error('Diagnostic expired.')); return false; } return stdout.write(text, callback); },
      on: (...args) => stdout.on?.(...args), removeListener: (...args) => stdout.removeListener?.(...args),
    }, stderr: { write: text => { if (!expired) stderr.write(text); } } })),
    new Promise(resolve => { cancel = schedule(() => {
      expired = true; stderr.write('Preview historical ledger report deadline exceeded.\n'); resolve(1);
    }, 20000); }),
  ]); } catch {
    expired = true; stderr.write('Preview historical ledger report failed.\n'); return 1;
  } finally { cancel?.(); }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const status = await runHistoricalProcess();
  if (status !== 0) process.exit(1);
}
