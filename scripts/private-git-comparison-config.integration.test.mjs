import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { execFileSync } from 'node:child_process';
import { privateGitComparisonConfig as inspect } from './lib/private-git-comparison-config.mjs';
import { inspectPrivateGitPackedRefs } from './lib/private-git-packed-refs.mjs';

const git = process.env.KT_INDEX_TEST_GIT;
const enabled = process.platform === 'linux' && typeof git === 'string' && isAbsolute(git);
function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), 'kt-config-format-'));
  const env = { PATH: process.env.PATH, HOME: root, LANG: 'C', LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_EXEC_PATH: process.env.GIT_EXEC_PATH };
  const command = (args, input) => execFileSync(git, args,
    { cwd: root, env, input, timeout: 2000, maxBuffer: 65536, stdio: ['pipe', 'pipe', 'pipe'] });
  const parse = path => command(['config', '--file', path, '--no-includes', '--null', '--list']);
  try {
    assert.equal(command(['--version']).toString().trim(), 'git version 2.39.5');
    run({ root, parse, command });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
test('Git 2.39.5 record framing and normalized safe config round-trip', { skip: !enabled }, () => fixture(({ root, parse }) => {
  const source = join(root, 'source'), privateConfig = join(root, 'private');
  writeFileSync(source, '[Core]\n RepositoryFormatVersion = 0\n Bare = false\n FileMode = TRUE\n AutoCRLF = input\n'
    + '[remote "Origin"]\n url = https://synthetic-private-marker.invalid/repo\n fetch = +refs/heads/*:refs/remotes/Origin/*\n');
  const selected = inspect(parse(source));
  writeFileSync(privateConfig, selected.config, { flag: 'wx', mode: 0o600 });
  const roundTrip = inspect(parse(privateConfig));
  assert.deepEqual(roundTrip.keys, selected.keys); assert.equal(roundTrip.config, selected.config);
  assert.equal(selected.config.includes('synthetic-private-marker'), false);
}));
test('Git no-includes exposes include settings without following their target', { skip: !enabled }, () => fixture(({ root, parse }) => {
  const source = join(root, 'source'), poison = join(root, 'poison');
  writeFileSync(poison, '[malformed configuration without closing bracket');
  writeFileSync(source, `[core]\n filemode = true\n[include]\n path = ${poison}\n`);
  const raw = parse(source); // Parsing would fail if Git followed the poison file.
  assert.throws(() => inspect(raw), /SOURCE_GIT_CONFIGURATION_UNSUPPORTED/);
}));
test('Git config parsing does not execute helper text and policy rejects it', { skip: !enabled }, () => fixture(({ root, parse }) => {
  const source = join(root, 'source'), marker = join(root, 'must-not-exist');
  writeFileSync(source, `[core]\n fsmonitor = "touch ${marker}"\n[remote "origin"]\n promisor = true\n`);
  assert.throws(() => inspect(parse(source)), /SOURCE_GIT_CONFIGURATION_UNSUPPORTED/);
  assert.equal(existsSync(marker), false);
}));
test('Git 2.39.5 packed branch/tag refs validate and actual replacement refs reject', { skip: !enabled }, () => fixture(({ root, command }) => {
  command(['init', '-q']);
  const tree = command(['mktree'], '').toString().trim();
  const identity = ['-c', 'user.name=Synthetic Fixture', '-c', 'user.email=fixture@example.invalid'];
  const commit = command([...identity, 'commit-tree', tree, '-m', 'synthetic baseline']).toString().trim();
  command(['update-ref', 'refs/heads/main', commit]);
  command([...identity, 'tag', '-a', 'v1', '-m', 'synthetic tag', commit]);
  command(['pack-refs', '--all', '--prune']);
  assert.deepEqual(inspectPrivateGitPackedRefs(readFileSync(join(root, '.git', 'packed-refs'))), { entries: 2, peeled: 1 });
  const replacement = command([...identity, 'commit-tree', tree, '-m', 'synthetic replacement']).toString().trim();
  command(['replace', commit, replacement]); command(['pack-refs', '--all', '--prune']);
  assert.throws(() => inspectPrivateGitPackedRefs(readFileSync(join(root, '.git', 'packed-refs'))), /SOURCE_GIT_OBJECT_VIEW_UNSUPPORTED/);
}));
