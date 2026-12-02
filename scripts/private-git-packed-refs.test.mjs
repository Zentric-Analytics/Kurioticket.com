import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectPrivateGitPackedRefs as inspect } from './lib/private-git-packed-refs.mjs';

const oid = 'a'.repeat(40), other = 'b'.repeat(40);
const parse = text => inspect(Buffer.from(text));
const rejects = text => assert.throws(() => parse(text), { message: 'SOURCE_GIT_OBJECT_VIEW_UNSUPPORTED' });
test('accepts bounded sorted SHA1 references and optional peeled tag records', () => {
  const result = parse(`# pack-refs with: peeled fully-peeled sorted \n${oid} refs/heads/main\n${oid} refs/tags/v1\n^${other}\n`);
  assert.deepEqual(result, { entries: 2, peeled: 1 }); assert.ok(Object.isFrozen(result));
  assert.deepEqual(parse(''), { entries: 0, peeled: 0 });
  assert.equal(JSON.stringify(result).includes(oid), false);
});
test('rejects replacement namespace rather than silently changing object interpretation', () => {
  for (const name of ['refs/replace', `refs/replace/${oid}`]) rejects(`${other} ${name}\n`);
});
test('rejects duplicate, unsorted and malformed ref names', () => {
  for (const names of [['refs/heads/b', 'refs/heads/a'], ['refs/heads/a', 'refs/heads/a']])
    rejects(names.map(name => `${oid} ${name}\n`).join(''));
  for (const name of ['refs/heads/.hidden', 'refs/heads/a.lock', 'refs/heads/a..b', 'refs//heads/a', 'refs/heads/a/',
    'refs/heads/a.', 'refs/heads/a@{1}', 'refs/heads/a\\b', 'refs/heads/é', 'HEAD']) rejects(`${oid} ${name}\n`);
});
test('rejects malformed envelopes, hashes, headers and peeled-record placement', () => {
  for (const value of [`${oid} refs/heads/a`, `${oid} refs/heads/a\r\n`, '\n', `^${oid}\n`,
    `${oid} refs/tags/v1\n^${other}\n^${other}\n`, `${oid} refs/heads/a\n# pack-refs with: sorted\n`,
    `# arbitrary comment\n`, '# pack-refs with: unknown\n', '# pack-refs with: sorted sorted\n',
    `${'A'.repeat(40)} refs/heads/a\n`, `${'a'.repeat(64)} refs/heads/a\n`]) rejects(value);
});
test('checks raw ASCII bytes and total bounds before returning aggregate metadata', () => {
  const high = Buffer.from(`${oid} refs/heads/a\n`); high[0] |= 0x80;
  assert.throws(() => inspect(high), /SOURCE_GIT_OBJECT_VIEW_UNSUPPORTED/);
  assert.throws(() => inspect(Buffer.alloc(1_048_577)), /SOURCE_GIT_OBJECT_VIEW_UNSUPPORTED/);
  const many = Array.from({ length: 10_001 }, (_, i) => `${oid} refs/heads/a${String(i).padStart(5, '0')}\n`).join('');
  rejects(many); assert.throws(() => inspect(null), /SOURCE_GIT_OBJECT_VIEW_UNSUPPORTED/);
});
test('rejects null reference and peeled object IDs', () => {
  rejects(`${'0'.repeat(40)} refs/heads/a\n`);
  rejects(`${oid} refs/tags/v1\n^${'0'.repeat(40)}\n`);
});
