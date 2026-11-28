import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import readline from 'node:readline';
import { createJiti } from 'jiti';
import ts from 'typescript';
import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = process.env.DATABASE_URL;
const target = new URL(connectionString);
assert.equal(target.protocol, 'postgresql:');
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.pathname, '/kurioticket_activity_qa_bench_v2');
const source = createJiti(path.resolve('package.json'), { alias: { '@': path.resolve('src') } });
const { PrismaClient } = source(path.resolve('src/generated/prisma/client.ts'));
const { parseActivityFilters } = source(path.resolve('src/lib/adminIdentityActivity.ts'));
const { parseHistoryDirectoryQuery } = source(path.resolve('src/lib/adminHistoryDirectory.ts'));
const { parsePageHistoryQuery } = source(path.resolve('src/lib/adminPageHistory.ts'));
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }), log: [{ emit: 'event', level: 'query' }] });
const auditAuthorized = async () => true;
let queries = [];
prisma.$on('query', event => {
  if (!/^(BEGIN|COMMIT|ROLLBACK|SET TRANSACTION)/i.test(event.query)) queries.push(event);
});
const fingerprint = value => createHash('sha256').update(value).digest('hex').slice(0, 16);

// Bypass only Next's server-only import marker and inject the disposable DB and
// synthetic authorization result. Query construction and projections stay real.
function loadService(file, boundaries = {}) {
  const filename = path.resolve(file);
  const output = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', output)(id => {
    if (id === 'server-only') return {};
    if (id === '@/lib/prisma') return { getOptionalPrisma: () => prisma };
    if (Object.hasOwn(boundaries, id)) return boundaries[id];
    if (id.startsWith('@/')) return source(path.resolve('src', id.slice(2) + '.ts'));
    if (id.startsWith('.')) return source(path.resolve(path.dirname(filename), id + '.ts'));
    return source(id);
  }, loaded, loaded.exports);
  return loaded.exports;
}
const identityService = loadService('src/services/adminIdentityActivityService.ts');
const { loadAdminIdentityActivity } = identityService;
const { loadAdminUnifiedActivity } = loadService('src/services/adminUnifiedActivityService.ts', {
  '@/services/adminIdentityActivityService': identityService,
  '@/services/adminAuditReadService': { canReadAdminAudit: auditAuthorized },
});
const { loadAdminHistoryDirectory } = loadService('src/services/adminHistoryDirectoryService.ts');
const now = new Date('2026-11-27T20:00:00.000Z');
const actor = 'qa-v2-user-0';
const all = parseActivityFilters({ tab: 'all', to: now.toISOString() });
const customer = parseActivityFilters({ tab: 'all', interface: 'customer', to: now.toISOString() });
const admin = parseActivityFilters({ tab: 'all', interface: 'admin', to: now.toISOString() });
const firstDirectory = parseHistoryDirectoryQuery('pages', { range: 'all' });
const nextDesktopDirectory = parseHistoryDirectoryQuery('pages', { range: 'all', platform: 'desktop', page: '2' });
assert.ok(all.ok && customer.ok && admin.ok && firstDirectory.ok && nextDesktopDirectory.ok);

function assertTimeline(result) {
  assert.ok(result.status === 'ok' && result.data.events.length === 20);
  return { events: result.data.events.map(row => row.id), summary: result.data.summary, next: result.data.nextCursor };
}
function directory(query, total) {
  return async () => {
    const result = await loadAdminHistoryDirectory('pages', query, now);
    assert.ok(result.status === 'ok' && result.rows.length === 20);
    if (total !== undefined) assert.equal(result.total, total);
    return result;
  };
}
function pages(page) {
  const parsed = parsePageHistoryQuery({ range: 'all', to: now.toISOString(), page: String(page) }, now);
  assert.ok(parsed.ok);
  return async () => assertTimeline(await loadAdminIdentityActivity('user', actor, parsed.query.filters, undefined, 'page', {
    page, platform: parsed.query.platform,
  }));
}
try {
  const first = assertTimeline(await loadAdminUnifiedActivity('user', actor, all.filters, undefined, now));
  assert.ok(first.next);
  const tasks = {
    directory_first: directory(firstDirectory.query, 254),
    directory_desktop_next: directory(nextDesktopDirectory.query),
    all_first: async () => assertTimeline(await loadAdminUnifiedActivity('user', actor, all.filters, undefined, now)),
    all_next: async () => assertTimeline(await loadAdminUnifiedActivity('user', actor, all.filters, first.next, now)),
    all_customer: async () => assertTimeline(await loadAdminUnifiedActivity('user', actor, customer.filters, undefined, now)),
    all_admin: async () => assertTimeline(await loadAdminUnifiedActivity('user', actor, admin.filters, undefined, now)),
    pages_offset_80: pages(5),
    pages_offset_6000: pages(301),
  };
  const explainFile = process.env.ACTIVITY_BENCH_PLANS;
  const statements = new Map();
  const input = readline.createInterface({ input: process.stdin });
  console.log(JSON.stringify({ benchmarkWorker: true, ready: true }));
  for await (const task of input) {
    if (task === 'close') break;
    assert.ok(Object.hasOwn(tasks, task), task);
    queries = [];
    const started = performance.now();
    const received = await tasks[task]();
    const elapsed = performance.now() - started;
    console.log(JSON.stringify({ benchmarkWorker: true, task, elapsed, statements: queries.length, result: fingerprint(JSON.stringify(received)) }));
    if (explainFile) {
      for (const statement of queries) statements.set(`${task}:${fingerprint(statement.query)}`, statement);
    }
  }
  if (explainFile) {
    const db = new Client({ connectionString });
    const captured = {};
    await db.connect();
    try {
      await db.query("SET statement_timeout='15s'");
      for (const [key, statement] of statements) {
        if (!/^\s*(SELECT|WITH)\b/i.test(statement.query)) continue;
        try {
          const params = JSON.parse(statement.params);
          const result = await db.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement.query}`, params);
          captured[key] = { ...statement, plan: result.rows[0]['QUERY PLAN'] };
        } catch (error) {
          captured[key] = { ...statement, planningError: String(error) };
        }
      }
    } finally { await db.end(); }
    writeFileSync(explainFile, JSON.stringify(captured, null, 2));
  }
} finally {
  await prisma.$disconnect();
}
