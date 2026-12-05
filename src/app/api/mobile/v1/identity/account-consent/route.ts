import { createAccountAnalyticsPreferenceHandlers } from "@/lib/account-analytics-preference-route";
import { resolveMobileVisitorAccount } from "@/lib/mobile-visitor-auth";
export const runtime = "nodejs";
const handlers = createAccountAnalyticsPreferenceHandlers(resolveMobileVisitorAccount);
export const GET = handlers.GET;
export const PUT = handlers.PUT;
