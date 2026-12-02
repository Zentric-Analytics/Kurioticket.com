import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectPrivateGitIndexFormat as inspect,privateGitIndexPaths } from './lib/private-git-index-format.mjs';

function seal(body) { return Buffer.concat([body, createHash('sha1').update(body).digest()]); }
function entry(name, { stage = 0, mode = 0o100644, flags = 0, extended } = {}) {
  name = Buffer.isBuffer(name) ? name : Buffer.from(name);
  const prefix = Buffer.alloc(extended === undefined ? 62 : 64);
  prefix.writeUInt32BE(mode, 24);
  prefix.writeUInt16BE(Math.min(name.length, 4095) | stage << 12 | flags | (extended === undefined ? 0 : 0x4000), 60);
  if (extended !== undefined) prefix.writeUInt16BE(extended, 62);
  const bytes = Buffer.concat([prefix, name, Buffer.alloc(1)]);
  return Buffer.concat([bytes, Buffer.alloc((8 - bytes.length % 8) % 8)]);
}
function index(entries = [], { version = 2, extensions = [] } = {}) {
  const header = Buffer.alloc(12); header.write('DIRC'); header.writeUInt32BE(version, 4); header.writeUInt32BE(entries.length, 8);
  const tails = extensions.map(([name, payload = Buffer.alloc(0)]) => {
    const head = Buffer.alloc(8); head.write(name); head.writeUInt32BE(payload.length, 4); return Buffer.concat([head, payload]);
  });
  return seal(Buffer.concat([header, ...entries, ...tails]));
}
function rejects(bytes) { assert.throws(() => inspect(bytes), { message: 'SOURCE_INDEX_FORMAT_UNSUPPORTED' }); }

test('accepts bounded v2 regular, executable and symlink entries without exposing names', () => {
  const result = inspect(index([entry('a'), entry('b', { mode: 0o100755 }), entry('c', { mode: 0o120000 })]));
  assert.deepEqual(result, { version: 2, entries: 3, unmerged: 0, intentToAdd: 0, extensions: [] });
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.extensions));
});
test('retains unmerged and intent-to-add semantics in summary', () => {
  assert.equal(inspect(index([entry('a', { stage: 1 }), entry('a', { stage: 2 }), entry('a', { stage: 3 })])).unmerged, 3);
  assert.equal(inspect(index([entry('a', { extended: 0x2000 })], { version: 3 })).intentToAdd, 1);
});
test('internal path extraction deduplicates unmerged names and clones raw bytes without changing diagnostic summary',()=>{
  const bytes=index([entry('a',{stage:1}),entry('a',{stage:2}),entry(Buffer.from([0x62,0xff]))]);
  const before=Buffer.from(bytes),paths=privateGitIndexPaths(bytes);
  assert.deepEqual(paths,[Buffer.from('a'),Buffer.from([0x62,0xff])]);paths[0].fill(0);assert.deepEqual(bytes,before);
  assert.deepEqual(inspect(bytes),{version:2,entries:3,unmerged:2,intentToAdd:0,extensions:[]});
});
test('byte ordering supports non-UTF8 names and saturated length fields', () => {
  assert.equal(inspect(index([entry(Buffer.from([0x61, 0xff])), entry(Buffer.from([0x62, 0x80]))])).entries, 2);
  assert.equal(inspect(index([entry('a'.repeat(4096))])).entries, 1);
});
test('allows only recognized optional extension envelopes, not a payload-validity claim', () => {
  assert.deepEqual(inspect(index([], { extensions: [['TREE'], ['REUC'], ['EOIE'], ['IEOT']] })).extensions, ['TREE', 'REUC', 'EOIE', 'IEOT']);
  for (const extensions of [[['link']], [['UNTR']], [['FSMN']], [['TREE'], ['TREE']]]) rejects(index([], { extensions }));
});
test('rejects checksum corruption, truncation, SHA256-shaped and unsupported versions', () => {
  const good = index([entry('a')]); const bad = Buffer.from(good); bad[30] ^= 1; rejects(bad);
  rejects(good.subarray(0, good.length - 1)); rejects(Buffer.concat([good, Buffer.alloc(12)]));
  rejects(index([], { version: 4 })); rejects(null); rejects(new Uint8Array(good));
});
test('requires exact magic bytes rather than ASCII decoding that masks high bits', () => {
  const body = index().subarray(0, -20);
  Buffer.from([0xc4, 0xc9, 0xd2, 0xc3]).copy(body);
  rejects(seal(body));
});
test('rejects hidden flags, gitlinks, unknown extended bits and v2 extended entries', () => {
  for (const options of [{ flags: 0x8000 }, { mode: 0o160000 }, { mode: 0o100600 }, { extended: 0x4000 }, { extended: 1 }])
    rejects(index([entry('a', options)], { version: 3 }));
  rejects(index([entry('a', { extended: 0x2000 })]));
});
test('rejects duplicate, unsorted and incompatible stage entries', () => {
  for (const entries of [[entry('b'), entry('a')], [entry('a'), entry('a')],
    [entry('a', { stage: 2 }), entry('a', { stage: 1 })], [entry('a', { stage: 1 }), entry('a')],
    [entry('a', { stage: 1, extended: 0x2000 })]]) rejects(index(entries, { version: 3 }));
});
test('rejects empty, absolute and dot-component paths', () => {
  for (const name of ['', '/a', 'a/', 'a//b', '.', '..', 'a/./b', 'a/../b']) rejects(index([entry(name)]));
});
test('rejects malformed length, padding, count and extension bounds even with a valid checksum', () => {
  const ordinary = index([entry('a')]).subarray(0, -20);
  for (const mutate of [body => body.writeUInt16BE(2, 72), body => { body[body.length - 1] = 1; },
    body => body.writeUInt32BE(2, 8)]) { const body = Buffer.from(ordinary); mutate(body); rejects(seal(body)); }
  const extension = index([], { extensions: [['TREE']] }).subarray(0, -20);
  extension.writeUInt32BE(1, 16); rejects(seal(extension));
});
test('bounds total bytes and entries before parsing entry content', () => {
  rejects(Buffer.alloc(1_048_577));
  const body = index().subarray(0, -20); body.writeUInt32BE(10_001, 8); rejects(seal(body));
});
