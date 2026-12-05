import { createGuestCleanupCronHandler, guestCleanupStagingEnabled } from "@/lib/guestIdentityCleanupCron";
import { pruneCanonicalGuestIdentities } from "@/services/guestIdentityService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = createGuestCleanupCronHandler({
  enabled: guestCleanupStagingEnabled,
  secret: () => process.env.KT_CANONICAL_GUEST_CLEANUP_SECRET || "",
  cleanup: pruneCanonicalGuestIdentities,
});
