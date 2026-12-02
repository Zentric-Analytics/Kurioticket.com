const reasons = new Set(['unsupported', 'input-bound', 'cancelled', 'timeout', 'output-bound',
  'worker-failed', 'spawn-failed', 'scratch-failed', 'cleanup-failed', 'cleanup-timeout',
  'unexpected-ipc', 'source-configuration-unsupported']);
const categories = new WeakMap();

/** Private diagnostic identity only. Never retain the original error/result. */
export function stagingSourceFailure(reason) {
  const error = new Error('STAGING_SOURCE_GUARD_FAILED');
  categories.set(error, typeof reason === 'string' && reasons.has(reason) ? reason : 'unknown');
  return error;
}

/** No property access: arbitrary errors, proxies and forged fields stay private. */
export function stagingSourceFailureCategory(error) {
  return error !== null && (typeof error === 'object' || typeof error === 'function')
    ? categories.get(error) : undefined;
}
