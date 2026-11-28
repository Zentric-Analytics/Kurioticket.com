import { withAdminBehavioralPage } from "@/components/admin/withAdminBehavioralPage";
import { SettingsFeatureSection } from "@/components/admin/SettingsFeatureSection";

export const metadata = { title: "Admin Settings - Product Availability" };

function AdminSettingsPage() {
  return <SettingsFeatureSection category="Travel Search" />;
}

export default withAdminBehavioralPage("/admin/settings", AdminSettingsPage);
