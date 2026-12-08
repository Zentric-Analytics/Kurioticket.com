import { countryCodeToCountryName } from "@/lib/geo/context";
import { formatNetworkLocation, type NetworkLocationObservation } from "@/lib/networkLocationObservation";
import { AdminNetworkLocation } from "./AdminNetworkLocation";

export function AdminNetworkLocationValue({ observation, countryCode, timeZone }: {
  observation?: NetworkLocationObservation | null;
  countryCode?: string | null;
  timeZone: string;
}) {
  const label = formatNetworkLocation(observation) ?? countryCodeToCountryName(countryCode ?? undefined);
  return <AdminNetworkLocation label={label} observedAt={observation?.observedAt} timeZone={timeZone} className="break-words" />;
}
