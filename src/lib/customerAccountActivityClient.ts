"use client";

import { getConfirmedBrowserAnalyticsProof } from "@/lib/analyticsConsentClient";
import { customerAccountActivityHeader } from "@/lib/customerAccountActivity";
import { analyticsConfirmationHeader } from "@/lib/visitor-consent-constants";

/** Call at an explicit save. The account handler owns its outcome. */
export function customerAccountActivityHeaders(): Record<string, string> {
  const proof = getConfirmedBrowserAnalyticsProof();
  if (!proof || typeof globalThis.crypto?.randomUUID !== "function") return {};
  return {
    [customerAccountActivityHeader]: globalThis.crypto.randomUUID(),
    [analyticsConfirmationHeader]: proof,
  };
}
