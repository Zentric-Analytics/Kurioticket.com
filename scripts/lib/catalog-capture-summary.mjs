import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { catalogClasses, unsupportedClasses, catalogLimitations } from './catalog-manifest.mjs';
import { canonicalJson, validateCatalogArtifact } from './catalog-artifact.mjs';
import { parseBoundedCatalog, catalogMaximumEnvelopeBytes } from './catalog-query-bounds.mjs';
import { catalogExtractorDigest } from './catalog-query.mjs';

export const captureMaximumBytes = catalogMaximumEnvelopeBytes + 1024;
export const summaryMaximumBytes = 8192;
const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const resources = { staging: 'dpg-dabi7k7qj5pc73a3the0-a', isolated: 'isolated-restored-postgres18' };
const keys = (v, expected) => v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).sort().join('|') === [...expected].sort().join('|');
const boundedCount = v => Number.isSafeInteger(v) && v >= 0 && v <= 20000;
const timestamp = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(v)
  && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,19) === v.slice(0,19);
function expectedIdentity(expected) {
  assert.ok(keys(expected, ['mode', 'sourceSha', 'sourceTree', 'databaseResource']));
  assert.ok(typeof expected.mode === 'string' && Object.hasOwn(resources, expected.mode));
  assert.match(expected.sourceSha, sha); assert.match(expected.sourceTree, sha);
  assert.equal(expected.databaseResource, resources[expected.mode]);
}
const executionValid = value => keys(value, ['readOnly', 'statementTimeout', 'lockTimeout'])
  && value.readOnly === 'on' && value.statementTimeout === '2s' && value.lockTimeout === '500ms';

/** Pure complete-byte validation. No filesystem, database, environment or repair API. */
export function summarizeCatalogCapture(bytes, expected, privateEvidence) {
  expectedIdentity(expected);
  assert.ok(keys(privateEvidence, ['processExitStatus', 'stderrEmpty', 'privateCaptureValidated']));
  assert.equal(privateEvidence.processExitStatus, 0); assert.equal(privateEvidence.stderrEmpty, true);
  assert.equal(privateEvidence.privateCaptureValidated, true);
  assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= captureMaximumBytes);
  // Preserve a BOM so JSON parsing/canonical byte checks reject it.
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const value = JSON.parse(raw);
  // The actual CLI emits exactly JSON.stringify plus newline. This also rejects
  // duplicate keys, extra content and noncanonical numeric/string encodings.
  assert.equal(raw, `${JSON.stringify(value)}\n`);
  assert.ok(keys(value, ['version', 'mode', 'sourceSha', 'sourceTree', 'databaseResource', 'extractorDigest',
    'unfinishedMigrationObserved', 'transactionTimeoutMs', 'idleTransactionTimeoutMs', 'execution', 'manifest']));
  assert.equal(value.version, 1);
  for (const key of Object.keys(expected)) assert.equal(value[key], expected[key]);
  assert.equal(value.extractorDigest, catalogExtractorDigest);
  assert.equal(value.unfinishedMigrationObserved, false);
  assert.equal(value.transactionTimeoutMs, 10000); assert.equal(value.idleTransactionTimeoutMs, 5000);
  // Validates ALL records, sorted unique identities, complete counts and every
  // recomputed class digest. A header's claimed digest is never sufficient.
  const { manifest, execution } = parseBoundedCatalog(JSON.stringify({ execution: value.execution, manifest: value.manifest }));
  return { version: 1, event: 'CATALOG_CAPTURE_SUMMARY', ...expected, ...privateEvidence, extractorDigest: catalogExtractorDigest,
    captureBytes: bytes.byteLength, captureSha256: createHash('sha256').update(bytes).digest('hex'),
    capturedAt: manifest.capturedAt, postgresMajor: manifest.postgresMajor, execution,
    transactionTimeoutMs: 10000, idleTransactionTimeoutMs: 5000, unfinishedMigrationObserved: false,
    classes: Object.fromEntries(catalogClasses.map(kind => [kind, { count: manifest.classes[kind].count, digest: manifest.classes[kind].digest }])),
    unsupported: manifest.unsupported };
}

