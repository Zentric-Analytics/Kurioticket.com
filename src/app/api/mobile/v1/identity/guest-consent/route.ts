import { createGuestAnalyticsObservationHandler } from "@/lib/guest-analytics-observation-route";
import { resolveMobileVisitorAccount } from "@/lib/mobile-visitor-auth";
export const runtime = "nodejs";
export const POST = createGuestAnalyticsObservationHandler(resolveMobileVisitorAccount);
