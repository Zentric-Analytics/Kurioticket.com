import { networkLocationRecordedIp, readNetworkLocationObservation } from "./networkLocationObservation";
import { formatNetworkLocation } from "./networkLocationPresentation";
import { countryCodeToCountryName, countryNameToCountryCode, isIsoCountryCode } from "./geo/context";
import type { AdminNetworkIpReference } from "./adminNetworkIpReference";

type AccountSessionLocation = { locationLabel: string | null; locationObservedAt: Date | null; ipAddressAvailable?: true };

export function projectAccountSessionLocation(row: {
  networkLocation?: unknown;
  networkLocationObservedAt?: Date | null;
  locationLabel?: string | null;
}): AccountSessionLocation {
  const at = row.networkLocationObservedAt;
  if (row.networkLocation != null || at != null) {
    const observed = readNetworkLocationObservation(row.networkLocation);
    if (observed && at instanceof Date && +at === Date.parse(observed.observedAt)) {
      return { locationLabel: formatNetworkLocation(observed), locationObservedAt: at,
        ...(networkLocationRecordedIp(row.networkLocation) ? { ipAddressAvailable: true } : {}) };
    }
    // The structured writer also writes locationLabel. A malformed pair cannot
    // promote its derived label to an independently recorded legacy location.
    return { locationLabel: null, locationObservedAt: null };
  }
  const legacy = typeof row.locationLabel === "string" ? row.locationLabel.trim() : null;
  if (!legacy || !/^[\p{L}\p{M} .,'’()&-]{2,160}$/u.test(legacy)) return { locationLabel: null, locationObservedAt: null };
  const country = countryNameToCountryCode(legacy);
  const locationLabel = isIsoCountryCode(country) ? countryCodeToCountryName(country) ?? null : null;
  return { locationLabel, locationObservedAt: null };
}

export function accountSessionIpReference(id: string, location: AccountSessionLocation): AdminNetworkIpReference | undefined {
  return location.ipAddressAvailable && location.locationObservedAt
    ? { kind: "account-session", id, observedAt: location.locationObservedAt.toISOString() } : undefined;
}
