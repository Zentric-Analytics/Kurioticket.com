import {
  correctedSavedMutationCommandKey,
  isSavedMutationReceipt,
  savedMutationCapability,
  savedMutationCapabilityHeader,
  savedMutationClockHeader,
  savedMutationCommandHeader,
  savedMutationCommandKey,
  savedMutationSessionHeader,
} from "@/shared/savedMutationProtocol";

type SavedItemMutation = Record<string, unknown> & { type: "flight" | "hotel" | "car" | "search" };

export function readSavedMutationReceipt(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object" || !("mutationReceipt" in payload)) return;
  if (isSavedMutationReceipt(payload.mutationReceipt)) return payload.mutationReceipt;
}

export async function requestSavedItemMutation(
  method: "POST" | "DELETE", payload: SavedItemMutation, accountSessionId?: string | null,
) {
  const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json" });
  const key = accountSessionId && typeof globalThis.crypto?.randomUUID === "function"
    ? savedMutationCommandKey(globalThis.crypto.randomUUID()) : null;
  if (key && accountSessionId) {
    headers.set(savedMutationCommandHeader, key);
    headers.set(savedMutationSessionHeader, accountSessionId);
  }
  const init = { method, headers, body: JSON.stringify(payload) };
  let response: Response;
  try {
    response = await fetch("/api/dashboard/saved", init);
  } catch (error) {
    if (!key || !(error instanceof TypeError)) throw error;
    // A fresh, authenticated read prevents replay against an older server.
    // Both commands also require the original account session on the server.
    const capability = await fetch(`/api/dashboard/saved?type=${payload.type}`, {
      cache: "no-store", headers: { Accept: "application/json" },
    }).catch(() => null);
    if (!capability?.ok || capability.headers.get(savedMutationCapabilityHeader) !== savedMutationCapability) throw error;
    return fetch("/api/dashboard/saved", init);
  }
  const corrected = key && response.status === 400
    ? correctedSavedMutationCommandKey(key, response.headers.get(savedMutationClockHeader)) : null;
  if (!corrected) return response;
  const correctedHeaders = new Headers(headers);
  correctedHeaders.set(savedMutationCommandHeader, corrected);
  return fetch("/api/dashboard/saved", { ...init, headers: correctedHeaders });
}
