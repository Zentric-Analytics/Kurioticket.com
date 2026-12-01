export type HotelProbeCount = 3710 | 10204;
export type HotelProbeOwner = { id: string; token: string };
export type HotelProbeOutcome = "complete" | "failed" | "cancelled" | "background" | "account-changed" | "timeout";
export type HotelProbeState = Readonly<{ phase: "idle" | "authorizing" | "running" | "terminal"; runId: number; count: HotelProbeCount; outcome?: HotelProbeOutcome }>;
const maximumRunMs = 60_000;

/** Orchestration only. Never stores inventory, logs identities or calls suppliers. */
export function createHotelWorkProbeController(dependencies: {
  eligible: () => boolean;
  foreground: () => boolean;
  revision: () => number;
  readOwner: () => Promise<HotelProbeOwner | null>;
  authorize: (owner: HotelProbeOwner, signal: AbortSignal) => Promise<unknown>;
  now: () => number;
  schedule: (callback: () => void, delay: number) => () => void;
  publish: (state: HotelProbeState) => void;
}) {
  let sequence = 0;
  let disposed = false;
  let active: { id: number; count: HotelProbeCount; revision: number; deadline: number; lastObserved: number; abort: AbortController; stop?: () => void } | null = null;
  const publish = (state: HotelProbeState) => { try { dependencies.publish(Object.freeze(state)); } catch { /* UI observers cannot retain an active job. */ } };
  const inEnvironment = () => { try { return dependencies.eligible() && dependencies.foreground(); } catch { return false; } };
  const readClock = () => { try { return dependencies.now(); } catch { return NaN; } };
  function finish(id: number, outcome: HotelProbeOutcome) {
    if (!active || active.id !== id) return;
    const owned = active; active = null;
    try { owned.stop?.(); } catch { /* Best-effort host timer cleanup. */ }
    try { owned.abort.abort(); } catch { /* No work can resume under this ID. */ }
    publish({ phase: "terminal", runId: id, count: owned.count, outcome });
  }
  function stillCurrent(id: number) {
    if (disposed || !active || active.id !== id) return false;
    if (dependencies.revision() !== active.revision) { finish(id, "account-changed"); return false; }
    if (!inEnvironment()) { finish(id, "background"); return false; }
    const now = readClock();
    if (!Number.isFinite(now) || now < active.lastObserved) { finish(id, "failed"); return false; }
    active.lastObserved = now;
    if (now >= active.deadline) { finish(id, "timeout"); return false; }
    return true;
  }
  async function start(count: HotelProbeCount) {
    if (disposed || active || ![3710, 10204].includes(count) || !inEnvironment()) return false;
    const began = readClock();
    if (!Number.isFinite(began)) return false;
    const id = ++sequence;
    const owned = { id, count, revision: dependencies.revision(), deadline: began + maximumRunMs, lastObserved: began, abort: new AbortController(), stop: undefined as (() => void) | undefined };
    active = owned;
    publish({ phase: "authorizing", runId: id, count });
    try {
      owned.stop = dependencies.schedule(() => finish(id, "timeout"), maximumRunMs);
      const owner = await dependencies.readOwner();
      if (!stillCurrent(id)) return false;
      if (!owner) { finish(id, "failed"); return false; }
      const response = await dependencies.authorize(owner, owned.abort.signal);
      if (!stillCurrent(id)) return false;
      const currentOwner = await dependencies.readOwner();
      if (!stillCurrent(id)) return false;
      if (!currentOwner || currentOwner.id !== owner.id || currentOwner.token !== owner.token) { finish(id, "account-changed"); return false; }
      const data = (response as { data?: { allowed?: unknown; version?: unknown; fixtureCounts?: unknown; maximumRunMs?: unknown } } | null)?.data;
      if (data?.allowed !== true || data.version !== 1 || data.maximumRunMs !== maximumRunMs
        || !Array.isArray(data.fixtureCounts) || data.fixtureCounts.length !== 2 || data.fixtureCounts[0] !== 3710 || data.fixtureCounts[1] !== 10204) {
        finish(id, "failed"); return false;
      }
      publish({ phase: "running", runId: id, count });
      return true;
    } catch { finish(id, "failed"); return false; }
  }
  return {
    start,
    complete(id: number, success: boolean) { if (stillCurrent(id)) finish(id, success ? "complete" : "failed"); },
    cancel(reason: "cancelled" | "background" | "account-changed" = "cancelled") { if (active) finish(active.id, reason); },
    dispose() { disposed = true; if (active) finish(active.id, "cancelled"); },
  };
}
