import { createGuestServiceProfileHandlers } from "@/lib/guest-service-profile-route";
import { resolveMobileVisitorAccount } from "@/lib/mobile-visitor-auth";

export const runtime = "nodejs";
const handlers = createGuestServiceProfileHandlers("native", resolveMobileVisitorAccount);
export const GET = handlers.GET;
export const POST = handlers.POST;
export const DELETE = handlers.DELETE;
