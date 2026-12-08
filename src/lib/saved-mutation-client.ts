import {
  correctedSavedMutationCommandKey,
  isSavedMutationReceipt,
  savedMutationCapability,
  savedMutationCapabilityHeader,
  savedMutationClockHeader,
  savedMutationCommandHeader,
  savedMutationCommandKey,
  savedMutationSearchHeader,
  savedMutationSearchReference,
  savedMutationSessionHeader,
} from "@/shared/savedMutationProtocol";

type SavedItemMutation = Record<string, unknown> & { type: "flight" | "hotel" | "car" | "search" };
export type SavedMutationSearchScope = {
  searchRequestId: string | null;
  isCurrentSearch: () => boolean;
};

export function readSavedMutationReceipt(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object" || !("mutationReceipt" in payload)) return;
  if (isSavedMutationReceipt(payload.mutationReceipt)) return payload.mutationReceipt;
}

export async function requestSavedItemMutation(
  method: "POST" | "DELETE", payload: SavedItemMutation, accountSessionId?: string | null, scope?: SavedMutationSearchScope,
) {
  const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json" });
  const key = accountSessionId && typeof globalThis.crypto?.randomUUID === "function"
    ? savedMutationCommandKey(globalThis.crypto.randomUUID()) : null;
  const search = key && payload.type !== "search" && scope?.isCurrentSearch()
    ? savedMutationSearchReference(scope.searchRequestId) : undefined;
  if (key && accountSessionId) {
    headers.set(savedMutationCommandHeader, key);
    headers.set(savedMutationSessionHeader, accountSessionId);
    if (search) headers.set(savedMutationSearchHeader, search);
  }
  const scopeAllowsRetry = () => !search || scope?.isCurrentSearch() === true;
  const init = { method, headers, body: JSON.stringify(payload) };
  let response: Response;
  try {
    response = await fetch("/api/dashboard/saved", init);
  } catch (error) {
    if (!key || !(error instanceof TypeError) || !scopeAllowsRetry()) throw error;
    // A fresh, authenticated read prevents replay against an older server.
    // Both commands also require the original account session on the server.
    const capability = await fetch(`/api/dashboard/saved?type=${payload.type}`, {
      cache: "no-store", headers: { Accept: "application/json" },
    }).catch(() => null);
    if (!capability?.ok || capability.headers.get(savedMutationCapabilityHeader) !== savedMutationCapability || !scopeAllowsRetry()) throw error;
    return fetch("/api/dashboard/saved", init);
  }
  const corrected = key && response.status === 400
    ? correctedSavedMutationCommandKey(key, response.headers.get(savedMutationClockHeader)) : null;
  // A sent scope belongs to the original command. A new key cannot carry it
  // into a consent generation or result context that has since changed.
  if (!corrected || !scopeAllowsRetry()) return response;
  const correctedHeaders = new Headers(headers);
  correctedHeaders.set(savedMutationCommandHeader, corrected);
  return fetch("/api/dashboard/saved", { ...init, headers: correctedHeaders });
}
