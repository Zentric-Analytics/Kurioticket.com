import { trustedNetworkLocationEdge } from "./botEdge";
import { isIsoCountryCode } from "./geo/context";
import { resolveIpinfoLiteCountryContext } from "./geo/ipinfo";
import { createLocationLookupCache } from "./geo/locationLookupCache";
import { recordNetworkLocationIngress } from "./networkLocationDiagnostics";
import { verifiedStagingRenderLocationIp } from "./renderNetworkLocationIngress";
import {
  createNetworkLocationObservation,
  createStoredNetworkLocationObservation,
  readStoredNetworkLocationObservation,
  type NetworkLocationIngress,
  type StoredNetworkLocationObservation,
} from "./networkLocationObservation";

/** Request-local evidence. Apply collection and retention authorization before persistence. */
export type NetworkLocationEvidence = Readonly<{
  observation: StoredNetworkLocationObservation | null;
  publicIp: string | null;
  observedAt: string;
  ingress?: NetworkLocationIngress;
  /** Legacy signed country for the existing bot-specific writer. */
  signedEdgeCountry?: string;
}>;

type Providers = { allowIpinfo?: boolean };

export function getNetworkLocationEvidence(request: Request, observedAt: Date): NetworkLocationEvidence {
  if (!Number.isFinite(+observedAt)) {
    recordNetworkLocationIngress("unavailable");
    return { observation: null, publicIp: null, observedAt: "" };
  }
  const time = observedAt.toISOString();
  const edge = trustedNetworkLocationEdge(request);
  const publicIp = edge ? edge.publicIp : verifiedStagingRenderLocationIp(request);
  const ingress = edge ? "authenticated-edge" : publicIp ? "verified-render" : undefined;
  const observation = publicIp && ingress ? createStoredNetworkLocationObservation({
    publicIp, observedAt: time, ingress, countryCode: null, resolvedAt: null, source: null,
  }) : edge ? createNetworkLocationObservation({ countryCode: edge.countryCode, observedAt: time, source: "edge" }) : null;
  const signedEdgeCountry = observation?.version === 2 && edge?.countryCode && isIsoCountryCode(edge.countryCode)
    ? edge.countryCode : null;
  recordNetworkLocationIngress((observation && ingress) || "unavailable");
  return { observation, publicIp: observation?.version === 2 ? observation.publicIp : null, observedAt: time,
    ...(observation && ingress ? { ingress } : {}), ...(signedEdgeCountry ? { signedEdgeCountry } : {}) };
}

function exactObservation(evidence: NetworkLocationEvidence) {
  const observation = readStoredNetworkLocationObservation(evidence.observation);
  if (!observation || observation.observedAt !== evidence.observedAt) return null;
  if (observation.version === 1) {
    return evidence.publicIp === null && evidence.ingress === "authenticated-edge" && observation.source === "edge"
      ? observation : null;
  }
  return observation.publicIp === evidence.publicIp && observation.ingress === evidence.ingress ? observation : null;
}

function canEnrich(observation: StoredNetworkLocationObservation | null, providers: Providers) {
  return observation?.version === 2 && !observation.countryCode && providers.allowIpinfo === true && Boolean(process.env.IPINFO_TOKEN?.trim());
}

export function networkLocationCanEnrich(evidence: NetworkLocationEvidence, providers: Providers = {}) {
  return canEnrich(exactObservation(evidence), providers);
}

const countryLookupTimeoutMs = 700;
const countryCache = createLocationLookupCache<string>({
  maxEntries: 2048, maxPending: 4, maxRequests: 60, deadlineMs: countryLookupTimeoutMs,
  positiveTtlMs: () => 300_000, negativeTtlMs: 15_000, diagnostics: "ipinfo-lite",
});

export async function resolveNetworkLocation(
  evidence: NetworkLocationEvidence, providers: Providers = {},
): Promise<StoredNetworkLocationObservation | null> {
  const observation = exactObservation(evidence);
  if (observation?.version !== 2 || !canEnrich(observation, providers)) return observation;

  const countryCode = await countryCache(observation.publicIp, async (address, signal) => {
    const context = await resolveIpinfoLiteCountryContext(address, { allowMeFallback: false, signal });
    const value = context?.countryCode ?? null;
    return { value, outcome: value ? "success" : "failure" };
  });
  if (!countryCode) return observation;
  return createStoredNetworkLocationObservation({
    ...observation, countryCode, resolvedAt: new Date().toISOString(), source: "ipinfo-lite",
  }) ?? observation;
}
