import { constants, openSync, closeSync, fstatSync, lstatSync, readSync, opendirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isAbsolute, normalize, join } from 'node:path';
import {inspectPrivateGitShallow,privateGitShallowMaximumBytes} from './private-git-shallow.mjs';

const fields = ['dev', 'ino', 'mode', 'uid', 'gid', 'nlink', 'size', 'mtimeNs', 'ctimeNs'];
const locationFields = ['dev', 'ino', 'mode', 'uid', 'gid'];
const forbidden = new Set(['index.lock', 'commondir', 'config.worktree', 'worktrees', 'info/grafts',
  'info/attributes', 'objects/info/alternates', 'objects/info/http-alternates', 'refs/replace']);
const selected = new Set(['HEAD', 'config', 'index', 'packed-refs','shallow']);
function reject() { throw new Error('SOURCE_GIT_METADATA_UNSUPPORTED'); }
function equal(a, b, keys = fields) { return keys.every(key => a[key] === b[key]); }
function record(stat) { return Object.freeze(Object.fromEntries(fields.map(key => [key, stat[key]]))); }
function anchor(fd, name = '') { return `/proc/self/fd/${fd}${name ? '/' + name : ''}`; }

/**
 * Linux read-only, descriptor-anchored metadata inventory. It must run inside
 * the supervised task, never the creator's unbounded synchronous event loop.
 * Object bytes are NOT hashed: their complete stat inventory is bound instead.
 * This is a bounded change detector, not an atomic repository lease or object
 * integrity verifier. A caller still needs before/after comparison, effective
 * external config/attributes, index validation and a confined private context.
 */
