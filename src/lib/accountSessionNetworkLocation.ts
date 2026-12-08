import { formatNetworkLocation, readNetworkLocationObservation } from "./networkLocationObservation";
import { countryNameToCountryCode, isIsoCountryCode } from "./geo/context";

export function projectAccountSessionLocation(row: {
  networkLocation?: unknown;
  networkLocationObservedAt?: Date | null;
  locationLabel?: string | null;
}): { locationLabel: string | null; locationObservedAt: Date | null } {
  const observed = readNetworkLocationObservation(row.networkLocation);
  const at = row.networkLocationObservedAt;
  if (observed && at instanceof Date && +at === Date.parse(observed.observedAt)) {
    return { locationLabel: formatNetworkLocation(observed), locationObservedAt: at };
  }
  const legacy = row.locationLabel?.trim();
  if (!legacy || !/^[\p{L}\p{M} .,'’()&-]{2,160}$/u.test(legacy)) return { locationLabel: null, locationObservedAt: null };
  const country = countryNameToCountryCode(legacy) ?? countryNameToCountryCode(legacy.split(", ").at(-1));
  const locationLabel = isIsoCountryCode(country) ? legacy : null;
  return { locationLabel, locationObservedAt: null };
}
