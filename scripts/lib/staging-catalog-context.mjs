import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { recoveryTargets } from '../full-schema-recovery.mjs';
import { catalogExtractorDigest } from './catalog-query.mjs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyStagingDiagnosticSource} from './private-git-staging-source.mjs';

const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const sourceRoot=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
export const approvedCatalogDatabase = Object.freeze({
  resource: 'dpg-dabi7k7qj5pc73a3the0-a',
  nameDigest: '090486467bf64cd0b1a0766a12b9ed7c64841de9c2a762ebfbb201655cce8de0',
});
export const databaseNameDigest = name => createHash('sha256').update(name, 'utf8').digest('hex');
export function parseCatalogArguments(argv) {
  assert.ok(Array.isArray(argv) && argv.every(value => typeof value === 'string'));
  const modes = argv.filter(value => ['--staging', '--isolated'].includes(value));
  assert.equal(modes.length, 1);
  const result = { mode: modes[0].slice(2), check: false };
  const seen = new Set();
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    assert.ok(!seen.has(key)); seen.add(key);
    if (key === modes[0]) continue;
    if (key === '--check') { result.check = true; continue; }
    assert.ok(['--expected-source', '--expected-tree', '--expected-query'].includes(key));
    const value = argv[++index];
    assert.equal(typeof value, 'string');
    result[key === '--expected-source' ? 'sourceSha' : key==='--expected-tree'?'sourceTree':'queryDigest'] = value;
  }
  assert.match(result.sourceSha ?? '', sha);
  if(result.mode==='staging'||result.sourceTree!==undefined)assert.match(result.sourceTree??'',sha);
  assert.match(result.queryDigest ?? '', digest);
  assert.equal(result.queryDigest, catalogExtractorDigest);
  return Object.freeze(result);
}
function canonicalStaging(value) {
  const url = new URL(value ?? '');
  return url.href === 'https://staging.kurioticket.com/' && !url.username && !url.password;
}
/** Pure target validator; policy parameter is for isolated tests, never CLI input. */
export function validateCatalogDatabaseUrl(value, policy = approvedCatalogDatabase) {
  const url = new URL(value);
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol));
  assert.ok(url.username && url.password && !url.hash);
  assert.ok([policy.resource, `${policy.resource}.oregon-postgres.render.com`].includes(url.hostname));
  assert.ok(!url.port || url.port === '5432');
  assert.equal(databaseNameDigest(decodeURIComponent(url.pathname.slice(1))), policy.nameDigest);
  const allowed = new Set(['sslmode', 'schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'application_name']);
  const seen = new Set();
  for (const [key] of url.searchParams) {
    assert.ok(allowed.has(key) && !seen.has(key)); seen.add(key);
  }
  // Do not rewrite TLS, credentials or other existing connection policy.
  return value;
}
/** Dependency/policy seams are isolated-test only, never CLI/environment overrides. */
export async function resolveCatalogContext(args, env, command,{
  verifySource=verifyStagingDiagnosticSource,databasePolicy=approvedCatalogDatabase,
}={}) {
  if (env.PGPORT?.trim()) assert.equal(env.PGPORT.trim(), '5432');
  let connectionString, resource, nameDigest;
  if (args.mode === 'staging') {
    assert.notEqual(env.GITHUB_ACTIONS, 'true');
    assert.equal(env.RENDER, 'true');
    assert.equal(env.RENDER_SERVICE_ID, 'srv-dabmo50jo6nc73881d60');
    assert.equal(env.TRAVEL_PROVIDER_MODE, 'staging');
    assert.ok(canonicalStaging(env.NEXT_PUBLIC_APP_URL) && canonicalStaging(env.NEXTAUTH_URL));
    assert.equal(env.RENDER_GIT_COMMIT, args.sourceSha);
    const values = ['DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'POSTGRES_URL_NON_POOLING']
      .map(name => env[name]?.trim()).filter(Boolean);
    assert.ok(values.length > 0 && new Set(values).size === 1, 'Ambiguous or missing database configuration');
    connectionString = validateCatalogDatabaseUrl(values[0],databasePolicy);
    ({ resource, nameDigest } = databasePolicy);
  } else {
    assert.equal(args.mode, 'isolated');
    const target = recoveryTargets(env);
    assert.notEqual(env.RENDER, 'true');
    assert.equal(env.GITHUB_SHA, args.sourceSha);
    assert.equal(command('docker', ['inspect', '--format', '{{.Config.Image}}', target.container]).trim(), 'postgres:18-alpine');
    connectionString = target.restoreUrl;
    resource = 'isolated-restored-postgres18';
    nameDigest = databaseNameDigest(target.restored);
  }
  let checkedOut,tree;
  if(args.mode==='staging'){
    assert.match(args.sourceTree??'',sha);
    const verified=await verifySource('catalog',{root:sourceRoot,sourceSha:args.sourceSha,sourceTree:args.sourceTree},env);
    assert.equal(verified.sourceSha,args.sourceSha);assert.equal(verified.sourceTree,args.sourceTree);
    checkedOut=verified.sourceSha;tree=verified.sourceTree;
  }else{
    // Existing disposable CI checkout is owned/writable. This path does not
    // authorize any original-index Git operation in a live Render service.
    checkedOut=command('git',['rev-parse','--verify','HEAD']).trim();assert.equal(checkedOut,args.sourceSha);
    tree=command('git',['rev-parse','--verify','HEAD^{tree}']).trim();assert.match(tree,sha);
    if(args.sourceTree!==undefined)assert.equal(tree,args.sourceTree);
    command('git',['diff','--quiet','HEAD','--','.']);
  }
  return Object.freeze({ mode: args.mode, sourceSha: checkedOut, sourceTree: tree,
    resource, nameDigest, connectionString });
}
