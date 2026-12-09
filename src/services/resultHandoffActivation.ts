import { isFeatureEnabled } from "@/lib/feature-controls/service";
import { operationalSearchTransport } from "@/lib/operationalSearchSession";
import { resultHandoffProtocol, resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import { getPublicEnvironment } from "@/lib/stagingSafety";

/** Deployment and protocol targeting. Native transport is a declaration, not device attestation. */
export function supportsStagingResultHandoff(request: Request) {
  if (getPublicEnvironment() !== "staging" || request.headers.get(resultHandoffProtocolHeader) !== resultHandoffProtocol) return false;
  const transport = operationalSearchTransport(request);
  return transport === "ios" || (transport === "web" && !request.headers.has("x-mobile-platform"));
}

export async function isResultHandoffActivationEnabled(request: Request): Promise<boolean> {
  return supportsStagingResultHandoff(request) && await isFeatureEnabled("TRAVEL_RESULT_HANDOFF_V2_ENABLED");
}
