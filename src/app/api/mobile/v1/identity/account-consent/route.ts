import { createAccountAnalyticsPreferenceHandlers } from "@/lib/account-analytics-preference-route";
import { resolveMobileVisitorAccount } from "@/lib/mobile-visitor-auth";
import { readAccountAnalyticsPreference, setAccountAnalyticsPreference } from "@/services/accountAnalyticsPreferenceService";
export const runtime = "nodejs";
const handlers = createAccountAnalyticsPreferenceHandlers(resolveMobileVisitorAccount, { readAccountAnalyticsPreference, setAccountAnalyticsPreference });
export const GET = handlers.GET;
export const PUT = handlers.PUT;
