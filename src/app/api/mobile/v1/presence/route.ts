import { after } from "next/server";
import { requireMobileSecurity } from "@/lib/mobile-security-route";
import { createOnlinePresenceHandler } from "@/lib/onlinePresenceRoute";
import { presenceSigningSecret } from "@/lib/onlinePresenceCredential";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { recordOnlinePresence, recordOnlinePresenceNetworkLocation, reportOnlinePresenceIngestionFailure } from "@/services/onlinePresenceService";
import { resolveGuestPresenceActivityIdentity } from "@/services/guestPresenceActivityIdentity";

export const runtime = "nodejs";

export const POST = createOnlinePresenceHandler("native", {
  environment: getPublicEnvironment,
  secret: presenceSigningSecret,
  automationSecret: () => process.env.ONLINE_PRESENCE_INGRESS_SECRET,
  authenticate: requireMobileSecurity,
  record: recordOnlinePresence,
  recordNetworkLocation: recordOnlinePresenceNetworkLocation,
  deferLocation: after,
  resolveGuestActivity: resolveGuestPresenceActivityIdentity,
  onFailure: reportOnlinePresenceIngestionFailure,
});
