"use client";

import { useLayoutEffect, useRef } from "react";
import { getConfirmedBrowserAnalyticsSignal } from "@/lib/analyticsConsentClient";
import type { PriceAlertSearchIntent } from "@/lib/price-alerts/priceAlertMutationClient";
import { priceAlertMutationSearchReference } from "@/shared/priceAlertMutationProtocol";

type Reference = string | null | undefined | (() => string | null | undefined);

function readReference(value: Reference) {
  try { return priceAlertMutationSearchReference(typeof value === "function" ? value() : value); }
  catch { return undefined; }
}

function locationKey() {
  return window.location.pathname + window.location.search;
}

export function usePriceAlertSearchIntent({ product, contextKey, searchReference, captureSearchReference, resultId, accountSessionId }: {
  product: PriceAlertSearchIntent["product"];
  contextKey: string;
  searchReference: Reference;
  captureSearchReference?: () => () => string | null;
  resultId?: string;
  accountSessionId?: string;
}) {
  const latest = useRef({ contextKey, searchReference, resultId, accountSessionId });
  useLayoutEffect(() => {
    latest.current = { contextKey, searchReference, resultId, accountSessionId };
    return () => { latest.current = { contextKey: "", searchReference: null, resultId: undefined, accountSessionId: undefined }; };
  }, [contextKey, searchReference, resultId, accountSessionId]);

  return (): PriceAlertSearchIntent | undefined => {
    const consent = getConfirmedBrowserAnalyticsSignal();
    if (!contextKey || !accountSessionId || !consent || document.visibilityState !== "visible") return;
    const captured = captureSearchReference?.();
    const requestId = readReference(captured ?? searchReference);
    if (!requestId || (product !== "FLIGHT" && !resultId)) return;
    const location = locationKey();
    let invalidated = false;
    const isCurrent = () => {
      if (!invalidated) {
        const current = latest.current;
        invalidated = consent.aborted || getConfirmedBrowserAnalyticsSignal() !== consent || locationKey() !== location
          || current.accountSessionId !== accountSessionId || current.contextKey !== contextKey || current.resultId !== resultId
          || readReference(current.searchReference) !== requestId || (captured !== undefined && readReference(captured) !== requestId);
      }
      return !invalidated;
    };
    if (isCurrent()) return { product, requestId, resultId, consent, isCurrent };
  };
}
