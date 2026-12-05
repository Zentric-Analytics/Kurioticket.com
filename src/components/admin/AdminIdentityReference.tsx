import Link from "next/link";
import { CopyIdentityId } from "./CopyIdentityId";
import { validActivityIdentity } from "../../lib/adminIdentityActivity";
import type { AdminOperationalIdentity, AdminSearchActivityRead } from "../../services/adminOperationalReadContract";

type ReferenceKind = "user" | "guest" | "visitor" | "session";
const labels: Record<ReferenceKind, string> = { user: "User ID", guest: "Guest ID", visitor: "Visitor ID", session: "Session ID" };
const linkClass = "focus-ring rounded-sm font-medium text-[#004BB8] underline-offset-2 hover:underline";

export function AdminIdentityReference({ kind, id, href, showLabel = true }: {
  kind: ReferenceKind;
  id: string | null;
  href?: string | null;
  showLabel?: boolean;
}) {
  const label = labels[kind];
  return <div className="grid w-fit min-w-0 max-w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 text-[12px] leading-4">
    {showLabel ? <span className="col-start-1 row-start-1 text-[#64748B]">{label}</span> : null}
    <div className={"min-w-0 [overflow-wrap:anywhere] " + (showLabel ? "col-span-2 row-start-2" : "col-start-1 row-start-1")}>
      {!id ? <p className="text-[#64748B]">Unavailable</p>
        : href ? <Link href={href} prefetch={false} className={linkClass}
          aria-label={`${label}: ${id}`} title="View Activity"><code>{id}</code></Link>
          : <code className="text-[#334155]">{id}</code>}
    </div>
    {id ? <div className="col-start-2 row-start-1 justify-self-start"><CopyIdentityId key={id} id={id} kind={kind} /></div> : null}
  </div>;
}

export function customerActivityHref(activity: AdminOperationalIdentity["activity"]): string | null {
  if (!activity || !validActivityIdentity(activity.kind, activity.id)) return null;
  return `/admin/users/${activity.kind}/${encodeURIComponent(activity.id)}/activity`;
}

/** Display the identity recorded on this event, preserving its original ownership. */
export function AdminRecordedIdentity({ identity }: { identity: AdminOperationalIdentity | AdminSearchActivityRead["identity"] }) {
  const activity = identity.activity;
  const href = customerActivityHref(activity);
  if (identity.kind === "registered") return <div className="min-w-0 space-y-1">
    <AdminIdentityReference kind="user" id={identity.userId} href={activity?.kind === "user" && activity.id === identity.userId ? href : null} />
    {identity.visitorId ? <AdminIdentityReference kind="visitor" id={identity.visitorId} /> : null}
  </div>;
  if (identity.kind === "guest") {
    const guestId = identity.guestId ?? identity.visitorId;
    return <div className="min-w-0 space-y-1">
      <AdminIdentityReference kind="guest" id={guestId} href={activity?.kind === "guest" && activity.id === guestId ? href : null} />
      {href && activity?.kind === "user" ? <Link href={href} prefetch={false}
        className={linkClass + " text-[12px]"}>View linked account activity</Link> : null}
    </div>;
  }
  return <p className="text-[12px] text-[#64748B]">Identity unavailable</p>;
}
