import { countryCodeToCountryName, isIsoCountryCode } from "@/lib/geo/context";
import { formatNetworkLocation, type NetworkLocationObservation } from "@/lib/networkLocationObservation";
import { AdminNetworkLocation } from "./AdminNetworkLocation";

export function AdminNetworkLocationValue({ observation, countryCode, timeZone }: {
  observation?: NetworkLocationObservation | null;
  countryCode?: string | null;
  timeZone: string;
}) {
  const observedLabel = formatNetworkLocation(observation);
  const label = observedLabel ?? (isIsoCountryCode(countryCode) ? countryCodeToCountryName(countryCode) : null);
  return <AdminNetworkLocation label={label} observedAt={observedLabel ? observation?.observedAt : null}
    timeZone={timeZone} className="break-words" />;
}
