import { randomUUID } from "expo-crypto";
import { Platform } from "react-native";
import { createActivityDiagnostics } from "../../../../../src/shared/activityDiagnostics";
import { travelApi } from "../../api/travelApi";
import { getApiBaseUrl } from "../../config/apiUrl";
import { getRuntimeEnvironment } from "../../config/environment";
import { JourneyEventCoordinator } from "./journeyEventCoordinator";
import { visitorIdentity } from "./visitorIdentity";

function nativeJourneyDiagnosticsEnabled() {
  if (typeof __DEV__ !== "undefined" && __DEV__) return true;
  try {
    const environment = getRuntimeEnvironment();
    const base = getApiBaseUrl(Platform.OS, false);
    return environment.variant === "preview" && environment.channel === "preview"
      && environment.apiBaseUrl === "https://staging.kurioticket.com"
      && base.ok && base.baseUrl === environment.apiBaseUrl;
  } catch {
    return false;
  }
}

export const journeyEvents = new JourneyEventCoordinator({
  context: visitorIdentity.trackingContext,
  referenceEpoch: visitorIdentity.journeyReferenceEpoch,
  createId: randomUUID,
  send: (event, context, signal) => travelApi.journeyEvent(event, { visitorContext: context, signal }),
  diagnose: nativeJourneyDiagnosticsEnabled() ? createActivityDiagnostics("native_journey") : undefined,
});

visitorIdentity.subscribe(journeyEvents.contextChanged);
