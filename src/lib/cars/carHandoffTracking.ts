import { browserActivityConfirmationHeaders } from "@/lib/analyticsConsentClient";

/** Preserve verified operational click accounting while optional Visitor attribution requires confirmation. */
export function recordCarHandoffClick(resultId: string, offerId: string, sourcePage: "car-results" | "car-details", requestId?: string | null, correlationProof?: string) {
  if (typeof navigator === "undefined") return;
  try {
    const payload = JSON.stringify({
      resultId, offerId, sourcePage,
      ...(requestId ? { requestId } : {}),
      ...(correlationProof ? { correlationProof } : {}),
      handoffId: crypto.randomUUID(),
    });
    const confirmation = browserActivityConfirmationHeaders();
    // Beacon cannot attach a confirmation header. Keep it only for the existing
    // operational click when no optional Visitor confirmation is available.
    if (Object.keys(confirmation).length === 0 && navigator.sendBeacon?.("/api/cars/handoff", new Blob([payload], { type: "application/json" }))) return;
    void fetch("/api/cars/handoff", {
      method: "POST", credentials: "same-origin", keepalive: true, referrerPolicy: "origin",
      headers: { "Content-Type": "application/json", ...confirmation }, body: payload,
    }).catch(() => {});
  } catch {
    // Optional analytics must not block any existing provider clickout.
  }
}
