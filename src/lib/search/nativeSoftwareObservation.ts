import { randomUUID } from "node:crypto";
import { checkRateLimit } from "@/lib/rate-limit";
import { parseNativeSoftwareReport, type SearchDiagnosticProduct } from "@/shared/search/diagnostics";
import { providerDiagnosticProvenance } from "@/services/travel/providerDiagnosticProvenance";

const stagingOrigin = "https://staging.kurioticket.com";
function canonicalStagingUrl(value: string | undefined) {
  try { const url = new URL(value ?? ""); return url.origin === stagingOrigin && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash; }
  catch { return false; }
}
export function nativeSoftwareObservationEnabled(env: Record<string, string | undefined>) {
  return env.RENDER === "true" && env.RENDER_SERVICE_ID === "srv-dabmo50jo6nc73881d60"
    && env.TRAVEL_PROVIDER_MODE === "staging" && canonicalStagingUrl(env.NEXT_PUBLIC_APP_URL) && canonicalStagingUrl(env.NEXTAUTH_URL);
}
type Boundary = { kind: "bootstrap-config" } | { kind: "search"; product: SearchDiagnosticProduct; requestId: string | undefined };

/** Private operational evidence only. Never an input to access or routing. */
export function observeNativeSoftware(request: Request | undefined, boundary: Boundary,
  options: { env?: Record<string, string | undefined>; sink?: (event: Record<string, unknown>) => void; admit?: (kind: Boundary["kind"]) => boolean } = {}) {
  try {
    const env = options.env ?? process.env;
    if (!request || !nativeSoftwareObservationEnabled(env)) return;
    const software = parseNativeSoftwareReport(request.headers); if (!software) return;
    if (boundary.kind === "search" && (!boundary.requestId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(boundary.requestId)
      || !["flight", "hotel", "car"].includes(boundary.product))) return;
    const admitted = options.admit ? options.admit(boundary.kind) : checkRateLimit(
      boundary.kind === "bootstrap-config" ? "native-software-bootstrap" : "native-software-search", boundary.kind === "bootstrap-config" ? 60 : 180, 60_000).allowed;
    if (!admitted) return;
    const event = { version: 1, ...providerDiagnosticProvenance(env), boundary: boundary.kind,
      ...(boundary.kind === "bootstrap-config" ? { observationId: randomUUID() } : { requestId: boundary.requestId!.toLowerCase(), product: boundary.product }),
      reportedSoftware: software };
    if (options.sink) options.sink(event); else console.info("[search:software-provenance]", JSON.stringify(event));
  } catch { /* Optional evidence can never change the request outcome. */ }
}
