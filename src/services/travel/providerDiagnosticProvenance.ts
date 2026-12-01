import { randomUUID } from "node:crypto";

// Only a random operational epoch is shared globally; no salts, keys or user IDs.
const processState = globalThis as typeof globalThis & { __kurioticketSearchDiagnosticEpoch?: string };
const processEpoch = processState.__kurioticketSearchDiagnosticEpoch ??= randomUUID();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Operator declaration, not proof that a credential stayed unchanged. */
export function providerDiagnosticProvenance(env: Record<string, string | undefined> = process.env) {
  const commit = env.RENDER_GIT_COMMIT?.trim();
  const revision = env.TRAVEL_DIAGNOSTIC_CONFIG_REVISION?.trim();
  return {
    processEpoch,
    processId: process.pid,
    ...(commit && /^[0-9a-f]{40}$/i.test(commit) ? { sourceCommit: commit.toLowerCase() } : {}),
    declaredConfigurationRevision: revision && uuid.test(revision) ? revision.toLowerCase() : "unavailable",
    credentialRevision: "unattested" as const,
  };
}
