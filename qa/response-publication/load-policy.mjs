import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { types } from 'node:util';
import vm from 'node:vm';

const require = createRequire(import.meta.url), ts = require('typescript');
export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const baselineCommit = '2c769947a85565156969be90b4f53537a04d8731';
const policyFile = 'src/lib/productionSandboxPolicy.ts';
// Pinned unmodified policy fixture supports shallow CI checkouts. Its Git blob
// hash below binds it to the verified original, not a replacement projector.
export const baselineSource = readFileSync(resolve(root,'qa/response-publication/baseline-policy.txt'));
assert.equal(createHash('sha1').update(Buffer.from(`blob ${baselineSource.length}\0`)).update(baselineSource).digest('hex'),
  'c111bf9919ed513a77d046c3d621c4a5c00eae5c');
export const candidateSource = readFileSync(resolve(root, policyFile));

export function createPolicy({ baseline = false, sharedGlobal = {}, origin = 'https://kurioticket.com', testDuffel = false } = {}) {
  const env = { NEXT_PUBLIC_APP_URL: origin, ...(testDuffel ? { DUFFEL_API_KEY: ['duffel', 'test', 'synthetic'].join('_') } : {}) };
  function load(source, dependencies) {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(source.toString('utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, { exports, require: name => {
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected isolated dependency: ${name}`);
      return dependencies[name];
    }, process: { env }, globalThis: sharedGlobal,
    // Host intrinsics keep supported plain fixture metadata in one realm.
    // No fetch, database connection or real process environment is supplied.
    Request, Response, Headers, URL, Object, Array, JSON, Symbol, Map, Set, WeakMap });
    return exports;
  }
  const read = file => readFileSync(resolve(root, file));
  const sandbox = load(read('src/shared/presentation/sandboxInventory.ts'), {});
  const groups = load(read('src/lib/hotels/groupHotelOffers.ts'), {});
  const accounting = load(read('src/lib/hotels/hotelResultAccounting.ts'), { './groupHotelOffers': groups });
  const policy = load(baseline ? baselineSource : candidateSource, {
    'node:async_hooks': { AsyncLocalStorage }, 'node:util': { types },
    '@/lib/prisma': { getPrisma() { throw Error('Database forbidden in isolated publication test'); } },
    '@/shared/presentation/sandboxInventory': sandbox,
    '@/lib/hotels/hotelResultAccounting': accounting,
  });
  return policy;
}
