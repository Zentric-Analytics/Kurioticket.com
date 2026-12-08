import { AdminHorizontalShell } from "@/components/admin/AdminHorizontalShell";
import { AdminNetworkIpAccess } from "@/components/admin/AdminNetworkIpAccess";
import { AdminBehavioralObserver } from "@/components/admin/AdminBehavioralObserver";
import { AdminReportingTimeZoneProvider } from "@/components/admin/AdminSearchTimeZoneSync";
import { getSafeSystemStatus } from "@/lib/admin-data";
import { getCurrentDatabaseOutageAdminToken } from "@/lib/adminDatabaseOutageAccess";
import { getAdminReportingTimeZonePreference } from "@/lib/adminViewerTimeZone.server";
import { requireAdminSession } from "@/lib/auth-guards";
import { getPublicEnvironment, isStagingEnvironment } from "@/lib/stagingSafety";
import { getAdminBehavioralCollectionScope } from "@/services/adminBehavioralPolicy";
import { getAdminNetworkIpInvestigator } from "@/lib/adminSearchIpAccess.server";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  let session;
  try {
    session = await requireAdminSession("/admin");
  } catch (error) {
    const system = await getSafeSystemStatus();
    if (!system.databaseConfigured || system.databaseConnected) throw error;

    const token = await getCurrentDatabaseOutageAdminToken("/admin/notifications");
    if (!token) throw error;

    return (
      <AdminHorizontalShell
        adminEmail={token.email}
        adminName={token.name}
        adminRole={token.role}
        showPreviewTesters={false}
      >
        <section className="rounded-2xl border border-rose-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-black uppercase tracking-wide text-rose-700">
            Critical operational alert
          </p>
          <h1 className="mt-2 text-2xl font-black text-slate-950">
            Database is unavailable
          </h1>
          <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
            Canonical database-backed admin session validation cannot complete.
            This restricted emergency view exposes only the database outage
            condition. Admin mutations and normal operational data remain
            unavailable until database connectivity recovers.
          </p>
        </section>
      </AdminHorizontalShell>
    );
  }
  const [reportingTimeZone, scope, networkIpInvestigator] = await Promise.all([
    getAdminReportingTimeZonePreference(session.user.id), getAdminBehavioralCollectionScope(), getAdminNetworkIpInvestigator(),
  ]);
  const shell = (
    <AdminHorizontalShell
      adminEmail={session.user.email}
      adminName={session.user.name}
      adminRole={session.user.role}
      showPreviewTesters={isStagingEnvironment()}
    >
      {children}
    </AdminHorizontalShell>
  );
  return (
    <AdminReportingTimeZoneProvider preference={reportingTimeZone}>
      <AdminNetworkIpAccess allowed={networkIpInvestigator?.id === session.user.id} environment={getPublicEnvironment()}>
        {scope ? <AdminBehavioralObserver context={scope.context} destinationKeys={scope.destinationKeys}>{shell}</AdminBehavioralObserver> : shell}
      </AdminNetworkIpAccess>
    </AdminReportingTimeZoneProvider>
  );
}
