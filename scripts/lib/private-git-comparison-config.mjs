const supported = new Map([
  ['core.repositoryformatversion', ['0']], ['core.bare', ['false']],
  ['core.filemode', ['true', 'false']], ['core.logallrefupdates', ['true', 'false']],
  ['core.ignorecase', ['true', 'false']], ['core.autocrlf', ['true', 'false', 'input']],
  ['core.eol', ['lf', 'crlf', 'native']], ['core.safecrlf', ['true', 'false', 'warn']],
  ['core.symlinks', ['true', 'false']], ['core.checkstat', ['default', 'minimal']],
  ['core.trustctime', ['true', 'false']],
]);
function reject() { throw new Error('SOURCE_GIT_CONFIGURATION_UNSUPPORTED'); }

/**
 * Accept the bounded output of fixed Git `config --file <verified snapshot>
 * --no-includes --null --list`, not raw config-file syntax. The caller must
 * prove that every applicable system/global/local/environment layer was
 * inspected or is explicitly absent, and bind the snapshot through comparison.
 * Unknown/include/helper/partial-clone settings fail closed. Remote and branch
 * selection metadata is inspected but never copied into the private context.
 */
export function privateGitComparisonConfig(records) {
  if (!Buffer.isBuffer(records) || records.length > 65_536) reject();
  if (records.length && records[records.length - 1] !== 0) reject();
  const copied = new Map();
  let cursor = 0, count = 0;
  while (cursor < records.length) {
    if (++count > 1_024) reject();
    const end = records.indexOf(0, cursor), separator = records.indexOf(10, cursor);
    if (end < cursor || separator <= cursor || separator >= end) reject();
    const keyBytes = records.subarray(cursor, separator);
    if ([...keyBytes].some(byte => byte < 33 || byte > 126)) reject();
    const key = keyBytes.toString('ascii');
    // Git normalizes section and variable names, but subsection names retain
    // case. These two finite metadata families are deliberately not forwarded.
    if (/^remote\.[A-Za-z0-9_-]+\.(url|fetch)$/.test(key)
      || /^branch\.[A-Za-z0-9_/-]+\.(remote|merge)$/.test(key)) { cursor = end + 1; continue; }
    const values = supported.get(key);
    if (!values || copied.has(key)) reject();
    const valueBytes = records.subarray(separator + 1, end);
    if ([...valueBytes].some(byte => byte < 33 || byte > 126)) reject();
    const value = valueBytes.toString('ascii').toLowerCase();
    if (!values.includes(value)) reject();
    copied.set(key, value); cursor = end + 1;
  }
  // Serialize only enumerated ASCII keys/values, never raw input. Git's private
  // file can be written verbatim without escaping user-controlled config text.
  const settings = [...copied].sort(([a], [b]) => a.localeCompare(b, 'en'));
  const config = settings.map(([key, value]) => `[core]\n\t${key.slice(5)} = ${value}\n`).join('');
  return Object.freeze({ config, keys: Object.freeze(settings.map(([key]) => key)), records: count });
}
