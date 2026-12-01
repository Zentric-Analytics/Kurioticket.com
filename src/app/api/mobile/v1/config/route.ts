import { mobileApiSuccess } from "@/lib/mobile-api/response";
import { getPublicEnvironment, getStagingReleaseReadiness, isStagingEnvironment } from "@/lib/stagingSafety";
import { observeNativeSoftware } from "@/lib/search/nativeSoftwareObservation";
import { mobileClientExecutionPolicy } from "@/lib/mobile-api/clientExecutionPolicy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function getMobileApiV1Config() {
  const releaseReadiness = getStagingReleaseReadiness();

  return {
    apiVersion: "v1",
    environment: getPublicEnvironment(),
    minimumSupportedAppVersion: null,
    latestAppVersion: null,
    maintenanceMode: false,
    clientExecution: mobileClientExecutionPolicy(),
    ...(releaseReadiness ? { releaseReadiness } : {}),
    features: {
      flights: true,
      hotels: false,
      cars: false,
      pushNotifications: false,
      socialAuthentication: true,
      externalCheckout: !isStagingEnvironment(),
    },
  } as const;
}

export async function GET(request?: Request) {
  observeNativeSoftware(request, { kind: "bootstrap-config" });
  return mobileApiSuccess(getMobileApiV1Config());
}