function capture(root, consume) {
  const descriptors = [], ancestors = [], files = Object.create(null);
  let entries = 0, hashedBytes = 0, inventoryBytes = 0, objects = 0;
  const digest = createHash('sha256');
  function emit(key, stat, content = null) {
    if (++entries > 100_000) reject();
    const line = JSON.stringify([key, ...fields.map(field => String(stat[field])), content]) + '\n';
    inventoryBytes += Buffer.byteLength(line);
    if (inventoryBytes > 16_777_216) reject();
    digest.update(line);
  }
  function directory(path,locationOnly=false) {
    const before = lstatSync(path, { bigint: true });
    if (!before.isDirectory() || ![0n, BigInt(process.getuid())].includes(before.uid)) reject();
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY);
    descriptors.push(fd);
    if (!equal(before, fstatSync(fd, { bigint: true }),locationOnly?locationFields:fields)) reject();
    return { fd, before };
  }
  function readFile(path, before) {
    if (!before.isFile() || before.nlink !== 1n || before.uid !== BigInt(process.getuid())
      || before.size > 1_048_576n) reject();
    hashedBytes += Number(before.size);
    if (hashedBytes > 8_388_608) reject();
    let fd;
    try {
      fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      if (!equal(before, fstatSync(fd, { bigint: true }))) reject();
      const bytes = Buffer.alloc(Number(before.size) + 1);
      let count = 0;
      while (count < bytes.length) {
        const received = readSync(fd, bytes, count, bytes.length - count, count);
        if (!received) break;
        count += received;
      }
      if (count !== Number(before.size) || !equal(before, fstatSync(fd, { bigint: true }))
        || !equal(before, lstatSync(path, { bigint: true }))) reject();
      return bytes.subarray(0, count);
    } finally { if (fd !== undefined) { try { closeSync(fd); } catch { reject(); } } }
  }
  function walk(path, key, depth = 0) {
    if (depth > 64 || forbidden.has(key) || (key.startsWith('objects/') && key.endsWith('.promisor'))) reject();
    const before = lstatSync(path, { bigint: true });
    if (before.uid !== BigInt(process.getuid())) reject();
    // Optional means positively absent, never a present directory or other
    // unsupported type silently omitted from the selected-file map.
    if((key==='config'||key==='shallow')&&!before.isFile())reject();
    if(key==='shallow'&&before.size>BigInt(privateGitShallowMaximumBytes))reject();
    if (before.isDirectory()) {
      const { fd, before: opened } = directory(path);
      emit(key, opened);
      let iterator;
      const names = [];
      try {
        iterator = opendirSync(anchor(fd));
        let child;
        while ((child = iterator.readSync()) !== null) {
          // Git metadata is an explicit ASCII subset. Do not silently replace
          // undecodable filesystem names or follow symlink directory entries.
          const name = child.name;
          if (!/^[\x20-\x7e]+$/.test(name) || name === '.' || name === '..' || name.includes('/')) reject();
          if (names.length >= 100_000 || entries + names.length >= 100_000) reject();
          names.push(name);
        }
      } finally { if (iterator) { try { iterator.closeSync(); } catch { reject(); } } }
      names.sort();
      for (const name of names) walk(anchor(fd, name), key ? key + '/' + name : name, depth + 1);
      if (!equal(opened, fstatSync(fd, { bigint: true })) || !equal(opened, lstatSync(path, { bigint: true }))) reject();
      descriptors.pop(); closeSync(fd);
    } else if (before.isFile() && before.nlink === 1n) {
      if (key.startsWith('objects/')) { objects++; emit(key, before); }
      else {
        const bytes = readFile(path, before), hash = createHash('sha256').update(bytes).digest('hex');
        if(key==='shallow')inspectPrivateGitShallow(bytes);
        emit(key, before, hash);
        if (selected.has(key)||key.startsWith('refs/')) files[key] = Object.freeze({ bytes, digest: hash, identity: record(before) });
      }
    } else reject();
  }
  try {
    if (process.platform !== 'linux' || typeof process.getuid !== 'function' || !constants.O_NOFOLLOW
      || !constants.O_DIRECTORY || !constants.O_NONBLOCK || typeof root !== 'string' || !isAbsolute(root)
      || normalize(root) !== root || root === '/' || !root.isWellFormed() || Buffer.byteLength(root) > 4096
      || root.slice(1).split('/').length > 64 || /[\0\r\n]/.test(root)) reject();
    let absolute = '/', current = directory('/',true);
    ancestors.push({ path: absolute, identity: current.before });
    const components=root.slice(1).split('/');
    for (const [index,component] of components.entries()) {
      const parent = current.fd;
      // Sibling creation under a shared ancestor does not replace that
      // ancestor. Keep full stability checks for the actual worktree root,
      // .git and object directories, while binding ancestor identity/mode.
      current = directory(anchor(parent, component),index<components.length-1);
      absolute = join(absolute, component); ancestors.push({ path: absolute, identity: current.before });
    }
    if (current.before.uid !== BigInt(process.getuid())) reject();
    const git = directory(anchor(current.fd, '.git'));
    const gitPath = anchor(git.fd, '.');
    walk(gitPath, '');
    for (const key of ['HEAD', 'index']) if (!Object.hasOwn(files, key)) reject();
    for (const name of ['objects', 'refs']) if (!lstatSync(gitPath + '/' + name, { bigint: true }).isDirectory()) reject();
    for (const ancestor of ancestors) if (!equal(ancestor.identity, lstatSync(ancestor.path, { bigint: true }), locationFields)) reject();
    const snapshot = Object.freeze({ digest: digest.digest('hex'), entries, objects, hashedBytes, inventoryBytes,
      files: Object.freeze(files) });
    if (!consume) return snapshot;
    const objectDirectory = directory(gitPath + '/objects');
    // Git subprocesses must address the still-live worker's descriptors, not
    // their own /proc/self/fd table or the mutable original root pathname.
    const value = consume(snapshot, Object.freeze({
      worktreePath: `/proc/${process.pid}/fd/${current.fd}/.`,
      gitPath: `/proc/${process.pid}/fd/${git.fd}/.`,
      objectsPath: `/proc/${process.pid}/fd/${objectDirectory.fd}/.`,
    }));
    if (value && typeof value.then === 'function') {
      // Misuse is rejected after invocation; it does not cancel a continuation.
      // Observe native Promise rejection without invoking an arbitrary thenable.
      try { Promise.prototype.then.call(value, undefined, () => {}); } catch { /* not a native Promise */ }
      reject();
    }
    const after = capture(root);
    compare(snapshot, after);
    for (const opened of [current, git, objectDirectory])
      if (!equal(opened.before, fstatSync(opened.fd, { bigint: true }))) reject();
    return value;
  } catch { reject(); }
  finally {
    let failed = false;
    for (const fd of descriptors.reverse()) { try { closeSync(fd); } catch { failed = true; } }
    if (failed) reject();
  }
}

function compare(before, after) {
  if (!before || before.digest !== after.digest) reject();
  for (const key of Object.keys(after.files)) {
    const old = before.files[key], fresh = after.files[key];
    if (!old || old.digest !== fresh.digest || !Buffer.isBuffer(old.bytes) || !old.bytes.equals(fresh.bytes)) reject();
  }
}
export function capturePrivateGitMetadata(root) { return capture(root); }
export function verifyPrivateGitMetadata(root, before) {
  try { compare(before, capture(root)); } catch { reject(); }
}

/**
 * Trusted synchronous task scope: holds physical root/Git/object directory FDs
 * through the callback and validates metadata/identities again before return.
 * Use only the supplied descriptor paths for Git's worktree and read objects.
 * Returning a Promise rejects but cannot cancel already-started async work;
 * correctness depends on the trusted synchronous-callback contract.
 * This still is not an atomic working-file snapshot or adversarial filesystem
 * sandbox. Complete effective config/attributes and private context are absent.
 */
export function withPrivateGitMetadata(root, consume) {
  if (typeof consume !== 'function') reject();
  return capture(root, consume);
}
