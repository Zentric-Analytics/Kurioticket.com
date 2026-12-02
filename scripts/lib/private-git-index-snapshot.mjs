import { constants, openSync, closeSync, fstatSync, lstatSync, readSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { inspectPrivateGitIndexFormat } from './private-git-index-format.mjs';
import { conservativeGitIndexTimestamp } from './private-git-index-timestamp.mjs';

const identityFields = ['dev', 'ino', 'mode', 'uid', 'gid', 'nlink', 'size', 'mtimeNs', 'ctimeNs'];
function identity(stat) { return Object.freeze(Object.fromEntries(identityFields.map(key => [key, stat[key]]))); }
function equal(a, b) { return identityFields.every(key => a[key] === b[key]); }
function reject() { throw new Error('SOURCE_INDEX_SNAPSHOT_REJECTED'); }
function supported(stat) {
  return stat.isFile() && stat.nlink === 1n && stat.uid === BigInt(process.getuid())
    && stat.size >= 32n && stat.size <= 1_048_576n;
}

/**
 * Linux descriptor-bound index read, not a repository boundary validator.
 * The adapter must first confine every parent directory, and must supervise
 * these synchronous filesystem calls under its process-wide deadline. Reading
 * may change atime; it does not open the source for writing or create a lock.
 * Returned bytes are private internal data, never a logging/reporting value.
 */
export function capturePrivateGitIndexSource(path) {
  let fd;
  try {
    if (process.platform !== 'linux' || typeof process.getuid !== 'function'
      || !constants.O_NOFOLLOW || !constants.O_NONBLOCK || typeof path !== 'string') reject();
    const pathBefore = lstatSync(path, { bigint: true });
    if (!supported(pathBefore)) reject();
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = fstatSync(fd, { bigint: true });
    if (!supported(before) || !equal(pathBefore, before)) reject();
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let count = 0;
    while (count < bytes.length) {
      const received = readSync(fd, bytes, count, bytes.length - count, count);
      if (!received) break;
      count += received;
    }
    const after = fstatSync(fd, { bigint: true });
    const pathAfter = lstatSync(path, { bigint: true });
    if (count !== Number(before.size) || !equal(before, after) || !equal(after, pathAfter)) reject();
    const content = bytes.subarray(0, count), format = inspectPrivateGitIndexFormat(content);
    conservativeGitIndexTimestamp(after.mtimeNs);
    return Object.freeze({ bytes: content, identity: identity(after), format,
      digest: createHash('sha256').update(content).digest('hex') });
  } catch { reject(); }
  finally { if (fd !== undefined) { try { closeSync(fd); } catch { reject(); } } }
}

/** Re-read for a later comparison boundary; never treats a prior snapshot as fresh. */
export function verifyPrivateGitIndexSource(path, captured) {
  try {
    const fresh = capturePrivateGitIndexSource(path);
    if (!captured || !equal(captured.identity, fresh.identity) || captured.digest !== fresh.digest
      || !Buffer.isBuffer(captured.bytes) || !captured.bytes.equals(fresh.bytes)) reject();
  } catch { reject(); }
}
