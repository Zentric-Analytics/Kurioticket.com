import type { RecordedGuestLocation } from "@/lib/guestAccessObservation";
import { AdminNetworkLocation } from "./AdminNetworkLocation";
import { AdminIpAddressField } from "./AdminNetworkIpAccess";

/** Dated evidence, deliberately distinguished from live presence. */
export function AdminRecordedGuestLocation({ location, timeZone }: {
  location?: RecordedGuestLocation | null; timeZone: string;
}) {
  return <p data-testid="recorded-guest-location" className="mt-0.5 min-w-0 break-words text-[12px] leading-4 text-[#475569]">
    <AdminNetworkLocation label={location?.label} observedAt={location?.observedAt} associatedAccessAt={location?.at}
      timeZone={timeZone} caption="Country"/>
    <AdminIpAddressField reference={location?.ipReference}/>
  </p>;
}
