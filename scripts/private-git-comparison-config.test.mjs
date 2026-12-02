import test from 'node:test';
import assert from 'node:assert/strict';
import { privateGitComparisonConfig as inspect } from './lib/private-git-comparison-config.mjs';

const records = rows => Buffer.from(rows.map(([key, value]) => `${key}\n${value}\0`).join(''));
const rejects = value => assert.throws(() => inspect(value), { message: 'SOURCE_GIT_CONFIGURATION_UNSUPPORTED' });

test('copies only finite supported comparison settings into safe config syntax', () => {
  const result = inspect(records([['core.filemode', 'TRUE'], ['core.repositoryformatversion', '0'], ['core.bare', 'false'], ['core.autocrlf', 'input']]));
  assert.deepEqual(result.keys, ['core.autocrlf', 'core.bare', 'core.filemode', 'core.repositoryformatversion']);
  assert.equal(result.config, '[core]\n\tautocrlf = input\n[core]\n\tbare = false\n[core]\n\tfilemode = true\n[core]\n\trepositoryformatversion = 0\n');
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.keys));
});
test('remote/branch selection metadata never enters the private config or summary', () => {
  const result = inspect(records([['remote.Origin.url', 'https://synthetic-private-marker.invalid/owner/repo'],
    ['remote.Origin.fetch', '+refs/heads/*:refs/remotes/Origin/*'], ['branch.feature/Test.remote', 'Origin'],
    ['branch.feature/Test.merge', 'refs/heads/feature/Test'], ['core.filemode', 'false']]));
  assert.equal(result.records, 5); assert.deepEqual(result.keys, ['core.filemode']);
  assert.equal(JSON.stringify(result).includes('synthetic-private-marker'), false);
});
test('all supported functional enums preserve their selected value', () => {
  const enums = { filemode: ['true', 'false'], ignorecase: ['true', 'false'], autocrlf: ['true', 'false', 'input'],
    eol: ['lf', 'crlf', 'native'], safecrlf: ['true', 'false', 'warn'], symlinks: ['true', 'false'],
    checkstat: ['default', 'minimal'], trustctime: ['true', 'false'], logallrefupdates: ['true', 'false'] };
  for (const [key, values] of Object.entries(enums)) for (const value of values)
    assert.equal(inspect(records([['core.' + key, value]])).config, `[core]\n\t${key} = ${value}\n`);
});
test('includes, helpers, partial clone, aliases and unknown settings reject without forwarding values', () => {
  for (const key of ['include.path', 'includeif.gitdir:/synthetic/.path', 'core.fsmonitor', 'core.attributesfile',
    'filter.synthetic.clean', 'diff.external', 'diff.synthetic.textconv', 'remote.origin.promisor',
    'remote.origin.partialclonefilter', 'extensions.partialclone', 'extensions.objectformat', 'alias.diff',
    'core.hookspath', 'credential.helper', 'remote.origin.uploadpack', 'branch.feature.rebase']) rejects(records([[key, 'synthetic-private-marker']]));
});
test('ambiguous duplicates and unsupported values reject rather than choosing precedence', () => {
  rejects(records([['core.filemode', 'true'], ['core.filemode', 'false']]));
  for (const [key, value] of [['core.bare', 'true'], ['core.repositoryformatversion', '1'], ['core.filemode', 'yes'],
    ['core.filemode', 'true\n[filter "evil"]'], ['core.autocrlf', ''], ['Core.filemode', 'true']]) rejects(records([[key, value]]));
});
test('rejects malformed framing, non-ASCII keys and high-bit values', () => {
  for (const value of [Buffer.from('core.filemode\ntrue'), Buffer.from('core.filemode\0'), Buffer.from('\0'),
    Buffer.from('core.filemode\ntrue\0\0'), Buffer.from([0xe3, 0x6f, 0x72, 0x65, 10, 49, 0]),
    Buffer.concat([Buffer.from('core.filemode\n'), Buffer.from([0xf4, 0xf2, 0xf5, 0xe5, 0])])]) rejects(value);
});
test('bounds bytes and record count; empty layers are explicit but do not prove overall absence', () => {
  assert.deepEqual(inspect(Buffer.alloc(0)), { config: '', keys: [], records: 0 });
  rejects(Buffer.alloc(65_537)); rejects(records(Array.from({ length: 1_025 }, () => ['remote.o.url', 'x'])));
  rejects(null); rejects('core.filemode\ntrue\0');
});
