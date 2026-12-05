import { createAccountAnalyticsPreferenceHandlers } from "@/lib/account-analytics-preference-route";
import { resolveOptionalWebApiSession } from "@/lib/web-api-auth";
export const runtime = "nodejs";
const handlers = createAccountAnalyticsPreferenceHandlers(resolveOptionalWebApiSession);
export const GET = handlers.GET;
export const PUT = handlers.PUT;
