import { createCanonicalGuestIdentityHandlers } from "@/lib/canonicalGuestIdentityRoute";
import { resolveOptionalWebApiSession } from "@/lib/web-api-auth";
export const runtime = "nodejs";
export const { POST, DELETE } = createCanonicalGuestIdentityHandlers("web", resolveOptionalWebApiSession);
