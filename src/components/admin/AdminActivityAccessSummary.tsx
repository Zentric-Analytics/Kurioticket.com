import Link from "next/link";
import { Monitor, ChevronRight } from "lucide-react";
import type { AccessPreview } from "./AdminUnifiedActivityList";
import { AdminNetworkLocation, type AdminLocationEvidence } from "./AdminNetworkLocation";
import { AdminIpAddressField } from "./AdminNetworkIpAccess";

export type RecordedAccessPreview = {
  at: Date;
  platform?: string | null;
  device?: string | null;
  os?: string | null;
  browser?: string | null;
};

/** Latest access is identity context, not another recent action. */
export function AdminActivityAccessSummary({ access, timeZone, unavailable, location, href }: {
  access: AccessPreview | RecordedAccessPreview | null; timeZone: string; unavailable?: boolean;
  location?: AdminLocationEvidence | null; href?: string;
}) {
  const date = new Intl.DateTimeFormat("en-GB", {
    day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",hour12:false,timeZone,
  });
  const recorded = access && !("detail" in access) ? access : null;
  const live = access && "detail" in access ? access : null;
  const fields = recorded ? [
    ["Platform", recorded.platform],
    ["Device", recorded.device],
    ["Operating system", recorded.os],
    ["Browser", recorded.browser],
  ] : [];
  const timestamp = access ? <time dateTime={access.at.toISOString()} className="tabular-nums">{date.format(access.at)}</time> : null;

  return <section aria-label="Latest device and access" className="min-w-0 space-y-1.5 rounded-lg bg-[#F8FAFC] px-3 py-2.5">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        <h2 className="flex items-center gap-2 text-[12px] font-medium text-[#334155]">
          <Monitor aria-hidden="true" size={17} className="shrink-0 text-[#64748B]"/>
          {live?.label ?? "Latest recorded access"}
        </h2>
        {live ? <span className="text-[12px] text-[#64748B]">{timestamp}</span> : null}
      </div>
      {href ? <Link href={href} className="focus-ring inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-[12px] font-medium text-[#004BB8] hover:bg-[#F1F6FF]">Device & Access history <ChevronRight size={14} aria-hidden="true"/></Link> : null}
    </div>
    {recorded ? <dl className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-1 text-[13px] @min-[27rem]:grid-cols-3 @min-[48rem]:grid-cols-6">
      <div className="min-w-0">
        <dt className="text-[12px] text-[#64748B]">Country</dt>
        <dd className="text-[#475569] [overflow-wrap:anywhere]">
          <AdminNetworkLocation label={location?.label} observedAt={location?.observedAt}
            associatedAccessAt={location?.associatedAccessAt} independentAccess={location?.independentAccess} timeZone={timeZone}/>
        </dd>
      </div>
      <AdminIpAddressField definition reference={location?.ipReference}/>
      {fields.map(([label, value]) => value ? <div className="min-w-0" key={label}>
        <dt className="text-[12px] text-[#64748B]">{label}</dt>
        <dd className="text-[#475569] [overflow-wrap:anywhere]">{value}</dd>
      </div> : null)}
      <div className="min-w-0">
        <dt className="text-[12px] text-[#64748B]">Recorded at</dt>
        <dd className="text-[12px] text-[#64748B]">{timestamp}</dd>
      </div>
    </dl> : <>
      <p className="text-[13px] leading-5 text-[#475569] [overflow-wrap:anywhere]">{live?.detail || (unavailable ? "Access information is temporarily unavailable." : "No recorded device or access observation.")}</p>
      <p data-testid={live ? "live-guest-location" : undefined} className="min-w-0 break-words text-[12px] text-[#475569]">
        <AdminNetworkLocation label={location?.label} observedAt={location?.observedAt}
          associatedAccessAt={location?.associatedAccessAt} independentAccess={location?.independentAccess} timeZone={timeZone} caption="Country"/>
        <AdminIpAddressField reference={location?.ipReference}/>
      </p>
    </>}
  </section>;
}
