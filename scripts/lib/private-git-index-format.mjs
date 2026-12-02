import { createHash, timingSafeEqual } from 'node:crypto';

const maxBytes = 1_048_576;
const maxEntries = 10_000;
const optionalExtensions = new Set(['TREE', 'REUC', 'EOIE', 'IEOT']);
function reject() { throw new Error('SOURCE_INDEX_FORMAT_UNSUPPORTED'); }

/**
 * Bounded structural preflight for an owned SHA-1 index snapshot. This does not
 * establish source ownership, snapshot coherence or extension payload validity.
 * Git must still validate the copied index inside the future private context.
 * No file names, object IDs or index bytes escape in the diagnostic summary.
 */
function parse(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 32 || bytes.length > maxBytes) reject();
  const end = bytes.length - 20;
  if (!bytes.subarray(0, 4).equals(Buffer.from('DIRC'))) reject();
  const version = bytes.readUInt32BE(4), entries = bytes.readUInt32BE(8);
  if (![2, 3].includes(version) || entries > maxEntries) reject();
  const checksum = createHash('sha1').update(bytes.subarray(0, end)).digest();
  if (!timingSafeEqual(checksum, bytes.subarray(end))) reject();
  let cursor = 12, previousName, previousStage = -1, unmerged = 0, intentToAdd = 0;const paths=[];
  for (let entry = 0; entry < entries; entry++) {
    const start = cursor;
    if (cursor + 62 >= end) reject();
    const mode = bytes.readUInt32BE(start + 24), flags = bytes.readUInt16BE(start + 60);
    if (![0o100644, 0o100755, 0o120000].includes(mode) || flags & 0x8000) reject();
    cursor += 62;
    let extended = 0;
    if (flags & 0x4000) {
      if (version !== 3 || cursor + 2 >= end) reject();
      extended = bytes.readUInt16BE(cursor); cursor += 2;
      // Only intent-to-add is supported. Skip-worktree and reserved flags can
      // conceal content or require a different index interpretation.
      if (extended & ~0x2000) reject();
    }
    const terminator = bytes.indexOf(0, cursor);
    if (terminator < cursor || terminator >= end) reject();
    const name = bytes.subarray(cursor, terminator), declaredLength = flags & 0x0fff;
    if (!name.length || declaredLength !== Math.min(name.length, 0x0fff)) reject();
    // Index names are byte strings; do not use a lossy UTF-8 conversion for
    // ordering or path validation. Reject absolute and dot path components.
    let component = 0;
    for (let i = 0; i <= name.length; i++) {
      if (i !== name.length && name[i] !== 47) continue;
      const length = i - component;
      if (!length || (length === 1 && name[component] === 46)
        || (length === 2 && name[component] === 46 && name[component + 1] === 46)) reject();
      component = i + 1;
    }
    const stage = (flags >>> 12) & 3;
    if (previousName) {
      const order = Buffer.compare(previousName, name);
      if (order > 0 || (order === 0 && (previousStage === 0 || stage === 0 || stage <= previousStage))) reject();
    }
    if (stage) unmerged++;
    if (extended & 0x2000) { if (stage) reject(); intentToAdd++; }
    if(!previousName||!previousName.equals(name))paths.push(Buffer.from(name));
    previousName = name; previousStage = stage;
    cursor = start + Math.ceil((terminator + 1 - start) / 8) * 8;
    if (cursor > end) reject();
    for (let i = terminator; i < cursor; i++) if (bytes[i] !== 0) reject();
  }
  const extensions = [];
  while (cursor < end) {
    if (cursor + 8 > end) reject();
    const signature = bytes.subarray(cursor, cursor + 4);
    if ([...signature].some(byte => byte < 65 || byte > 90)) reject();
    const name = signature.toString('ascii'), size = bytes.readUInt32BE(cursor + 4);
    if (!optionalExtensions.has(name) || extensions.includes(name) || size > end - cursor - 8) reject();
    extensions.push(name); cursor += 8 + size;
  }
  if (cursor !== end) reject();
  return {summary:Object.freeze({ version, entries, unmerged, intentToAdd, extensions: Object.freeze(extensions) }),paths};
}

export function inspectPrivateGitIndexFormat(bytes){return parse(bytes).summary;}

/** INTERNAL raw path bytes for complete attribute planning; never diagnostics. */
export function privateGitIndexPaths(bytes){return parse(bytes).paths;}
