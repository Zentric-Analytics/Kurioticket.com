import { createHash } from 'node:crypto';

// Deliberately has no database, environment, network, subprocess or repair API.
export const catalogClasses = Object.freeze(['columns', 'constraints', 'enums', 'indexes', 'relations', 'sequences', 'triggers']);
export const unsupportedClasses = Object.freeze(['collations', 'domains', 'extensions', 'otherRelations', 'otherTypes', 'partitions', 'policies', 'routines', 'sequenceDependencies', 'views']);
export const catalogLimitations = Object.freeze([
  'Covered public metadata only; not complete semantic schema equality.',
  'Partition/inheritance semantics, domains, extensions, policies, routines, views and other relation/type semantics are not compared.',
  'Type/collation definition semantics and sequence ownership/dependencies are not compared; only the declared identities/configuration are covered.',
  'No owner/ACL/global-role, customer-data, migration-history, managed-PITR or capacity verification.',
  'Digests suppress raw definitions but are not secret encryption.',
]);
const hash = value => createHash('sha256').update(value, 'utf8').digest('hex');
const digestPattern = /^[a-f0-9]{64}$/;
const maximumRecords = 20000;
const maximumDifferences = 100;
function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('|') === [...keys].sort().join('|');
}
export function classDigest(records) {
  return hash(records.map(record => `${record.identity}:${record.definition}\n`).join(''));
}

/** Reject incomplete transports before comparison; never echo arbitrary inputs. */
export function validateCatalogManifest(value) {
  if (!exactKeys(value, ['version', 'postgresMajor', 'capturedAt', 'extractorDigest', 'classes', 'unsupported'])) return false;
  if (value.version !== 1 || value.postgresMajor !== 18 || typeof value.capturedAt !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value.capturedAt)
    || !Number.isFinite(Date.parse(value.capturedAt))
    || new Date(value.capturedAt).toISOString().slice(0,19) !== value.capturedAt.slice(0,19)
    || typeof value.extractorDigest !== 'string' || !digestPattern.test(value.extractorDigest)) return false;
  if (!exactKeys(value.classes, catalogClasses) || !exactKeys(value.unsupported, unsupportedClasses)) return false;
  if (!unsupportedClasses.every(key => Number.isSafeInteger(value.unsupported[key]) && value.unsupported[key] >= 0)) return false;
  let total = 0;
  for (const kind of catalogClasses) {
    const group = value.classes[kind];
    if (!exactKeys(group, ['count', 'digest', 'records']) || !Number.isSafeInteger(group.count)
      || group.count < 0 || group.count > maximumRecords || !Array.isArray(group.records)
      || group.records.length !== group.count || typeof group.digest !== 'string' || !digestPattern.test(group.digest)) return false;
    total += group.count;
    if (total > maximumRecords) return false;
    let previous = '';
    for (const record of group.records) {
      if (!exactKeys(record, ['identity', 'definition']) || typeof record.identity !== 'string'
        || typeof record.definition !== 'string' || !digestPattern.test(record.identity)
        || !digestPattern.test(record.definition) || record.identity <= previous) return false;
      previous = record.identity;
    }
    if (classDigest(group.records) !== group.digest) return false;
  }
  // A missing/empty application schema must not be accepted as an empty match.
  return value.classes.relations.count > 0 && value.classes.columns.count > 0;
}

/** Provenance must be established separately; never infer source SHA from a DB. */
export function compareCatalogManifests(expected, actual, provenance) {
  const base = { limitations: catalogLimitations };
  if (!validateCatalogManifest(expected) || !validateCatalogManifest(actual))
    return { ...base, status: 'INDETERMINATE', reason: 'invalid-or-incomplete-manifest' };
  if (!exactKeys(provenance, ['expectedSource', 'verifiedSource', 'deploymentStable', 'verifiedExtractorDigest'])
    || typeof provenance.expectedSource !== 'string' || typeof provenance.verifiedSource !== 'string'
    || !/^[a-f0-9]{40}$/.test(provenance.expectedSource)
    || typeof provenance.verifiedExtractorDigest !== 'string' || !digestPattern.test(provenance.verifiedExtractorDigest)
    || expected.extractorDigest !== provenance.verifiedExtractorDigest || actual.extractorDigest !== provenance.verifiedExtractorDigest
    || provenance.expectedSource !== provenance.verifiedSource || provenance.deploymentStable !== true)
    return { ...base, status: 'INDETERMINATE', reason: 'source-or-deployment-not-verified' };
  const differences = [];
  let differenceCount = 0;
  const add = difference => { differenceCount++; if (differences.length < maximumDifferences) differences.push(difference); };
  for (const kind of catalogClasses) {
    const left = new Map(expected.classes[kind].records.map(row => [row.identity, row.definition]));
    const right = new Map(actual.classes[kind].records.map(row => [row.identity, row.definition]));
    for (const identity of [...new Set([...left.keys(), ...right.keys()])].sort()) {
      if (!left.has(identity)) add({ kind, identity, change: 'unexpected' });
      else if (!right.has(identity)) add({ kind, identity, change: 'missing' });
      else if (left.get(identity) !== right.get(identity)) add({ kind, identity, change: 'definition' });
    }
  }
  const unsupportedPresent = unsupportedClasses.filter(kind => expected.unsupported[kind] > 0 || actual.unsupported[kind] > 0);
  return { ...base, status: differenceCount ? 'DIFFERENT' : 'COVERED_METADATA_MATCHES',
    source: provenance.expectedSource, expectedCapturedAt: expected.capturedAt, actualCapturedAt: actual.capturedAt,
    differenceCount, differences, differencesCapped: differenceCount > maximumDifferences, unsupportedPresent };
}
