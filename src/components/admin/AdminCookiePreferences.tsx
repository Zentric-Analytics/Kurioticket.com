import { CheckCircle2, XCircle, MinusCircle, HelpCircle } from "lucide-react";
import { unknownAnalyticsPreference, type AdminAnalyticsPreference } from "@/lib/adminCookiePreferences";

const analyticsStates = {
  accepted: { label: "Accepted", Icon: CheckCircle2, color: "text-[#047857]" },
  declined: { label: "Declined", Icon: XCircle, color: "text-[#475569]" },
  withdrawn: { label: "Withdrawn", Icon: XCircle, color: "text-[#475569]" },
  undecided: { label: "Not yet decided", Icon: HelpCircle, color: "text-[#64748B]" },
  unknown: { label: "Unknown", Icon: HelpCircle, color: "text-[#64748B]" },
};

export function AdminCookiePreferences({ analytics = unknownAnalyticsPreference, timeZone = "UTC" }: {
  analytics?: AdminAnalyticsPreference;
  timeZone?: string;
}) {
  const state = analyticsStates[analytics.status];
  const rows = [
    { name: "Essential cookies", label: "Always active", Icon: CheckCircle2, color: "text-[#047857]" },
    { name: "Analytics cookies", ...state },
    { name: "Performance cookies", label: "Not available", Icon: MinusCircle, color: "text-[#64748B]" },
    { name: "Marketing cookies", label: "Not available", Icon: MinusCircle, color: "text-[#64748B]" },
  ];
  return <section aria-label="Cookie preferences" data-testid="admin-cookie-preferences" className="w-full min-w-0 max-w-[340px] space-y-2 rounded-xl border border-[#A3B8EB] bg-white p-3">
    <h2 className="text-center text-[14px] font-semibold text-[#0F172A]">Cookie preferences</h2>
    <dl className="space-y-1.5">
      {rows.map(({ name, label, Icon, color }) => <div key={name} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
        <dt className="flex min-w-0 items-center gap-1.5 text-[#334155]"><Icon size={16} className={color + " shrink-0"} aria-hidden="true"/>{name}</dt>
        <dd className={color + " shrink-0 font-medium"}>{label}</dd>
      </div>)}
    </dl>
    <p className="text-[12px] leading-5 text-[#64748B]">
      {analytics.scope === "account" ? analytics.status === "undecided" ? "No account-wide decision recorded yet." : "Applies across signed-in devices."
        : analytics.scope === "visitor" ? "Consent verified for this visitor only."
        : analytics.status === "withdrawn" ? "Previous consent withdrawn. Current device choice unverified."
        : analytics.scope === "operation" && analytics.observedAt
          ? <>Choice recorded on <time dateTime={analytics.observedAt.toISOString()}>{new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone }).format(analytics.observedAt)}</time>. Current device choice may differ.</>
          : "No verified consent decision recorded for this profile."}
    </p>
  </section>;
}
