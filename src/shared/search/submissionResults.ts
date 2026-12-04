/** Keep fulfilled results and in-flight requests together for a single submission.
 * A view may stop observing a request while another view is still using it. */
export function createSubmissionResults<T>(ttlMs: number) {
  const entries = new Map<string, { request: Promise<T>; expiresAt: number }>();
  return {
    get(key: string, load: () => Promise<T>, retain: (value: T) => boolean, retry = false) {
      const existing = entries.get(key);
      if (existing && existing.expiresAt > Date.now() && (!retry || existing.expiresAt === Infinity)) {
        return existing.request;
      }
      while (entries.size >= 16) entries.delete(entries.keys().next().value!);
      const request = Promise.resolve().then(load);
      const entry = { request, expiresAt: Infinity };
      entries.set(key, entry);
      void request.then(value => {
        if (entries.get(key) !== entry) return;
        if (retain(value)) entry.expiresAt = Date.now() + ttlMs;
        else entries.delete(key);
      }, () => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      return request;
    },
    clear() { entries.clear(); },
  };
}
