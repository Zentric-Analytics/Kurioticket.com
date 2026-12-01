import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Reads a checked-in static query only. No executor, database target or repair.
const template = readFileSync(new URL('./catalog-manifest.sql', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const marker = '__EXTRACTOR_DIGEST__';
if (template.split(marker).length !== 2) throw new Error('Invalid catalog query template');
export const catalogExtractorDigest = createHash('sha256').update(template, 'utf8').digest('hex');
export const catalogQuery = template.replace(marker, catalogExtractorDigest);
