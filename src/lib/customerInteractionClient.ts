"use client";

import { getConfirmedBrowserAnalyticsSignal } from "@/lib/analyticsConsentClient";
import { deliverCustomerActivity } from "@/lib/customerActivityDelivery";
import { journeyRequestId } from "@/lib/journeyEventClient";
import { customerWebSectionHost, pageViewKey, type PageViewKey } from "@/lib/pageViewCatalog";
import type { JourneyObservedResult } from "@/lib/search-journey";
import { isSavedMutationReceipt } from "@/shared/savedMutationProtocol";

type Action = "local_saved" | "local_unsaved" | "share_link_copied" | "share_sheet_completed";
type SavedAction = "saved_item_confirmed" | "saved_item_removed";
type Product = "FLIGHT" | "HOTEL" | "CAR";
export const beginCustomerInteraction = getConfirmedBrowserAnalyticsSignal;

export function customerResultReference(resultId: string) {
  if (!resultId || resultId.length > 4096) return null;
  if (/^[a-zA-Z0-9._:-]{1,128}$/.test(resultId)) return resultId;
  return window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(resultId)).then(hash =>
    Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join(""));
}

type ResultInteraction = { product: Product; resultId: string; observedResult?: JourneyObservedResult };
type SavedResultInteraction = ResultInteraction & { action: SavedAction; mutationReceipt?: string };

/** Capture the already eligible search before the account mutation starts. */
export function beginSavedResultInteraction(readRequestId: () => string | null | undefined) {
  const consent = beginCustomerInteraction();
  function currentRequestId() {
    if (!consent || consent.aborted || beginCustomerInteraction() !== consent) return null;
    try { return journeyRequestId(readRequestId()); }
    catch { return null; }
  }
  const originalRequestId = currentRequestId();
  let invalidated = originalRequestId === null;
  const isCurrentSearch = () => {
    if (!invalidated && currentRequestId() !== originalRequestId) invalidated = true;
    return !invalidated;
  };
  return {
    prepare() {
      // Resolve immediately before sending the mutation. A lookup performed by
      // the business operation may have outlived this exact search or consent.
      const searchRequestId = isCurrentSearch() ? originalRequestId : null;
      return {
        searchRequestId,
        isCurrentSearch,
        record({ mutationReceipt, ...input }: SavedResultInteraction) {
          if (!searchRequestId || !isSavedMutationReceipt(mutationReceipt)) return;
          recordResultInteraction(consent, { ...input, requestId: searchRequestId, mutationReceipt }, isCurrentSearch);
        },
      };
    },
  };
}

/** Record committed in-page selections through the existing page history. */
export function recordCustomerSectionVisit(previousPageKey: PageViewKey, pageKey: PageViewKey): void {
  const consent = getConfirmedBrowserAnalyticsSignal();
  if (!consent || previousPageKey === pageKey || document.visibilityState !== "visible") return;
  const host = customerWebSectionHost(pageKey);
  if (!host || (previousPageKey !== host && customerWebSectionHost(previousPageKey) !== host)
    || pageViewKey(window.location.pathname, "web") !== host) return;
  try {
    const payload = { eventId: window.crypto.randomUUID(), pageKey, previousPageKey };
    deliverCustomerActivity("/api/activity/page-views", payload, consent);
  } catch { /* Section changes always work without optional analytics. */ }
}

/** Optional observed interactions. No raw travel query, share URL, account ID,
 * or browser fingerprint is transmitted. The server independently establishes
 * consent and ownership before writing a record.
 */
export function recordCustomerInteraction(consent: AbortSignal | null, input: ResultInteraction & {
  action: Action; requestId?: string | null;
}): void {
  recordResultInteraction(consent, input);
}

function recordResultInteraction(consent: AbortSignal | null, input: ResultInteraction & {
  action: Action | SavedAction; requestId?: string | null; mutationReceipt?: string;
}, isCurrentSearch?: () => boolean): void {
  if (!consent || consent.aborted || consent !== getConfirmedBrowserAnalyticsSignal()) return;
  try {
    const reference = customerResultReference(input.resultId);
    if (!reference) return;
    const eventId = window.crypto.randomUUID();
    // Provider result IDs may contain opaque punctuation or exceed the API's
    // public reference limit. Hash those rather than transmitting raw payloads.
    void (async () => {
      const resultId = typeof reference === "string" ? reference : await reference;
      if (consent.aborted || consent !== getConfirmedBrowserAnalyticsSignal() || (isCurrentSearch && !isCurrentSearch())) return;
      const requestId = journeyRequestId(input.requestId);
      const payload = { action: input.action, product: input.product, resultId, eventId,
        ...(requestId ? { requestId } : {}),
        ...(input.mutationReceipt ? { mutationReceipt: input.mutationReceipt } : {}),
        ...(input.observedResult && /^[A-Z]{3}$/.test(input.observedResult.currency)
          && Number.isFinite(input.observedResult.amount) && input.observedResult.amount > 0
          && /^[^\u0000-\u001f\u007f<>]{1,100}$/.test(input.observedResult.provider)
          && /^[^\u0000-\u001f\u007f<>]{1,120}$/.test(input.observedResult.label)
          ? { observedResult: input.observedResult } : {}) };
      deliverCustomerActivity("/api/activity/interactions", payload, consent);
    })().catch(() => undefined);
  } catch {
    // Local saves and sharing must continue without optional analytics.
  }
}
