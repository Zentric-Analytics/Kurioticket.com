import { createHash } from 'node:crypto';
import { validateCatalogManifest } from './catalog-manifest.mjs';

export const catalogArtifactBasename = 'kurioticket-expected-catalog-v1.json';
export const catalogArtifactMaximumBytes = 4 * 1024 * 1024;
export const catalogArtifactRepository = 'Zentric-Analytics/Kurioticket.com';
const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const positive = /^[1-9][0-9]{0,19}$/;
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
export const artifactDigest = value => createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join('|') === [...expected].sort().join('|');
export function validateCatalogArtifact(value) {
  if (!keys(value, ['version', 'repository', 'workflowRef', 'workflowSha', 'runId', 'runAttempt', 'sourceSha',
    'sourceTree', 'migrationCount', 'migrationInventoryDigest', 'manifestDigest', 'manifest'])) return false;
  return value.version === 1 && value.repository === catalogArtifactRepository
    && typeof value.workflowRef === 'string'
    && /^Zentric-Analytics\/Kurioticket\.com\/\.github\/workflows\/hotel-search-resilience\.yml@refs\/[A-Za-z0-9_./-]+$/.test(value.workflowRef)
    && ['workflowSha', 'sourceSha', 'sourceTree'].every(key => typeof value[key] === 'string' && sha.test(value[key]))
    && ['runId', 'runAttempt'].every(key => typeof value[key] === 'string' && positive.test(value[key]))
    && Number.isSafeInteger(value.migrationCount) && value.migrationCount > 0 && value.migrationCount <= 10000
    && typeof value.migrationInventoryDigest === 'string' && digest.test(value.migrationInventoryDigest)
    && typeof value.manifestDigest === 'string' && digest.test(value.manifestDigest)
    && validateCatalogManifest(value.manifest) && artifactDigest(value.manifest) === value.manifestDigest;
}

/** Strict canonical transport rejects duplicate keys and truncated/extra content.
 * This verifies internal consistency only, not GitHub provenance or target source.
 */
export function parseCatalogArtifact(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > catalogArtifactMaximumBytes) throw new Error('Invalid catalog artifact');
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const value = JSON.parse(raw);
  if (!validateCatalogArtifact(value) || raw !== `${canonicalJson(value)}\n`) throw new Error('Invalid catalog artifact');
  return value;
}
