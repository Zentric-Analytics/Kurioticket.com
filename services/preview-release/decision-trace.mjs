import { requirePreviewDiagnosticEnvironment } from "./config.mjs";
import { PreviewLedger } from "./ledger.mjs";
import { GitHubClient } from "./remote-clients.mjs";
import { readOnlyDecisionTrace } from "./read-only-decision-trace.mjs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

async function closeLedger(ledger, milliseconds = 3_000) {
  let timer;
  try {
    await Promise.race([Promise.resolve().then(() => ledger.close()), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Diagnostic cleanup deadline exceeded.")), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

async function completeOutput(stdout, text, milliseconds) {
  let timer, onError;
  try {
    await new Promise((resolve, reject) => {
      onError = reject;
      stdout.on?.("error", onError);
      timer = setTimeout(() => reject(new Error("Diagnostic output deadline exceeded.")), milliseconds);
      stdout.write(text, error => error ? reject(error) : resolve());
    });
  } finally {
    clearTimeout(timer);
    // Writable error events can follow their write callback in the next tick.
    setImmediate(() => stdout.removeListener?.("error", onError));
  }
}

/** Importing this module performs no environment reads, connections or output. */
export async function runDecisionTrace({
  loadConfig = requirePreviewDiagnosticEnvironment,
  createLedger = config => new PreviewLedger(config.databaseUrl, { maxConnections: 1, connectionTimeoutMs: 3_000 }),
  createGitHub = config => new GitHubClient({ readToken: config.githubReadToken, statusToken: null, repository: config.repository }),
  trace = readOnlyDecisionTrace,
  stdout = process.stdout,
  stderr = process.stderr,
  cleanup = closeLedger,
  cleanupTimeoutMs = 3_000,
  outputTimeoutMs = 3_000,
} = {}) {
  let ledger;
  try {
    if (!Number.isSafeInteger(outputTimeoutMs) || outputTimeoutMs < 1 || outputTimeoutMs > 30_000) throw new Error("Invalid diagnostic output deadline.");
    const config = loadConfig();
    // Only the credentials needed by each read capability cross its boundary.
    ledger = createLedger({ databaseUrl: config.databaseUrl });
    const github = createGitHub({ githubReadToken: config.githubReadToken, repository: config.repository });
    let result;
    try {
      result = await trace({ ledger, github, mode: config.mode, iosNativeBackfillSha: config.iosNativeBackfillSha ?? null });
    } finally {
      const owned = ledger;
      ledger = null;
      await cleanup(owned, cleanupTimeoutMs);
    }
    // A successful trace is emitted only after database cleanup succeeds.
    await completeOutput(stdout, `${JSON.stringify(result, null, 2)}\n`, outputTimeoutMs);
    return 0;
  } catch {
    if (ledger) { try { await cleanup(ledger, cleanupTimeoutMs); } catch { /* Fail closed below. */ } }
    // Database/provider error strings can contain credentials or private URLs.
    stderr.write("Preview read-only decision trace failed; no successful trace was confirmed.\n");
    return 1;
  }
}

/** Only the explicitly invoked diagnostic process owns this terminal bound. */
export async function runDecisionProcess({ run = runDecisionTrace, stdout = process.stdout, stderr = process.stderr,
  schedule = (callback, delay) => { const timer = setTimeout(callback, delay); return () => clearTimeout(timer); },
} = {}) {
  let expired = false, cancel;
  try {
    return await Promise.race([
      Promise.resolve().then(() => run({
        stdout: { write(text, callback) {
          if (expired) { callback?.(new Error("Diagnostic expired.")); return false; }
          return stdout.write(text, callback);
        }, on: (...args) => stdout.on?.(...args), removeListener: (...args) => stdout.removeListener?.(...args) },
        stderr: { write(text) { if (!expired) stderr.write(text); } },
      })),
      new Promise(resolve => { cancel = schedule(() => {
        expired = true;
        stderr.write("Preview read-only decision trace deadline exceeded; no successful trace was confirmed.\n");
        resolve(1);
      }, 60_000); }),
    ]);
  } catch {
    expired = true;
    stderr.write("Preview read-only decision trace failed; no successful trace was confirmed.\n");
    return 1;
  } finally { cancel?.(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const status = await runDecisionProcess();
  // Closes only this dedicated diagnostic's handles/connection on failure.
  if (status !== 0) process.exit(1);
}
