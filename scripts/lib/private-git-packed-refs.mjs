function reject() { throw new Error('SOURCE_GIT_OBJECT_VIEW_UNSUPPORTED'); }

/**
 * Explicit sorted SHA-1/ASCII packed-refs subset for a private pinned-HEAD
 * comparison. Reject replacement refs; never return reference names/object IDs.
 * Loose replacements, object alternates/grafts/shallow/promisor layouts and
 * coherent metadata capture still belong to the future repository adapter.
 */
export function inspectPrivateGitPackedRefs(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 1_048_576) reject();
  if (!bytes.length) return Object.freeze({ entries: 0, peeled: 0 });
  if (bytes[bytes.length - 1] !== 10) reject();
  let cursor = 0, entries = 0, peeled = 0, previous, mayPeel = false, header = false;
  while (cursor < bytes.length) {
    const end = bytes.indexOf(10, cursor);
    if (end < cursor) reject();
    const line = bytes.subarray(cursor, end);
    // ASCII conversion must not mask high bits, including in reference names.
    if ([...line].some(byte => byte < 32 || byte > 126)) reject();
    const value = line.toString('ascii');
    if (value.startsWith('#')) {
      if (cursor !== 0 || header || !value.startsWith('# pack-refs with:')) reject();
      const tokens = value.slice(17).trim().split(/ +/).filter(Boolean);
      if (new Set(tokens).size !== tokens.length || tokens.some(token => !['peeled', 'fully-peeled', 'sorted'].includes(token))) reject();
      header = true;
    } else if (value.startsWith('^')) {
      if (!mayPeel || !/^\^[a-f0-9]{40}$/.test(value) || value.slice(1) === '0'.repeat(40)) reject();
      mayPeel = false; peeled++;
    } else {
      if (++entries > 10_000 || !/^[a-f0-9]{40} refs\/[A-Za-z0-9._/-]+$/.test(value)
        || value.slice(0, 40) === '0'.repeat(40)) reject();
      const name = value.slice(41);
      if (name.includes('..') || name.includes('//') || name.endsWith('/') || name.endsWith('.')
        || name.split('/').some(part => part.startsWith('.') || part.endsWith('.lock'))
        || (previous !== undefined && name <= previous)
        || name === 'refs/replace' || name.startsWith('refs/replace/')) reject();
      previous = name; mayPeel = true;
    }
    cursor = end + 1;
  }
  return Object.freeze({ entries, peeled });
}
