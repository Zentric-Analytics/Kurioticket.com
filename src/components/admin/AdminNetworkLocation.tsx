import { approximateNetworkLocationLabel, networkLocationTimestamp } from "@/lib/networkLocationPresentation";
import type { AdminNetworkIpReference } from "@/lib/adminNetworkIpReference";
import { AdminLocalTimestamp } from "./AdminLocalTimestamp";
import { AdminIpAddressField } from "./AdminNetworkIpAccess";

export type AdminLocationEvidence = {
  label: string | null | undefined;
  observedAt?: Date | string | null;
  associatedAccessAt?: Date | null;
  independentAccess?: boolean;
  ipReference?: AdminNetworkIpReference;
};

export function AdminNetworkLocation({ label, observedAt, associatedAccessAt, independentAccess, timeZone, caption, className }: AdminLocationEvidence & {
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
    {label || timestamp ? <span className="block text-[11px] leading-4 text-[#64748B]">
      {timestamp ? <>Observed <AdminLocalTimestamp value={timestamp} timeZone={timeZone}/></>
        : "Observation time unavailable"}
      {independentAccess ? " · Separate access" : null}
      {!timestamp && associatedAccessAt && Number.isFinite(+associatedAccessAt) ? <span className="block">
        Associated access <AdminLocalTimestamp value={associatedAccessAt.toISOString()} timeZone={timeZone}/>
      </span> : null}
    </span> : null}
  </span>;
}

export function AdminAccountLocation({ location, timeZone }: {
  location?: { locationLabel: string | null; locationObservedAt: Date | null; ipReference?: AdminNetworkIpReference } | null;
  timeZone: string;
}) {
  return <p className="mt-0.5 min-w-0 break-words text-[12px] leading-4 text-[#475569]">
    <AdminNetworkLocation label={location?.locationLabel} observedAt={location?.locationObservedAt} timeZone={timeZone}
      caption="Country"/>
    <AdminIpAddressField reference={location?.ipReference}/>
  </p>;
}
