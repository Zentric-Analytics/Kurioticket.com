import { createGuestAnalyticsObservationHandler } from "@/lib/guest-analytics-observation-route";
import { resolveOptionalWebApiSession } from "@/lib/web-api-auth";
import { recordGuestAnalyticsObservation } from "@/services/guestAnalyticsObservationService";
export const runtime = "nodejs";
export const POST = createGuestAnalyticsObservationHandler(resolveOptionalWebApiSession, recordGuestAnalyticsObservation);
