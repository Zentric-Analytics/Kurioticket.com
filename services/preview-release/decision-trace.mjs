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
} = {}) {
  let ledger;
  try {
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
    stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } catch {
    if (ledger) { try { await cleanup(ledger, cleanupTimeoutMs); } catch { /* Fail closed below. */ } }
    // Database/provider error strings can contain credentials or private URLs.
    stderr.write("Preview read-only decision trace failed; no successful trace was emitted.\n");
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await runDecisionTrace();
}
