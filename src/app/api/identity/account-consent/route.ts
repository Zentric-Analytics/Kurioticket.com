import { createAccountAnalyticsPreferenceHandlers } from "@/lib/account-analytics-preference-route";
import { resolveOptionalWebApiSession } from "@/lib/web-api-auth";
import { readAccountAnalyticsPreference, setAccountAnalyticsPreference } from "@/services/accountAnalyticsPreferenceService";
export const runtime = "nodejs";
const handlers = createAccountAnalyticsPreferenceHandlers(resolveOptionalWebApiSession, { readAccountAnalyticsPreference, setAccountAnalyticsPreference });
export const GET = handlers.GET;
export const PUT = handlers.PUT;
