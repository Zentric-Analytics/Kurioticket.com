import { catalogQuery, catalogExtractorDigest } from './catalog-query.mjs';
import { validateCatalogManifest } from './catalog-manifest.mjs';

export const catalogMaximumBytes = 2 * 1024 * 1024;
export const catalogMaximumEnvelopeBytes = catalogMaximumBytes + 1024;
// These precede the SELECT. A set_config inside that SELECT cannot establish
// a statement budget before its own parsing/planning/execution has begun.
export const catalogBudgetCommands = "SET LOCAL statement_timeout = '2000ms';\nSET LOCAL lock_timeout = '500ms';";
export const catalogBudgetAttestation = "SELECT pg_catalog.current_setting('transaction_read_only') AS read_only, pg_catalog.current_setting('statement_timeout') AS statement_timeout, pg_catalog.current_setting('lock_timeout') AS lock_timeout;";
if (!/;\s*$/.test(catalogQuery)) throw new Error('Invalid static catalog query');
export const boundedCatalogBatch = `${catalogBudgetCommands}
WITH capture AS MATERIALIZED (${catalogQuery.replace(/;\s*$/, '')})
SELECT CASE WHEN manifest IS NULL THEN pg_catalog.jsonb_build_object('error', 'record-limit')
  WHEN pg_catalog.octet_length(manifest::text) > ${catalogMaximumBytes} THEN pg_catalog.jsonb_build_object('error', 'byte-limit')
  ELSE pg_catalog.jsonb_build_object('execution', pg_catalog.jsonb_build_object(
    'readOnly', pg_catalog.current_setting('transaction_read_only'),
    'statementTimeout', pg_catalog.current_setting('statement_timeout'),
    'lockTimeout', pg_catalog.current_setting('lock_timeout')), 'manifest', manifest)
  END AS bounded_catalog FROM capture;`;
export const boundedCatalogSelect = boundedCatalogBatch.slice(catalogBudgetCommands.length).trimStart();

const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join('|') === [...expected].sort().join('|');
/** Internal consistency and execution attestation, not artifact/source authenticity. */
export function parseBoundedCatalog(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > catalogMaximumEnvelopeBytes)
    throw new Error('Invalid bounded catalog response');
  const value = JSON.parse(text);
  if (!keys(value, ['execution', 'manifest']) || !keys(value.execution, ['readOnly', 'statementTimeout', 'lockTimeout'])
    || value.execution.readOnly !== 'on' || value.execution.statementTimeout !== '2s' || value.execution.lockTimeout !== '500ms'
    || !validateCatalogManifest(value.manifest) || value.manifest.extractorDigest !== catalogExtractorDigest
    || Buffer.byteLength(JSON.stringify(value.manifest), 'utf8') > catalogMaximumBytes)
    throw new Error('Invalid bounded catalog response');
  return value;
}
