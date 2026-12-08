export const savedMutationCommandHeader = "x-kurioticket-saved-mutation";
export const savedMutationSearchHeader = "x-kurioticket-saved-mutation-search";
export const savedMutationSessionHeader = "x-kurioticket-saved-mutation-session";
export const savedMutationCapabilityHeader = "x-kurioticket-saved-mutation-protocol";
export const savedMutationClockHeader = "x-kurioticket-saved-mutation-clock";
export const savedMutationCapability = "1";

const commandLifetimeMs = 24 * 60 * 60_000;
const maximumClockLeadMs = 60_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const searchUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function savedMutationSearchReference(value: unknown): string | undefined {
  if (typeof value === "string" && searchUuid.test(value)) return value.toLowerCase();
}

export function isSavedMutationReceipt(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

export function savedMutationCommandKey(id: string, now = Date.now()): string {
  return `${now}.${id.toLowerCase()}`;
}

// Use only after the issuing server explicitly rejected the original key
// before execution. An ambiguous response must replay the original key.
export function correctedSavedMutationCommandKey(key: string, serverClock: string | null) {
  const id = key.split(".")[1];
  if (!isSavedMutationReceipt(id) || !serverClock || !/^\d{13}$/.test(serverClock)) return null;
  const corrected = savedMutationCommandKey(id, Number(serverClock));
  return corrected === key ? null : corrected;
}

export function parseSavedMutationCommandKey(value: string, now = Date.now()) {
  const match = /^(\d{13})\.([\da-f-]{36})$/i.exec(value);
  if (!match || !isSavedMutationReceipt(match[2])) return null;
  const issuedAt = Number(match[1]);
  const expiry = issuedAt + commandLifetimeMs;
  // Once a command record can expire, its key cannot authorize a new write.
  if (issuedAt > now + maximumClockLeadMs || expiry <= now) return null;
  return { key: savedMutationCommandKey(match[2], issuedAt), expiresAt: new Date(expiry) };
}
