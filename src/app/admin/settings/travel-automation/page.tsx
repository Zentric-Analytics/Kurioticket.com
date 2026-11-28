import { withAdminBehavioralPage } from "@/components/admin/withAdminBehavioralPage";
import { SettingsFeatureSection } from "@/components/admin/SettingsFeatureSection";

export const metadata = { title: "Admin Settings - Travel Automation" };

function AdminTravelAutomationSettingsPage() {
  return <SettingsFeatureSection category="Travel Automation" />;
}

export default withAdminBehavioralPage("/admin/settings/travel-automation", AdminTravelAutomationSettingsPage);
