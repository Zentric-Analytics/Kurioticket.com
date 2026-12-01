import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync, lstatSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { recoveryTargets } from './full-schema-recovery.mjs';
import { catalogExtractorDigest } from './lib/catalog-query.mjs';
import { artifactDigest, canonicalJson, catalogArtifactBasename, catalogArtifactMaximumBytes,
  parseCatalogArtifact } from './lib/catalog-artifact.mjs';

/** Only the existing disposable CI source can reach this writer. No live target. */
export function writeExpectedCatalogArtifact(manifest, env = process.env, execute = execFileSync) {
  recoveryTargets(env);
  assert.match(env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
  assert.equal(env.GITHUB_EVENT_NAME, 'pull_request');
  const directory = resolve(env.RUNNER_TEMP);
  assert.equal(realpathSync(directory), directory, 'Temporary path must resolve without symlinks');
  assert.ok(lstatSync(directory).isDirectory() && !lstatSync(directory).isSymbolicLink());
  const git = args => execute('git', args, { encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 10000 }).trim();
  const sourceSha = git(['rev-parse', '--verify', 'HEAD']);
  assert.equal(sourceSha, env.GITHUB_SHA, 'Actual checkout must match the workflow source');
  const sourceTree = git(['rev-parse', '--verify', 'HEAD^{tree}']);
  git(['diff', '--quiet', 'HEAD', '--', '.']);
  const migrationRoot = resolve('prisma/migrations');
  assert.equal(realpathSync(migrationRoot), migrationRoot, 'Migration directory must not traverse symlinks');
  const entries = readdirSync(migrationRoot, { withFileTypes: true });
  assert.ok(entries.every(entry => !entry.isSymbolicLink()), 'Symlink migration entries are forbidden');
  const migrations = entries.filter(entry => entry.isDirectory())
    .map(entry => {
      const path = join(migrationRoot, entry.name, 'migration.sql');
      assert.ok(lstatSync(path).isFile() && !lstatSync(path).isSymbolicLink(), 'Migration SQL must be a regular source file');
      return [entry.name, createHash('sha256').update(readFileSync(path)).digest('hex')];
    })
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  // Reading the checked-out migration bytes is safe only when they agree with
  // the immutable source tree; ignored/untracked migration directories cannot
  // silently enter the expected inventory.
  const tracked = git(['ls-tree', '-r', '--name-only', 'HEAD', '--', 'prisma/migrations']);
  assert.deepEqual(tracked.split('\n').filter(path => path.endsWith('/migration.sql')).sort(),
    migrations.map(([name]) => `prisma/migrations/${name}/migration.sql`).sort());
  assert.equal(manifest.extractorDigest, catalogExtractorDigest);
  const value = { version: 1, repository: env.GITHUB_REPOSITORY, workflowRef: env.GITHUB_WORKFLOW_REF,
    workflowSha: env.GITHUB_WORKFLOW_SHA, runId: env.GITHUB_RUN_ID, runAttempt: env.GITHUB_RUN_ATTEMPT,
    sourceSha, sourceTree, migrationCount: migrations.length, migrationInventoryDigest: artifactDigest(migrations),
    manifestDigest: artifactDigest(manifest), manifest };
  const bytes = Buffer.from(`${canonicalJson(value)}\n`, 'utf8');
  assert.ok(bytes.byteLength <= catalogArtifactMaximumBytes);
  parseCatalogArtifact(bytes); // Complete validation precedes any output creation.
  const path = join(directory, catalogArtifactBasename);
  writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 }); // Never overwrite a previous artifact or follow an existing symlink.
  return { basename: catalogArtifactBasename, bytes: bytes.byteLength, manifestDigest: value.manifestDigest };
}
