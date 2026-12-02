import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { recoveryTargets } from './full-schema-recovery.mjs';
import { catalogQuery, catalogExtractorDigest } from './lib/catalog-query.mjs';
import { compareCatalogManifests, validateCatalogManifest } from './lib/catalog-manifest.mjs';
import { writeExpectedCatalogArtifact } from './catalog-artifact-output.mjs';
import { boundedCatalogBatch, catalogBudgetCommands, catalogMaximumBytes, catalogMaximumEnvelopeBytes, parseBoundedCatalog } from './lib/catalog-query-bounds.mjs';

export function catalogTargets(env) {
  const target = recoveryTargets(env); // Existing disposable CI guards, before any process.
  assert.match(env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
  return { ...target, mutation: 'kurioticket_catalog_mutation_test' };
}
export function verifyCatalogs(env = process.env, execute = execFileSync) {
  const target = catalogTargets(env);
  const docker = args => execute('docker', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 60000 });
  assert.equal(docker(['inspect', '--format', '{{.Config.Image}}', target.container]).trim(), 'postgres:18-alpine');
  const connection = ['--host=/var/run/postgresql', '--username=postgres'];
  const sql = (database, statement) => docker(['exec', target.container, 'psql', ...connection,
    '--dbname', database, '--no-psqlrc', '--quiet', '--set=ON_ERROR_STOP=1', '--tuples-only', '--no-align', '--command', statement]).trim();
  const capture = (database, mutation = '') => {
    // Writes are fixed synthetic CI mutations only, rolled back in this same
    // disposable connection. Ordinary capture explicitly uses READ ONLY.
    // Synthetic mutation captures are intentionally read-write and cannot attest
    // read-only execution. Roll them back; ordinary source/restored capture uses
    // the exact bounded read-only batch intended for future capability review.
    const raw = sql(database, `BEGIN${mutation ? '' : ' READ ONLY'};\n${mutation}\n${mutation ? `${catalogBudgetCommands}\n${catalogQuery}` : boundedCatalogBatch}\nROLLBACK;`);
    assert.ok(Buffer.byteLength(raw, 'utf8') <= (mutation ? catalogMaximumBytes : catalogMaximumEnvelopeBytes), 'Bounded manifest expected');
    const value = mutation ? JSON.parse(raw) : parseBoundedCatalog(raw).manifest;
    assert.ok(validateCatalogManifest(value), 'Complete supported manifest required');
    assert.equal(value.extractorDigest, catalogExtractorDigest);
    assert.ok(!raw.includes('synthetic-catalog-private-sentinel'), 'No raw schema literal or name may leave collector');
    return value;
  };
  const provenance = { expectedSource: env.GITHUB_SHA, verifiedSource: env.GITHUB_SHA,
    verifiedExtractorDigest: catalogExtractorDigest, deploymentStable: true };
  const source = capture(target.source), restored = capture(target.restored);
  assert.equal(compareCatalogManifests(source, restored, provenance).status, 'COVERED_METADATA_MATCHES');
  docker(['exec', target.container, 'createdb', ...connection, `--template=${target.restored}`, target.mutation]);
  sql(target.mutation, `
    CREATE TABLE public.__catalog_probe (id integer PRIMARY KEY,
      value text DEFAULT 'synthetic-catalog-private-sentinel', amount numeric(10,2));
    CREATE INDEX __catalog_probe_index ON public.__catalog_probe (value ASC, id DESC) WHERE amount > 0;
    CREATE TABLE public.__catalog_parent (id integer PRIMARY KEY);
    CREATE TABLE public.__catalog_child (parent integer,
      CONSTRAINT __catalog_fk FOREIGN KEY(parent) REFERENCES public.__catalog_parent(id) ON DELETE CASCADE DEFERRABLE);
    CREATE TYPE public.__catalog_enum AS ENUM ('first', 'last');
    CREATE TYPE public.__catalog_empty_enum AS ENUM ();
    CREATE SEQUENCE public.__catalog_sequence CACHE 2;
    CREATE TABLE public."synthetic-catalog-private-sentinel" (value text);
  `);
  const baseline = capture(target.mutation);
  const cases = [
    ['nullability', 'columns', 'ALTER TABLE public.__catalog_probe ALTER COLUMN value SET NOT NULL;'],
    ['default', 'columns', "ALTER TABLE public.__catalog_probe ALTER COLUMN value SET DEFAULT 'changed';"],
    ['typmod', 'columns', 'ALTER TABLE public.__catalog_probe ALTER COLUMN amount TYPE numeric(12,3);'],
    ['index-order', 'indexes', 'DROP INDEX public.__catalog_probe_index; CREATE INDEX __catalog_probe_index ON public.__catalog_probe (value DESC, id ASC) WHERE amount > 0;'],
    ['index-predicate', 'indexes', 'DROP INDEX public.__catalog_probe_index; CREATE INDEX __catalog_probe_index ON public.__catalog_probe (value ASC, id DESC) WHERE amount > 1;'],
    ['fk-action', 'constraints', 'ALTER TABLE public.__catalog_child DROP CONSTRAINT __catalog_fk; ALTER TABLE public.__catalog_child ADD CONSTRAINT __catalog_fk FOREIGN KEY(parent) REFERENCES public.__catalog_parent(id) ON DELETE RESTRICT DEFERRABLE;'],
    ['fk-deferred', 'constraints', 'ALTER TABLE public.__catalog_child ALTER CONSTRAINT __catalog_fk DEFERRABLE INITIALLY DEFERRED;'],
    ['fk-validation', 'constraints', 'ALTER TABLE public.__catalog_child DROP CONSTRAINT __catalog_fk; ALTER TABLE public.__catalog_child ADD CONSTRAINT __catalog_fk FOREIGN KEY(parent) REFERENCES public.__catalog_parent(id) ON DELETE CASCADE DEFERRABLE NOT VALID;'],
    ['fk-trigger-disabled', 'constraints', 'ALTER TABLE public.__catalog_child DISABLE TRIGGER ALL;'],
    ['enum-order', 'enums', "ALTER TYPE public.__catalog_enum ADD VALUE 'middle' BEFORE 'last';"],
    ['rls', 'relations', 'ALTER TABLE public.__catalog_probe ENABLE ROW LEVEL SECURITY;'],
    ['persistence', 'relations', 'ALTER TABLE public.__catalog_probe SET UNLOGGED;'],
    ['sequence', 'sequences', 'ALTER SEQUENCE public.__catalog_sequence CACHE 3;'],
  ];
  for (const [name, kind, mutation] of cases) {
    const after = capture(target.mutation, mutation);
    const result = compareCatalogManifests(baseline, after, provenance);
    assert.equal(result.status, 'DIFFERENT', `Mutation ${name} must not match`);
    assert.ok(result.differences.some(difference => difference.kind === kind), `Mutation ${name} must affect ${kind}`);
    assert.equal(compareCatalogManifests(baseline, capture(target.mutation), provenance).status,
      'COVERED_METADATA_MATCHES', `Mutation ${name} must be rolled back`);
  }
  const artifact = writeExpectedCatalogArtifact(source, env, execute);
  console.info(JSON.stringify({ event: 'isolated-catalog-manifest', postgres: 18,
    extractorDigest: catalogExtractorDigest, sourceRestoredCoveredMatch: true, mutationCases: cases.length,
    artifact,
    scope: 'Opaque public catalog metadata only; unsupported classes remain explicit. No live schema, customer data, roles or PITR proof.' }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { verifyCatalogs(); }
  catch { console.error('Isolated catalog comparison failed; no live targets or repairs are supported.'); process.exitCode = 1; }
}
