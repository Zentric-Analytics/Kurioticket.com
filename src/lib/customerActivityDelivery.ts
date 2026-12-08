import { createActivityDelivery, type ActivityDeliveryDependencies } from "./activityDelivery";
import { getConfirmedBrowserAnalyticsProof, getConfirmedBrowserAnalyticsSignal } from "./analyticsConsentClient";
import { analyticsConfirmationHeader } from "./visitor-consent-constants";

type Endpoint = "/api/activity/page-views" | "/api/activity/interactions" | "/api/activity/price-alerts";
type Dependencies = Omit<ActivityDeliveryDependencies<Endpoint>, "currentContext" | "contextHeaders"> & {
  currentConsent: () => AbortSignal | null;
  confirmationProof?: (consent: AbortSignal) => string | null;
};

/** Deliver only under the customer consent confirmation at occurrence time. */
export function createCustomerActivityDelivery({ currentConsent, confirmationProof, ...dependencies }: Dependencies) {
  return createActivityDelivery<Endpoint>({
    ...dependencies,
    currentContext: currentConsent,
    ...(confirmationProof ? { contextHeaders: (consent) => {
      const proof = confirmationProof(consent);
      return proof ? { [analyticsConfirmationHeader]: proof } : null;
    } } : {}),
  });
}

export const deliverCustomerActivity = createCustomerActivityDelivery({
  request: (url, init) => fetch(url, init),
  currentConsent: getConfirmedBrowserAnalyticsSignal,
  confirmationProof: getConfirmedBrowserAnalyticsProof,
});
