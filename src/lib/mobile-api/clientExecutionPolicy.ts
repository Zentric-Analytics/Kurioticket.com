const stagingOrigin = "https://staging.kurioticket.com";
function canonicalStagingUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? "");
    return url.origin === stagingOrigin && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
  } catch { return false; }
}

/** Presentation scheduling only. Never supplier authorization or search admission. */
export function mobileClientExecutionPolicy(env: Record<string, string | undefined> = process.env) {
  const staging = env.RENDER === "true" && env.RENDER_SERVICE_ID === "srv-dabmo50jo6nc73881d60"
    && env.TRAVEL_PROVIDER_MODE === "staging"
    && canonicalStagingUrl(env.NEXT_PUBLIC_APP_URL) && canonicalStagingUrl(env.NEXTAUTH_URL);
  return {
    version: 1,
    androidHotelOptionsCooperative: env.MOBILE_ANDROID_COOPERATIVE_HOTEL_OPTIONS === "true" && staging,
    androidHotelPresentationCooperative: env.MOBILE_ANDROID_COOPERATIVE_HOTEL_PRESENTATION === "true" && staging,
  } as const;
}
