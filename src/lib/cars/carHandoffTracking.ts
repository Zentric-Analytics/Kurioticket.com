import { browserActivityConfirmationHeaders } from "@/lib/analyticsConsentClient";
import type { OperationalHandoffReference } from "@/lib/operationalHandoffContext";
import { resultHandoffProtocol, resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";

/** Preserve verified operational click accounting while optional Visitor attribution requires confirmation. */
export function recordCarHandoffClick(resultId: string, offerId: string, sourcePage: "car-results" | "car-details", requestId?: string | null, reference?: OperationalHandoffReference) {
  if (typeof navigator === "undefined") return;
  try {
    const { correlationProof, resultHandoffAuthorization } = reference ?? {};
    const payload = JSON.stringify({
      resultId, offerId, sourcePage,
      ...(requestId ? { requestId } : {}),
      ...(resultHandoffAuthorization ? { resultHandoffAuthorization } : correlationProof ? { correlationProof } : {}),
      handoffId: crypto.randomUUID(),
    });
    const confirmation = browserActivityConfirmationHeaders();
    // Beacon cannot attach the v2 protocol or optional Visitor confirmation.
    if (!resultHandoffAuthorization && Object.keys(confirmation).length === 0
      && navigator.sendBeacon?.("/api/cars/handoff", new Blob([payload], { type: "application/json" }))) return;
    void fetch("/api/cars/handoff", {
      method: "POST", credentials: "same-origin", keepalive: true, referrerPolicy: "origin",
      headers: { "Content-Type": "application/json", [resultHandoffProtocolHeader]: resultHandoffProtocol, ...confirmation }, body: payload,
    }).catch(() => {});
  } catch {
    // Optional analytics must not block any existing provider clickout.
  }
}
