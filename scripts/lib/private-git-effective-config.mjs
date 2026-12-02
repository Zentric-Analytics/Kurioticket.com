import { privateGitComparisonConfig } from './private-git-comparison-config.mjs';

function reject() { throw new Error('SOURCE_GIT_EFFECTIVE_CONFIGURATION_UNSUPPORTED'); }
const rank = new Map([['system', 0], ['global', 1], ['local', 2]]);

/**
 * Parse fixed Git --no-includes --show-scope --show-origin --null --list output.
 * Return safe comparison config plus INTERNAL source-file provenance. Origins
 * can contain private paths: never log/return this whole object to an operator.
 * Caller must bind actual files, account for missing layers and environment,
 * and repeat validation through the private comparison. This parser does not.
 * --no-includes is NOT startup confinement: Git early configuration can read
 * global includes before builtin option parsing. Discover only after inputs
 * are safely validated, or parse captured files through isolated stdin instead.
 */
export function privateGitEffectiveConfig(bytes) {
  try {
    if (!Buffer.isBuffer(bytes) || bytes.length > 65_536 || (bytes.length && bytes[bytes.length - 1] !== 0)) reject();
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    let cursor = 0, records = 0, previousRank = -1, active;
    const layers = [], counts = { system: 0, global: 0, local: 0 };
    function field() {
      const end = bytes.indexOf(0, cursor);
      if (end < cursor) reject();
      const value = bytes.subarray(cursor, end); cursor = end + 1; return value;
    }
    while (cursor < bytes.length) {
      if (++records > 1024) reject();
      const scope = decoder.decode(field()), origin = decoder.decode(field()), record = field();
      if (!rank.has(scope) || rank.get(scope) < previousRank || !origin.startsWith('file:')) reject();
      const path = origin.slice(5);
      if (!path || Buffer.byteLength(path) > 4096 || /[\x00-\x1f\x7f]/.test(path)) reject();
      previousRank = rank.get(scope);
      if (!active || active.scope !== scope || active.path !== path) {
        if (++counts[scope] > (scope === 'global' ? 2 : 1)) reject();
        active = { scope, path, chunks: [] }; layers.push(active);
      }
      active.chunks.push(record, Buffer.from([0]));
    }
    const keys = new Set();
    const validated = layers.map(layer => {
      const selected = privateGitComparisonConfig(Buffer.concat(layer.chunks));
      for (const key of selected.keys) keys.add(key);
      return Object.freeze({ scope: layer.scope, path: layer.path, config: selected.config,
        keys: selected.keys, records: selected.records });
    });
    return Object.freeze({ config: validated.map(layer => layer.config).join(''), keys: Object.freeze([...keys].sort()),
      layers: Object.freeze(validated), records });
  } catch { reject(); }
}
