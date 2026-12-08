import { browserActivityConfirmationHeaders } from "@/lib/analyticsConsentClient";
import { deliverCustomerActivity } from "@/lib/customerActivityDelivery";
import { customerResultReference } from "@/lib/customerInteractionClient";
import {
  correctedPriceAlertMutationCommandKey,
  isPriceAlertMutationReceipt,
  priceAlertMutationCapability,
  priceAlertMutationCapabilityHeader,
  priceAlertMutationClockHeader,
  priceAlertMutationCommandHeader,
  priceAlertMutationCommandKey,
  priceAlertMutationResultHeader,
  priceAlertMutationSearchHeader,
  priceAlertMutationSearchReference,
  priceAlertMutationSessionHeader,
} from "@/shared/priceAlertMutationProtocol";

const endpoint = "/api/price-alerts";

export type PriceAlertSearchIntent = {
  product: "FLIGHT" | "HOTEL" | "CAR";
  requestId: string;
  resultId?: string;
  consent: AbortSignal;
  isCurrent: () => boolean;
};

type Mutation = { method: "POST"; alert: Record<string, unknown> }
  | { method: "PATCH"; alertId: string; status: "ACTIVE" | "PAUSED" };

export async function requestPriceAlertMutation(
  mutation: Mutation, accountSessionId?: string, intent?: PriceAlertSearchIntent,
): Promise<Response> {
  const { method } = mutation;
  const path = mutation.method === "POST" ? endpoint : `${endpoint}/${encodeURIComponent(mutation.alertId)}`;
  const body = JSON.stringify(mutation.method === "POST" ? mutation.alert : { status: mutation.status });
  const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json" });
  const key = accountSessionId && typeof globalThis.crypto?.randomUUID === "function"
    ? priceAlertMutationCommandKey(globalThis.crypto.randomUUID()) : undefined;
  if (key && accountSessionId) {
    headers.set(priceAlertMutationCommandHeader, key);
    headers.set(priceAlertMutationSessionHeader, accountSessionId);
  }

  let resultId: string | undefined;
  if (key && intent?.isCurrent() && intent.resultId) {
    try {
      const reference = customerResultReference(intent.resultId);
      resultId = (typeof reference === "string" ? reference : await reference) ?? undefined;
    } catch { /* The account action can proceed without an optional reference. */ }
  }
  const requestId = priceAlertMutationSearchReference(intent?.requestId);
  const scope = key && requestId && intent?.isCurrent() && (resultId || (intent.product === "FLIGHT" && !intent.resultId))
    ? intent : undefined;
  if (scope && requestId) {
    headers.set(priceAlertMutationSearchHeader, requestId);
    if (resultId) headers.set(priceAlertMutationResultHeader, resultId);
    new Headers(browserActivityConfirmationHeaders(scope.consent)).forEach((value, name) => headers.set(name, value));
  }

  const init = { method, headers, body };
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (!key || !(error instanceof TypeError) || (scope && !scope.isCurrent())) throw error;
    const capabilityDeadline = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(4000) : undefined;
    const capability = await fetch(endpoint, { cache: "no-store", headers: { Accept: "application/json" }, signal: capabilityDeadline }).catch(() => null);
    if (!capability?.ok || capability.headers.get(priceAlertMutationCapabilityHeader) !== priceAlertMutationCapability
      || (scope && !scope.isCurrent())) throw error;
    // Reuse the original command after transport loss. Never change a scoped
    // command to an unscoped one once its outcome may have been committed.
    response = await fetch(path, init);
    return finish(response);
  }
  const corrected = key && response.status === 400
    ? correctedPriceAlertMutationCommandKey(key, response.headers.get(priceAlertMutationClockHeader)) : undefined;
  if (corrected && (!scope || scope.isCurrent())) {
    const correctedHeaders = new Headers(headers);
    correctedHeaders.set(priceAlertMutationCommandHeader, corrected);
    response = await fetch(path, { ...init, headers: correctedHeaders });
  }
  return finish(response);

  function finish(result: Response) {
    if (result.ok && requestId && scope?.isCurrent()) {
      const action = mutation.method === "POST" ? "price_alert_created"
        : mutation.status === "PAUSED" ? "price_alert_paused" : "price_alert_reactivated";
      try {
        void result.clone().json().then(({ mutationReceipt }: { mutationReceipt?: unknown }) => {
          if (!isPriceAlertMutationReceipt(mutationReceipt) || !scope.isCurrent()) return;
          deliverCustomerActivity("/api/activity/price-alerts", {
            mutationReceipt, eventId: globalThis.crypto.randomUUID(), action, requestId,
            ...(resultId ? { resultId } : {}),
          }, scope.consent, scope.isCurrent);
        }).catch(() => undefined);
      } catch { /* The acknowledged alert is independent of the optional observation. */ }
    }
    return result;
  }
}
