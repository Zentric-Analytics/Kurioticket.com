import { createGuestServiceProfileHandlers } from "@/lib/guest-service-profile-route";
import { resolveOptionalWebApiSession } from "@/lib/web-api-auth";

export const runtime = "nodejs";
const handlers = createGuestServiceProfileHandlers("web", resolveOptionalWebApiSession);
export const GET = handlers.GET;
export const POST = handlers.POST;
export const DELETE = handlers.DELETE;
