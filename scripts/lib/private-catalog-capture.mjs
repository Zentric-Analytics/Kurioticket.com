import * as fs from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { captureMaximumBytes } from './catalog-capture-summary.mjs';

const fingerprint = stat => ['dev', 'ino', 'uid', 'gid', 'mode', 'nlink', 'size', 'mtimeNs', 'ctimeNs'].map(key => stat[key]);
function owned(stat, ownerUid, directory) {
  assert.ok(directory ? stat.isDirectory() : stat.isFile());
  assert.equal(stat.uid, BigInt(ownerUid));
  assert.equal(stat.mode & 0o7777n, directory ? 0o700n : 0o600n);
  if (!directory) assert.equal(stat.nlink, 1n);
}

/** Read only. The trusted CLI supplies its own UID and observed process status.
 * Metadata checks detect ordinary races, not a privileged/same-owner attacker.
 */
export function readPrivateCatalogCapture(directory, { ownerUid, exitStatus }, io = fs) {
  assert.equal(exitStatus, 0); assert.ok(Number.isSafeInteger(ownerUid) && ownerUid >= 0);
  assert.equal(resolve(directory), directory); assert.equal(dirname(directory), '/tmp');
  assert.match(basename(directory), /^kt-catalog\.[A-Za-z0-9]{6,32}$/);
  assert.equal(io.realpathSync('/tmp'), '/tmp'); assert.equal(io.realpathSync(directory), directory);
  assert.ok(Number.isInteger(io.constants.O_NOFOLLOW) && Number.isInteger(io.constants.O_DIRECTORY) && Number.isInteger(io.constants.O_NONBLOCK));
  const handles = [], files = [];
  try {
    const parentBefore = io.lstatSync(directory, { bigint: true }); owned(parentBefore, ownerUid, true);
    const parent = io.openSync(directory, io.constants.O_RDONLY | io.constants.O_NOFOLLOW | io.constants.O_DIRECTORY); handles.push(parent);
    const parentStat = io.fstatSync(parent, { bigint: true }); owned(parentStat, ownerUid, true);
    assert.deepEqual(fingerprint(parentStat), fingerprint(parentBefore));
    const readFile = (name, maximum) => {
      const path = join(directory, name), before = io.lstatSync(path, { bigint: true }); owned(before, ownerUid, false);
      assert.ok(before.size <= BigInt(maximum));
      const fd = io.openSync(path, io.constants.O_RDONLY | io.constants.O_NOFOLLOW | io.constants.O_NONBLOCK); handles.push(fd);
      const opened = io.fstatSync(fd, { bigint: true }); owned(opened, ownerUid, false);
      assert.deepEqual(fingerprint(opened), fingerprint(before));
      const bytes = Buffer.alloc(Number(opened.size)); let offset = 0;
      while (offset < bytes.length) {
        const count = io.readSync(fd, bytes, offset, bytes.length - offset, offset); assert.ok(count > 0); offset += count;
      }
      assert.equal(io.readSync(fd, Buffer.alloc(1), 0, 1, offset), 0);
      assert.deepEqual(fingerprint(io.fstatSync(fd, { bigint: true })), fingerprint(opened));
      assert.deepEqual(fingerprint(io.lstatSync(path, { bigint: true })), fingerprint(opened));
      files.push({ path, fd, stat: opened });
      return bytes;
    };
    assert.equal(readFile('catalog.stderr', 0).length, 0);
    const bytes = readFile('catalog.json', captureMaximumBytes); assert.ok(bytes.length > 0);
    for (const file of files) {
      assert.deepEqual(fingerprint(io.fstatSync(file.fd, { bigint: true })), fingerprint(file.stat));
      assert.deepEqual(fingerprint(io.lstatSync(file.path, { bigint: true })), fingerprint(file.stat));
    }
    assert.equal(io.realpathSync(directory), directory);
    assert.deepEqual(fingerprint(io.fstatSync(parent, { bigint: true })), fingerprint(parentStat));
    assert.deepEqual(fingerprint(io.lstatSync(directory, { bigint: true })), fingerprint(parentStat));
    return { bytes, evidence: { processExitStatus: 0, stderrEmpty: true, privateCaptureValidated: true } };
  } finally {
    let failed = false;
    for (const handle of handles.reverse()) { try { io.closeSync(handle); } catch { failed = true; } }
    if (failed) throw new Error('Private capture cleanup failed');
  }
}
