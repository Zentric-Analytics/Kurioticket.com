import { Pool, type PoolClient } from "pg";
import { currentSearchDiagnostics } from "./diagnosticContext";

type ConnectCallback = Parameters<Pool["connect"]>[0];

/** Acquisition includes queueing and connection establishment, not SQL execution. */
export class SearchDiagnosticPool extends Pool {
  connect(): Promise<PoolClient>;
  connect(callback: ConnectCallback): void;
  connect(callback?: ConnectCallback): Promise<PoolClient> | void {
    const trace = currentSearchDiagnostics();
    if (!trace) return callback ? super.connect(callback) : super.connect();
    const clock = () => { try { const value = performance.now(); return Number.isFinite(value) ? value : undefined; } catch { return undefined; } };
    const started = clock();
    let completionReported = false;
    const emit = (completed: boolean, failed = false) => {
      if (completed && completionReported) return;
      if (completed) completionReported = true;
      try {
        const ended = clock();
        trace(completed ? "pool-acquire-complete" : "pool-acquire-start", {
          ...(completed ? { category: failed ? "failed" : "success",
            durationMs: started !== undefined && ended !== undefined && ended >= started ? ended - started : undefined } : {}),
          waitingConnections: this.waitingCount, totalConnections: this.totalCount, idleConnections: this.idleCount,
        });
      } catch { /* Timing, counters and sinks cannot affect database ownership. */ }
    };
    emit(false);
    if (callback) {
      try {
        return super.connect((error, client, done) => {
          emit(true, Boolean(error));
          callback(error, client, done);
        });
      } catch (error) { emit(true, true); throw error; }
    }
    try {
      return super.connect().then(client => { emit(true); return client; }, error => { emit(true, true); throw error; });
    } catch (error) { emit(true, true); throw error; }
  }
}
