import { createCanonicalGuestIdentityHandlers } from "@/lib/canonicalGuestIdentityRoute";
import { resolveMobileVisitorAccount } from "@/lib/mobile-visitor-auth";
export const runtime = "nodejs";
export const { POST, DELETE } = createCanonicalGuestIdentityHandlers("native", resolveMobileVisitorAccount);
