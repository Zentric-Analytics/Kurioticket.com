import { approximateNetworkLocationLabel, networkLocationTimestamp } from "@/lib/networkLocationObservation";
import { AdminLocalTimestamp } from "./AdminLocalTimestamp";

export function AdminNetworkLocation({ label, observedAt, timeZone, caption, className }: {
  label: string | null | undefined;
  observedAt?: Date | string | null;
  timeZone: string;
  caption?: string;
  className?: string;
}) {
  const timestamp = observedAt instanceof Date
    ? Number.isFinite(+observedAt) ? observedAt.toISOString() : null
    : networkLocationTimestamp(observedAt);
  return <span className={className} title={label ? approximateNetworkLocationLabel : undefined}>
    {caption ? <span className="font-medium">{caption}: </span> : null}
    <span>{label ?? "Unavailable"}</span>
    {label ? <span className="block text-[11px] leading-4 text-[#64748B]">
      {timestamp ? <>Observed <AdminLocalTimestamp value={timestamp} timeZone={timeZone}/></>
        : "Observation time unavailable"}
    </span> : null}
  </span>;
}

export function AdminLastKnownLocation({ location, timeZone }: {
  location?: { locationLabel: string; locationObservedAt: Date | null } | null;
  timeZone: string;
}) {
  if (!location) return null;
  return <p className="mt-0.5 min-w-0 break-words text-[12px] leading-4 text-[#475569]">
    <AdminNetworkLocation label={location.locationLabel} observedAt={location.locationObservedAt} timeZone={timeZone}
      caption="Last known location"/>
  </p>;
}