export function validateCatalogCaptureSummary(value) {
  if (!keys(value, ['version', 'event', 'mode', 'sourceSha', 'sourceTree', 'databaseResource', 'extractorDigest',
    'captureBytes', 'captureSha256', 'capturedAt', 'postgresMajor', 'execution', 'transactionTimeoutMs',
    'idleTransactionTimeoutMs', 'unfinishedMigrationObserved', 'classes', 'unsupported',
    'processExitStatus', 'stderrEmpty', 'privateCaptureValidated'])) return false;
  if (value.version !== 1 || value.event !== 'CATALOG_CAPTURE_SUMMARY' || typeof value.mode !== 'string' || !Object.hasOwn(resources, value.mode)
    || value.databaseResource !== resources[value.mode] || typeof value.sourceSha !== 'string' || !sha.test(value.sourceSha)
    || typeof value.sourceTree !== 'string' || !sha.test(value.sourceTree) || value.extractorDigest !== catalogExtractorDigest
    || !Number.isSafeInteger(value.captureBytes) || value.captureBytes < 1 || value.captureBytes > captureMaximumBytes
    || typeof value.captureSha256 !== 'string' || !digest.test(value.captureSha256) || !timestamp(value.capturedAt)
    || value.postgresMajor !== 18 || !executionValid(value.execution) || value.transactionTimeoutMs !== 10000
    || value.idleTransactionTimeoutMs !== 5000 || value.unfinishedMigrationObserved !== false
    || value.processExitStatus !== 0 || value.stderrEmpty !== true || value.privateCaptureValidated !== true
    || !keys(value.classes, catalogClasses) || !keys(value.unsupported, unsupportedClasses)) return false;
  let count = 0;
  for (const kind of catalogClasses) {
    const group = value.classes[kind];
    if (!keys(group, ['count', 'digest']) || !boundedCount(group.count) || typeof group.digest !== 'string' || !digest.test(group.digest)) return false;
    count += group.count;
  }
  return count <= 20000 && value.classes.relations.count > 0 && value.classes.columns.count > 0
    && unsupportedClasses.every(kind => Number.isSafeInteger(value.unsupported[kind]) && value.unsupported[kind] >= 0);
}

/** Strict complete summary transport; authenticity remains an external gate. */
export function parseCatalogCaptureSummary(bytes) {
  assert.ok(bytes instanceof Uint8Array && bytes.byteLength <= summaryMaximumBytes);
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), value = JSON.parse(raw);
  assert.ok(validateCatalogCaptureSummary(value)); assert.equal(raw, `${canonicalJson(value)}\n`);
  return value;
}

/** The caller supplies independently verified artifact/deployment provenance. */
export function compareCatalogCaptureSummary(expected, actual, provenance) {
  const base = { limitations: [...catalogLimitations,
    'Covered-class digest comparison assumes SHA256 collision resistance and trusted complete server validation.',
    'Full live records are retained on the server; not independently retrieved or hashed locally.'] };
  if (!validateCatalogArtifact(expected) || !validateCatalogCaptureSummary(actual))
    return { ...base, status: 'INDETERMINATE', reason: 'invalid-or-incomplete-summary' };
  if (!keys(provenance, ['expectedSource', 'verifiedSource', 'verifiedTree', 'verifiedExtractorDigest', 'deploymentStable', 'expectedArtifactVerified', 'mode'])
    || provenance.expectedArtifactVerified !== true || provenance.deploymentStable !== true
    || !['staging', 'isolated'].includes(provenance.mode) || actual.mode !== provenance.mode
    || typeof provenance.expectedSource !== 'string' || !sha.test(provenance.expectedSource)
    || provenance.expectedSource !== provenance.verifiedSource || actual.sourceSha !== provenance.verifiedSource
    || actual.sourceTree !== provenance.verifiedTree || expected.sourceTree !== provenance.verifiedTree
    || provenance.verifiedExtractorDigest !== catalogExtractorDigest
    || expected.manifest.extractorDigest !== provenance.verifiedExtractorDigest)
    return { ...base, status: 'INDETERMINATE', reason: 'source-or-deployment-not-verified' };
  const differences = catalogClasses.filter(kind => expected.manifest.classes[kind].count !== actual.classes[kind].count
    || expected.manifest.classes[kind].digest !== actual.classes[kind].digest);
  const unsupportedCountDifferences = unsupportedClasses.filter(kind => expected.manifest.unsupported[kind] !== actual.unsupported[kind])
    .map(kind => ({ kind, expected: expected.manifest.unsupported[kind], actual: actual.unsupported[kind] }));
  return { ...base, status: differences.length ? 'DIFFERENT' : 'COVERED_METADATA_DIGEST_MATCHES',
    source: actual.sourceSha, expectedCapturedAt: expected.manifest.capturedAt, actualCapturedAt: actual.capturedAt,
    classDifferences: differences, unsupportedCountDifferences,
    unsupportedPresent: unsupportedClasses.filter(kind => expected.manifest.unsupported[kind] > 0 || actual.unsupported[kind] > 0),
    detailedRecordDifferencesAvailable: false };
}
