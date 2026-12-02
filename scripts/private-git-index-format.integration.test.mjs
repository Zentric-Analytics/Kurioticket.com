import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, chmodSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { execFileSync } from 'node:child_process';
import { inspectPrivateGitIndexFormat as inspect } from './lib/private-git-index-format.mjs';

// Explicit isolated-test tool selection; the external local launcher verifies
// this executable's owner/hash/version. Never used by the product guard.
const git = process.env.KT_INDEX_TEST_GIT;
const enabled = process.platform === 'linux' && typeof git === 'string' && isAbsolute(git);
function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), 'kt-index-format-'));
  const env = { PATH: process.env.PATH, HOME: root, LANG: 'C', LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_EXEC_PATH: process.env.GIT_EXEC_PATH };
  function command(args, input) {
    return execFileSync(git, args, { cwd: root, env, input, encoding: 'utf8', timeout: 2000, maxBuffer: 65536, stdio: ['pipe', 'pipe', 'pipe'] });
  }
  try {
    assert.equal(command(['--version']).trim(), 'git version 2.39.5');
    command(['init', '-q']); command(['config', 'index.version', '2']);
    run({ root, command, read: () => readFileSync(join(root, '.git', 'index')) });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('Git 2.39.5 real clean index preserves file modes, names and original bytes', { skip: !enabled }, () => fixture(({ root, command, read }) => {
  writeFileSync(join(root, 'regular'), 'synthetic\n');
  writeFileSync(join(root, 'executable'), '#!/bin/false\n'); chmodSync(join(root, 'executable'), 0o755);
  symlinkSync('regular', join(root, 'symbolic'));
  writeFileSync(join(root, 'unicodé'), 'synthetic\n'); command(['add', '--', '.']);
  const before = read(); assert.equal(inspect(before).entries, 4);
  assert.deepEqual(read(), before); command(['diff', '--quiet', '--', '.']);
}));
test('Git 2.39.5 real intent-to-add and unmerged indexes remain supported', { skip: !enabled }, () => fixture(({ root, command, read }) => {
  writeFileSync(join(root, 'pending'), 'synthetic\n'); command(['add', '-N', '--', 'pending']);
  const intent = inspect(read()); assert.equal(intent.version, 3); assert.equal(intent.intentToAdd, 1);
  command(['update-index', '--force-remove', '--', 'pending']);
  const oid = command(['hash-object', '-w', '--stdin'], 'synthetic\n').trim();
  assert.match(oid, /^[a-f0-9]{40}$/);
  command(['update-index', '--index-info'], [1, 2, 3].map(stage => `100644 ${oid} ${stage}\tconflict\n`).join(''));
  assert.equal(inspect(read()).unmerged, 3);
}));
test('Git 2.39.5 hidden flags, split index and v4 indexes reject without Git comparison', { skip: !enabled }, () => fixture(({ root, command, read }) => {
  writeFileSync(join(root, 'a'), 'synthetic\n'); command(['add', '--', 'a']);
  command(['update-index', '--assume-unchanged', '--', 'a']);
  assert.throws(() => inspect(read()), /SOURCE_INDEX_FORMAT_UNSUPPORTED/);
  command(['update-index', '--no-assume-unchanged', '--', 'a']);
  command(['update-index', '--skip-worktree', '--', 'a']);
  assert.throws(() => inspect(read()), /SOURCE_INDEX_FORMAT_UNSUPPORTED/);
  command(['update-index', '--no-skip-worktree', '--', 'a']);
  command(['update-index', '--split-index']);
  assert.throws(() => inspect(read()), /SOURCE_INDEX_FORMAT_UNSUPPORTED/);
  command(['update-index', '--no-split-index']); command(['update-index', '--index-version=4']);
  assert.throws(() => inspect(read()), /SOURCE_INDEX_FORMAT_UNSUPPORTED/);
}));
