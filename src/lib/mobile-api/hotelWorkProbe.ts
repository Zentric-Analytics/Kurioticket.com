import { mobileApiError, mobileApiSuccess } from "./response";

const stagingOrigin = "https://staging.kurioticket.com";
function canonicalStagingUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? "");
    return url.origin === stagingOrigin && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
  } catch { return false; }
}

/** Independent of the customer rollout flag; authorizes no supplier work. */
export function hotelWorkProbeEnvironmentEnabled(env: Record<string, string | undefined>) {
  return env.MOBILE_ANDROID_HOTEL_WORK_PROBE_ENABLED === "true"
    && env.RENDER === "true" && env.RENDER_SERVICE_ID === "srv-dabmo50jo6nc73881d60"
    && env.TRAVEL_PROVIDER_MODE === "staging"
    && canonicalStagingUrl(env.NEXT_PUBLIC_APP_URL) && canonicalStagingUrl(env.NEXTAUTH_URL);
}

type ProbeSession = { user: { role: string; status: string } } | null;
function browserOriginAllowed(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && !["same-origin", "same-site", "none"].includes(site)) return false;
  const origin = request.headers.get("origin");
  // Native GETs omit Origin. Never reconstruct public identity from Host or
  // Forwarded: Next's request.url can contain the internal bind address.
  return origin === null || origin === stagingOrigin;
}
export function createHotelWorkProbeGate(dependencies: {
  environment: () => Record<string, string | undefined>;
  authenticate: (request: Request) => Promise<ProbeSession>;
}) {
  return async (request: Request) => {
    // Fail closed before authentication bookkeeping outside the one staging
    // service. Native platform/channel headers are never authorization.
    // Deployment identity and fresh ADMIN authentication are the authority;
    // browser Origin is a separate defense, not framework URL metadata.
    if (!hotelWorkProbeEnvironmentEnabled(dependencies.environment()) || !browserOriginAllowed(request)) {
      return mobileApiError({ code: "NOT_AVAILABLE", message: "Not available." }, { status: 404 });
    }
    try {
      // Existing validation checks revocation, MFA and account eligibility. It
      // may update lastSeenAt as normal authentication bookkeeping.
      const session = await dependencies.authenticate(request);
      if (!session) return mobileApiError({ code: "UNAUTHORIZED", message: "Sign in required." }, { status: 401 });
      if (session.user.role !== "ADMIN" || session.user.status !== "ACTIVE") {
        return mobileApiError({ code: "FORBIDDEN", message: "Not available." }, { status: 403 });
      }
      return mobileApiSuccess({ allowed: true, version: 1, fixtureCounts: [3710, 10204], maximumRunMs: 60000 });
    } catch {
      return mobileApiError({ code: "UNAVAILABLE", message: "Unable to verify access." }, { status: 503 });
    }
  };
}
