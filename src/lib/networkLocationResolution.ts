import { trustedNetworkLocationEdge } from "./botEdge";
import { publicVisitorIp, resolveIpinfoLiteCountryContext } from "./geo/ipinfo";
import { createLocationLookupCache } from "./geo/locationLookupCache";
import { adminMaxMindAvailable, resolveAdminMaxMindLocation } from "./geo/maxmind";
import { recordNetworkLocationIngress } from "./networkLocationDiagnostics";
import { verifiedStagingRenderLocationIp } from "./renderNetworkLocationIngress";
import {
  createNetworkLocationObservation,
  networkGeographyKey,
  networkLocationTimestamp,
  readNetworkLocationObservation,
  type NetworkLocationObservation,
} from "./networkLocationObservation";

/** Request-local inputs only. Persist the observation and handle any allowed IP storage separately. */
export type NetworkLocationEvidence = Readonly<{
  observation: NetworkLocationObservation | null;
  publicIp: string | null;
  observedAt: string;
  ingress?: "authenticated-edge" | "verified-render";
}>;

type Providers = { allowMaxMind?: boolean; allowIpinfo?: boolean };

export function getNetworkLocationEvidence(request: Request, observedAt: Date): NetworkLocationEvidence {
  if (!Number.isFinite(+observedAt)) {
    recordNetworkLocationIngress("unavailable");
    return { observation: null, publicIp: null, observedAt: "" };
  }
  const time = observedAt.toISOString();
  const edge = trustedNetworkLocationEdge(request);
  const publicIp = edge ? edge.publicIp : verifiedStagingRenderLocationIp(request);
  const ingress = edge ? "authenticated-edge" : publicIp ? "verified-render" : undefined;
  recordNetworkLocationIngress(ingress ?? "unavailable");
  return {
    publicIp,
    observation: edge ? createNetworkLocationObservation({ ...edge, source: "edge", observedAt: time }) : null,
    observedAt: time,
    ...(ingress ? { ingress } : {}),
  };
}

function enrichableEdge(evidence: NetworkLocationEvidence) {
  const edge = readNetworkLocationObservation(evidence.observation);
  return edge?.source === "edge" && edge.observedAt === evidence.observedAt ? edge : null;
}

function canUseMaxMind(edge: NetworkLocationObservation | null, providers: Providers) {
  return !(edge?.city && edge.subdivisionName) && providers.allowMaxMind === true && adminMaxMindAvailable();
}

function canUseIpinfo(edge: NetworkLocationObservation | null, providers: Providers) {
  return !edge && providers.allowIpinfo === true && Boolean(process.env.IPINFO_TOKEN?.trim());
}

export function networkLocationCanEnrich(evidence: NetworkLocationEvidence, providers: Providers = {}) {
  if (!networkLocationTimestamp(evidence.observedAt) || !publicVisitorIp(evidence.publicIp)) return false;
  const edge = enrichableEdge(evidence);
  return canUseMaxMind(edge, providers) || canUseIpinfo(edge, providers);
}

const countryLookupTimeoutMs = 700;
const countryCache = createLocationLookupCache<string>({
  maxEntries: 2048, maxPending: 4, maxRequests: 60, deadlineMs: countryLookupTimeoutMs,
  positiveTtlMs: () => 300_000, negativeTtlMs: 15_000, diagnostics: "ipinfo-lite",
});

function namesMatch(left: string | null, right: string | null) {
  return Boolean(left && right && networkGeographyKey(left) === networkGeographyKey(right));
}

function withCompatibleMaxMind(edge: NetworkLocationObservation, provider: NetworkLocationObservation) {
  if (edge.countryCode !== provider.countryCode) return edge;
  const sameCity = namesMatch(edge.city, provider.city);
  if (edge.city && provider.city && !sameCity) return edge;
  const canCompareCodes = edge.subdivisionCode && provider.subdivisionCode;
  const canCompareNames = edge.subdivisionName && provider.subdivisionName;
  const sameSubdivision = canCompareCodes
    ? edge.subdivisionCode === provider.subdivisionCode
    : namesMatch(edge.subdivisionName, provider.subdivisionName);
  if ((canCompareCodes || canCompareNames) && !sameSubdivision) return edge;

  const hasEdgeSubdivision = Boolean(edge.subdivisionCode || edge.subdivisionName);
  if (hasEdgeSubdivision && !edge.city && provider.city && !sameSubdivision) {
    // City plus country is useful without a verified region. Keep the shared
    // country, but do not attach a subdivision from either uncorroborated source.
    return createNetworkLocationObservation({
      countryCode: edge.countryCode, city: provider.city,
      observedAt: edge.observedAt, resolvedAt: provider.resolvedAt, source: "edge-maxmind",
    }) ?? edge;
  }
  // Where both sources contain detail, require corroboration before mixing fields.
  const canAddSubdivision = (!hasEdgeSubdivision || sameSubdivision) && (!edge.city || sameCity || sameSubdivision);
  const canAddCity = !hasEdgeSubdivision || sameSubdivision;
  const city = edge.city ?? (canAddCity ? provider.city : null);
  const subdivisionCode = edge.subdivisionCode ?? (canAddSubdivision ? provider.subdivisionCode : null);
  const subdivisionName = edge.subdivisionName ?? (canAddSubdivision ? provider.subdivisionName : null);
  if (city === edge.city && subdivisionCode === edge.subdivisionCode && subdivisionName === edge.subdivisionName) return edge;
  return createNetworkLocationObservation({
    countryCode: edge.countryCode, city, subdivisionCode, subdivisionName,
    observedAt: edge.observedAt, resolvedAt: provider.resolvedAt, source: "edge-maxmind",
  }) ?? edge;
}

export async function resolveNetworkLocation(
  evidence: NetworkLocationEvidence, providers: Providers = {},
): Promise<NetworkLocationObservation | null> {
  const edge = enrichableEdge(evidence);
  const observedAt = networkLocationTimestamp(evidence.observedAt);
  const ip = publicVisitorIp(evidence.publicIp);
  if (!ip || !observedAt) return edge;

  if (canUseMaxMind(edge, providers)) {
    const resolved = await resolveAdminMaxMindLocation(ip);
    const maxMind = resolved ? createNetworkLocationObservation({
      ...resolved, observedAt, resolvedAt: new Date().toISOString(), source: "maxmind",
    }) : null;
    if (maxMind) return edge ? withCompatibleMaxMind(edge, maxMind) : maxMind;
  }
  if (!canUseIpinfo(edge, providers)) return edge;

  const countryCode = await countryCache(ip, async address => {
    const value = (await resolveIpinfoLiteCountryContext(address, { allowMeFallback: false, timeoutMs: countryLookupTimeoutMs }))?.countryCode ?? null;
    return { value, outcome: value ? "success" : "failure" };
  });
  return createNetworkLocationObservation({
    countryCode, observedAt, resolvedAt: new Date().toISOString(), source: "ipinfo-lite",
  });
}
