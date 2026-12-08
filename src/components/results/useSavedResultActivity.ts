"use client";

import { useLayoutEffect, useRef } from "react";
import { beginSavedResultInteraction } from "@/lib/customerInteractionClient";

type SearchReference = string | null | undefined | (() => string | null | undefined);

function readSearchReference(reference: SearchReference) {
  return typeof reference === "function" ? reference() : reference;
}

export function useSavedResultActivity(selectionKey: string, requestId: SearchReference, accountSessionId?: string | null,
  captureSearchReference?: () => () => string | null) {
  const current = useRef({ selectionKey, requestId, accountSessionId });
  useLayoutEffect(() => {
    current.current = { selectionKey, requestId, accountSessionId };
    return () => { current.current = { selectionKey: "", requestId: null, accountSessionId: null }; };
  }, [selectionKey, requestId, accountSessionId]);

  return () => {
    const captured = captureSearchReference?.();
    return beginSavedResultInteraction(() => {
      const latest = current.current;
      if (!accountSessionId || accountSessionId !== latest.accountSessionId || selectionKey !== latest.selectionKey) return null;
      const reference = captured ? captured() : readSearchReference(requestId);
      if ((captured || latest.requestId !== requestId) && readSearchReference(latest.requestId) !== reference) return null;
      return reference;
    });
  };
}
