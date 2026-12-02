const shaPattern = /^[0-9a-f]{40}$/;
const kinds = ['WEB', 'OTA', 'IOS_BUILD', 'ANDROID_BUILD', 'IOS_SUBMISSION', 'IOS_TESTFLIGHT_DISTRIBUTION', 'REPORT'];

function fail() { throw new Error('Historical release report input is invalid or exceeds its bound.'); }
function status(value, nullable = false) {
  if (value === null && nullable) return null;
  if (typeof value !== 'string' || !/^[A-Z][A-Z_]{0,47}$/.test(value)) fail();
  return value;
}
function classification(value) {
  if (value === null || ['NO_DELIVERY', 'UNSAFE'].includes(value)) return value;
  if (typeof value !== 'string' || value.length > 48) fail();
  const targets = value.split('+');
  if (!targets.length || new Set(targets).size !== targets.length
    || targets.some(target => !['ANDROID_NATIVE', 'IOS_NATIVE', 'OTA', 'WEB'].includes(target))
    || targets.join('+') !== [...targets].sort().join('+')
    || (targets.includes('OTA') && targets.some(target => target.endsWith('_NATIVE')))) fail();
  return value;
}
function timestamp(value, nullable = false) {
  if (value === null && nullable) return null;
  if (!(typeof value === 'string' || value instanceof Date)) fail();
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) fail();
  return date.toISOString();
}
export function historicalSources(sources) {
  if (!Array.isArray(sources) || !sources.length || sources.length > 8
    || sources.some(source => typeof source !== 'string' || !shaPattern.test(source))
    || new Set(sources).size !== sources.length) fail();
  return [...sources].sort();
}

/** Ledger facts only. No remote observation, ancestry, health or device inference. */
export function projectHistoricalReleases({ sources, capturedAt, releases, actions }) {
  const ordered = historicalSources(sources);
  const observedAt = timestamp(capturedAt);
  if (!Array.isArray(releases) || releases.length > ordered.length
    || !Array.isArray(actions) || actions.length > 64) fail();
  const bySource = new Map();
  for (const row of releases) {
    if (!row || !ordered.includes(row.source_sha) || bySource.has(row.source_sha)) fail();
    const mode = row.mode;
    if (!['active', 'dry-run'].includes(mode)) fail();
    bySource.set(row.source_sha, {
      mode, state: status(row.state), validationState: status(row.validation_state, true),
      classification: classification(row.classification),
      startedAt: timestamp(row.started_at, true), updatedAt: timestamp(row.updated_at),
      completedAt: timestamp(row.completed_at, true),
    });
  }
  const grouped = new Map(ordered.map(source => [source, []]));
  for (const row of actions) {
    if (!row || !bySource.has(row.source_sha) || !kinds.includes(row.kind)) fail();
    grouped.get(row.source_sha).push({ kind: row.kind, state: status(row.state),
      createdAt: timestamp(row.created_at), updatedAt: timestamp(row.updated_at) });
  }
  const result = {
    version: 1, event: 'PREVIEW_HISTORICAL_LEDGER_REPORT', mutationPerformed: false,
    ledgerSnapshotAt: observedAt,
    scope: 'RECORDED_LEDGER_FACTS_ONLY',
    independentDeliveryVerification: 'NOT_COLLECTED',
    currentRuntimeHealth: 'NOT_COLLECTED', deviceAdoption: 'NOT_COLLECTED',
    sources: ordered.map(sourceSha => {
      const recordedRelease = bySource.get(sourceSha) ?? null;
      const recordedActions = grouped.get(sourceSha).sort((a, b) =>
        JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
      return { sourceSha, recordPresent: recordedRelease !== null, recordedRelease, recordedActions,
        deliveryConclusion: 'UNKNOWN_REQUIRES_INDEPENDENT_EVIDENCE',
        reconciliationConclusion: recordedRelease === null ? 'NO_RELEASE_ROW'
          : recordedRelease.state !== 'COMPLETE' ? 'RECORDED_RELEASE_NOT_COMPLETE'
          : 'RECORDED_COMPLETE_NOT_INDEPENDENT_DELIVERY_PROOF' };
    }),
  };
  if (Buffer.byteLength(JSON.stringify(result)) > 32_768) fail();
  return result;
}

/** Accepts only the query capability supplied inside a read-only snapshot. */
export async function collectHistoricalReleases(scope, sources) {
  const ordered = historicalSources(sources);
  const releases = await scope.query(
    `SELECT source_sha,mode,state,validation_state,classification,started_at,updated_at,completed_at
     FROM preview_release WHERE source_sha=ANY($1::text[]) ORDER BY source_sha LIMIT 9`, [ordered]);
  const actions = await scope.query(
    `SELECT source_sha,kind,state,created_at,updated_at FROM preview_release_action
     WHERE source_sha=ANY($1::text[]) ORDER BY source_sha,kind,created_at,updated_at LIMIT 65`, [ordered]);
  if (!Array.isArray(releases.rows) || releases.rows.length > ordered.length
    || !Array.isArray(actions.rows) || actions.rows.length > 64) fail();
  return { sources: ordered, releases: releases.rows, actions: actions.rows };
}
