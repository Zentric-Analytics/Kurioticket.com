import { withAdminBehavioralPage } from "@/components/admin/withAdminBehavioralPage";
import { getAdminViewerTimeZone } from "@/lib/adminViewerTimeZone.server";
import { readPlatformOperations } from "@/services/platformOperationsService";
import { OperationalStatus } from "@/components/admin/OperationalStatus";
import { requireAdminSession } from "@/lib/auth-guards";

export const metadata = { title: "Admin Platform Metrics" };
async function AdminPlatformsDevicesPage() {
  const session = await requireAdminSession("/admin/platforms/devices");
  const timeZone = await getAdminViewerTimeZone(session.user.id);
  const health = await readPlatformOperations(24, "today", timeZone).catch(() => null);
  // Application activity is an observed search signal, not an uptime or crash-free claim.
  const healthTiles = [
    { label: "Web Search Activity", state: health?.activity.data?.searches.applications.WEB.state ?? "MONITORING_UNAVAILABLE",
      scope: "Desktop and mobile web" },
    { label: "iOS Search Activity", state: health?.activity.data?.searches.applications.IOS.state ?? "MONITORING_UNAVAILABLE",
      scope: "Native iOS app" },
    { label: "Android Search Activity", state: health?.activity.data?.searches.applications.ANDROID.state ?? "MONITORING_UNAVAILABLE",
      scope: "Native Android app" },
    { label: "Database Status", state: health?.database.state ?? "MONITORING_UNAVAILABLE",
      scope: "Shared service connection" },
  ];
  return <div className="min-w-0 space-y-6 bg-white pb-6 text-[#0F172A]">
    <header className="min-w-0 border-b border-[#E2E8F0] pb-3">
      <h1 className="text-xl font-semibold tracking-tight">Platform Metrics</h1>
      <p className="mt-1 text-[12px] leading-5 text-[#64748B]">
        View platform activity and app download reporting.
      </p>
    </header>

    <section aria-labelledby="platform-health-heading" className="min-w-0 space-y-3 border-b border-[#E2E8F0] pb-5">
      <h2 id="platform-health-heading" className="text-[15px] font-semibold">Platform Checks</h2>
      <div className="grid min-w-0 grid-cols-2 gap-3 min-[1024px]:grid-cols-4">
        {healthTiles.map(tile => <div key={tile.label} data-testid="platform-health-metric" className="min-w-0 rounded-lg border border-slate-200 bg-slate-50/75 px-3.5 py-3">
          <h3 className="min-h-9 text-[12px] font-medium leading-4 text-[#334155]">{tile.label}</h3>
          <OperationalStatus state={tile.state} />
          <p className="mt-2 text-[11px] leading-4 text-[#64748B]">{tile.scope}</p>
        </div>)}
      </div>
      <p className="text-[11px] leading-[17px] text-[#64748B]">
        Checks do not establish overall uptime. Installed-app crash health: <span className="font-medium">
          {health?.nativeApplicationHealth.state === "UNKNOWN" ? "Unknown"
            : health?.nativeApplicationHealth.state === "MONITORING_UNAVAILABLE" || !health
              ? "Monitoring unavailable" : "Not verified by these observations"}.
        </span> Online activity and sessions cannot verify crash health.
      </p>
    </section>

    <section aria-label="Mobile app distribution" className="min-w-0 space-y-2">
      <h2 className="text-[15px] font-semibold">App Download Reporting</h2>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <div data-testid="ios-download-metric" className="min-w-0 rounded-lg border border-slate-200 bg-slate-50/75 px-3.5 py-3">
          <p className="text-[12px] text-[#64748B]">iOS App Store downloads</p>
          <p className="mt-2 text-[18px] font-semibold text-[#0F172A]">Not connected</p>
          <p className="mt-1 text-[11px] text-[#64748B]">Requires verified App Store data</p>
        </div>
        <div data-testid="android-download-metric" className="min-w-0 rounded-lg border border-slate-200 bg-slate-50/75 px-3.5 py-3">
          <p className="text-[12px] text-[#64748B]">Android Google Play installs</p>
          <p className="mt-2 text-[18px] font-semibold text-[#0F172A]">Not connected</p>
          <p className="mt-1 text-[11px] text-[#64748B]">Requires verified Google Play data</p>
        </div>
      </div>
      <p className="text-[11px] leading-4 text-[#64748B]">
        Store reporting is not connected. Session and online counts are not downloads.
      </p>
    </section>

  </div>;
}

export default withAdminBehavioralPage("/admin/platforms/devices", AdminPlatformsDevicesPage);
