import { isIsoCountryCode, normalizeCountryCode } from "@/lib/geo/context";
import { publicVisitorIp } from "@/lib/geo/ipinfo";
import { networkLocationTimestamp, readNetworkLocationObservation, type NetworkLocationObservation } from "@/lib/networkLocationObservation";
import { getNetworkLocationEvidence, type NetworkLocationEvidence } from "@/lib/networkLocationResolution";
import { customerObservedPlatform } from "@/lib/activityTrackingContract";
import type { DealsProduct } from "@/lib/deals/dealsSearchParams";

export type SearchNetworkObservation = { ipAddress: string | null; countryCode: string | null };
export type RecordedSearchGeography = {
  observation: NetworkLocationObservation | null;
  /** A legacy country may have no independently recorded observation time. */
  countryCode: string | null;
};
export type PackageStageLocationCapture = { product: DealsProduct; captureId: string };

/** Carry trusted search-time evidence privately to the history writer. */
export function searchNetworkObservation(request: Request, observedAt = new Date()) {
  const evidence = getNetworkLocationEvidence(request, observedAt);
  const webClass = customerObservedPlatform(request, false, "WEB");
  return {
    ...(evidence.publicIp || evidence.observation ? { searchNetworkEvidence: evidence } : {}),
    searchNetworkWebPlatform: webClass === "Mobile web (reported)" ? "mobile" as const
      : webClass === "Desktop web (reported)" ? "desktop" as const : undefined,
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function searchEvidenceLocation(evidence: NetworkLocationEvidence) {
  const observation = readNetworkLocationObservation(evidence.observation);
  return observation?.observedAt === evidence.observedAt ? observation : null;
}

/** Validate older records without deriving a location timestamp from row creation. */
export function recordedSearchNetwork(query: unknown): SearchNetworkObservation {
  const value = record(record(query).searchNetwork);
  const ipAddress = typeof value.ipAddress === "string" ? publicVisitorIp(value.ipAddress) : null;
  return { ipAddress, countryCode: recordedCountry(value) };
}

function recordedCountry(value: Record<string, unknown>) {
  const country = typeof value.countryCode === "string" ? normalizeCountryCode(value.countryCode) : undefined;
  return country && isIsoCountryCode(country) ? country : null;
}

export function recordedSearchLocation(query: unknown) {
  return readNetworkLocationObservation(record(query).networkLocation);
}

/** Safe for an authorized record detail. The full address is never projected. */
export function recordedSearchGeography(query: unknown): RecordedSearchGeography {
  const stored = record(query);
  const observation = recordedSearchLocation(stored);
  return { observation, countryCode: observation?.countryCode ?? recordedCountry(record(stored.searchNetwork)) };
}

function packageStageLocationEntry(query: unknown, product: DealsProduct) {
  const stored = record(query);
  const component = record(record(stored.packageComponents)[product]);
  const location = record(record(stored.packageStageLocations)[product]);
  if (component.outcome === "not_run" || typeof component.observedAtMs !== "number" ||
      component.observedAtMs !== location.componentObservedAtMs || component.requestId !== location.componentRequestId) return null;
  return location;
}

export function recordedPackageStageLocation(query: unknown, product: DealsProduct) {
  return readNetworkLocationObservation(packageStageLocationEntry(query, product)?.observation);
}

export function hasPackageStageLocationCapture(query: unknown, capture: PackageStageLocationCapture) {
  return packageStageLocationEntry(query, capture.product)?.captureId === capture.captureId;
}

/** Keep each stage's geography with the selected execution. A newer attempt
 * without verified evidence must not display the previous attempt's location. */
export function withPackageStageLocation(
  query: Record<string, unknown>, { product, captureId }: PackageStageLocationCapture, evidence?: NetworkLocationEvidence,
) {
  if (!evidence && !query.packageStageLocations) return query;
  const stages = { ...record(query.packageStageLocations) };
  const component = record(record(query.packageComponents)[product]);
  if (evidence && typeof component.observedAtMs === "number") stages[product] = {
    captureId, componentObservedAtMs: component.observedAtMs, componentRequestId: component.requestId ?? null,
    observation: searchEvidenceLocation(evidence),
  };
  else delete stages[product];
  return { ...query, packageStageLocations: stages };
}

/** Raw addresses remain in the established private field of counted searches. */
export function retainedSearchNetworkIp(evidence: NetworkLocationEvidence, countAsSearch: boolean) {
  return countAsSearch && evidence.ingress !== "verified-render" ? publicVisitorIp(evidence.publicIp) : null;
}

export function searchNetworkMetadata(evidence: NetworkLocationEvidence, countAsSearch: boolean) {
  const observation = searchEvidenceLocation(evidence);
  const ipAddress = retainedSearchNetworkIp(evidence, countAsSearch);
  if (!observation && evidence.ingress === "verified-render") {
    const observedAt = networkLocationTimestamp(evidence.observedAt);
    // Mark the exact accepted capture while resolution is pending without keeping
    // the Render address. This field is never read as a successful observation.
    return observedAt ? { pendingNetworkObservationAt: observedAt } : {};
  }
  if (!ipAddress && !observation) return {};
  return {
    searchNetwork: { ipAddress, countryCode: observation?.countryCode ?? null },
    ...(observation ? { networkLocation: observation } : {}),
  };
}
