import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, readFileSync, statSync, symlinkSync, linkSync, renameSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { capturePrivateGitIndexSource as capture, verifyPrivateGitIndexSource as verify } from './lib/private-git-index-snapshot.mjs';

const linux = process.platform === 'linux';
function emptyIndex() {
  const header = Buffer.alloc(12); header.write('DIRC'); header.writeUInt32BE(2, 4);
  return Buffer.concat([header, createHash('sha1').update(header).digest()]);
}
function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), 'kt-index-snapshot-')), path = join(root, 'index');
  try { writeFileSync(path, emptyIndex(), { mode: 0o600 }); run({ root, path }); }
  finally { rmSync(root, { recursive: true, force: true }); }
}
test('Linux snapshot reads descriptor-bound bytes without changing source identity or creating a lock', { skip: !linux }, () => fixture(({ path }) => {
  const before = statSync(path, { bigint: true }), bytes = readFileSync(path), captured = capture(path);
  assert.deepEqual(captured.bytes, bytes); assert.equal(captured.format.entries, 0);
  verify(path, captured);
  const after = statSync(path, { bigint: true });
  for (const key of ['dev', 'ino', 'mode', 'uid', 'gid', 'nlink', 'size', 'mtimeNs', 'ctimeNs']) assert.equal(before[key], after[key]);
  assert.throws(() => statSync(path + '.lock'), { code: 'ENOENT' });
}));
test('later path replacement and timestamp change reject previously captured evidence', { skip: !linux }, () => fixture(({ path }) => {
  const captured = capture(path); renameSync(path, path + '.previous'); writeFileSync(path, captured.bytes);
  assert.throws(() => verify(path, captured), /SOURCE_INDEX_SNAPSHOT_REJECTED/);
  const next = capture(path); utimesSync(path, 1234567890, 1234567890);
  assert.throws(() => verify(path, next), /SOURCE_INDEX_SNAPSHOT_REJECTED/);
}));
test('mutating returned bytes cannot pass later snapshot verification', { skip: !linux }, () => fixture(({ path }) => {
  const captured = capture(path); captured.bytes[0] ^= 1;
  assert.throws(() => verify(path, captured), /SOURCE_INDEX_SNAPSHOT_REJECTED/);
}));
test('valid equal-length source content change rejects even after restoring the old mtime', { skip: !linux }, () => fixture(({ path }) => {
  utimesSync(path, 1_796_200_713, 1_796_200_713);
  const captured = capture(path), body = Buffer.from(captured.bytes.subarray(0, -20));
  body.writeUInt32BE(3, 4);
  writeFileSync(path, Buffer.concat([body, createHash('sha1').update(body).digest()]));
  const oldSeconds = Number(captured.identity.mtimeNs / 1_000_000_000n);
  utimesSync(path, oldSeconds, oldSeconds);
  assert.equal(statSync(path, { bigint: true }).mtimeNs, captured.identity.mtimeNs);
  assert.throws(() => verify(path, captured), /SOURCE_INDEX_SNAPSHOT_REJECTED/);
}));
test('symlink, hardlink, directory, oversize and malformed index reads reject', { skip: !linux }, () => fixture(({ root, path }) => {
  symlinkSync(path, path + '.symlink'); assert.throws(() => capture(path + '.symlink'), /SOURCE_INDEX_SNAPSHOT_REJECTED/);
  linkSync(path, path + '.hardlink'); assert.throws(() => capture(path), /SOURCE_INDEX_SNAPSHOT_REJECTED/);
  assert.throws(() => capture(root), /SOURCE_INDEX_SNAPSHOT_REJECTED/);
  writeFileSync(join(root, 'large'), Buffer.alloc(1_048_577)); assert.throws(() => capture(join(root, 'large')), /SOURCE_INDEX_SNAPSHOT_REJECTED/);
  writeFileSync(join(root, 'invalid'), Buffer.alloc(32)); assert.throws(() => capture(join(root, 'invalid')), /SOURCE_INDEX_SNAPSHOT_REJECTED/);
}));
test('missing path errors expose only a fixed code', { skip: !linux }, () => {
  assert.throws(() => capture('/nonexistent/synthetic-private-marker/index'), error => error.message === 'SOURCE_INDEX_SNAPSHOT_REJECTED'
    && !JSON.stringify(error).includes('synthetic-private-marker'));
});
test('close failure cannot replace the fixed diagnostic with a native error', { skip: !linux }, () => fixture(({ path }) => {
  const original = fs.closeSync;
  let closes = 0;
  const replacement = mock.method(fs, 'closeSync', fd => { closes++; original(fd); throw new Error('synthetic-private-close-marker'); });
  syncBuiltinESMExports();
  try {
    assert.throws(() => capture(path), error => error.message === 'SOURCE_INDEX_SNAPSHOT_REJECTED'
      && !JSON.stringify(error).includes('synthetic-private-close-marker'));
    assert.equal(closes, 1);
  } finally { replacement.mock.restore(); syncBuiltinESMExports(); }
}));
test('read failure closes the owned descriptor exactly once and redacts the error', { skip: !linux }, () => fixture(({ path }) => {
  const original = fs.closeSync; let closes = 0;
  const read = mock.method(fs, 'readSync', () => { throw new Error('synthetic-private-read-marker'); });
  const close = mock.method(fs, 'closeSync', fd => { closes++; return original(fd); });
  syncBuiltinESMExports();
  try {
    assert.throws(() => capture(path), error => error.message === 'SOURCE_INDEX_SNAPSHOT_REJECTED'
      && !JSON.stringify(error).includes('synthetic-private-read-marker'));
    assert.equal(closes, 1);
  } finally { read.mock.restore(); close.mock.restore(); syncBuiltinESMExports(); }
}));
test('valid content mutation during descriptor read fails the coherence check', { skip: !linux }, () => fixture(({ path }) => {
  const original = fs.readSync; let changed = false;
  const read = mock.method(fs, 'readSync', (...args) => {
    const count = original(...args);
    if (!changed) {
      changed = true;
      const body = emptyIndex().subarray(0, -20); body.writeUInt32BE(3, 4);
      writeFileSync(path, Buffer.concat([body, createHash('sha1').update(body).digest()]));
    }
    return count;
  });
  syncBuiltinESMExports();
  try { assert.throws(() => capture(path), /SOURCE_INDEX_SNAPSHOT_REJECTED/); assert.equal(changed, true); }
  finally { read.mock.restore(); syncBuiltinESMExports(); }
}));
test('non-Linux source capture is explicitly unsupported', { skip: linux }, () => {
  assert.throws(() => capture('unused'), /SOURCE_INDEX_SNAPSHOT_REJECTED/);
});
