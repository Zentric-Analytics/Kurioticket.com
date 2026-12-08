import type { RecordedGuestLocation } from "@/lib/guestAccessObservation";
import { AdminNetworkLocation } from "./AdminNetworkLocation";
import { AdminLocalTimestamp } from "./AdminLocalTimestamp";

/** Dated evidence, deliberately distinguished from live presence. */
export function AdminRecordedGuestLocation({ location, timeZone }: {
  location?: RecordedGuestLocation | null; timeZone: string;
}) {
  return <p data-testid="recorded-guest-location" className="mt-0.5 min-w-0 break-words text-[12px] leading-4 text-[#475569]">
    <AdminNetworkLocation label={location?.label} observedAt={location?.observedAt} timeZone={timeZone} caption="Last recorded location"/>
    {location && !location.observedAt ? <span className="block text-[11px] text-[#64748B]">
      Associated access <AdminLocalTimestamp value={location.at.toISOString()} timeZone={timeZone}/>
    </span> : null}
  </p>;
}
