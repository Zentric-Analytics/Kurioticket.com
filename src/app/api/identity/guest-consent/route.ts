import { createGuestAnalyticsObservationHandler } from "@/lib/guest-analytics-observation-route";
import { resolveOptionalWebApiSession } from "@/lib/web-api-auth";
export const runtime = "nodejs";
export const POST = createGuestAnalyticsObservationHandler(resolveOptionalWebApiSession);
