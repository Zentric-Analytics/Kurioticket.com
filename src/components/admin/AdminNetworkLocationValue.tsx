import { countryCodeToCountryName, isIsoCountryCode } from "@/lib/geo/context";
import { formatNetworkLocation, type NetworkLocationObservation } from "@/lib/networkLocationPresentation";
import type { AdminNetworkIpReference } from "@/lib/adminNetworkIpReference";
import { AdminNetworkLocation } from "./AdminNetworkLocation";
import { AdminIpAddressField } from "./AdminNetworkIpAccess";

export function AdminNetworkLocationValue({ observation, countryCode, timeZone, ipReference }: {
  observation?: NetworkLocationObservation | null;
  countryCode?: string | null;
  timeZone: string;
  ipReference?: AdminNetworkIpReference;
}) {
  const label = observation ? formatNetworkLocation(observation)
    : isIsoCountryCode(countryCode) ? countryCodeToCountryName(countryCode) : null;
  return <>
    <AdminNetworkLocation label={label} observedAt={observation?.observedAt} timeZone={timeZone} className="break-words"/>
    <AdminIpAddressField reference={ipReference}/>
  </>;
}
