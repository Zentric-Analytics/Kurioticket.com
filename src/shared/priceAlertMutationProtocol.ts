import { savedMutationSearchReference } from "./savedMutationProtocol";

export {
  correctedSavedMutationCommandKey as correctedPriceAlertMutationCommandKey,
  isSavedMutationReceipt as isPriceAlertMutationReceipt,
  parseSavedMutationCommandKey as parsePriceAlertMutationCommandKey,
  savedMutationCommandKey as priceAlertMutationCommandKey,
  savedMutationSearchReference as priceAlertMutationSearchReference,
} from "./savedMutationProtocol";

export const priceAlertMutationCommandHeader = "x-kurioticket-price-alert-mutation";
export const priceAlertMutationSessionHeader = "x-kurioticket-price-alert-mutation-session";
export const priceAlertMutationSearchHeader = "x-kurioticket-price-alert-mutation-search";
export const priceAlertMutationResultHeader = "x-kurioticket-price-alert-mutation-result";
export const priceAlertMutationCapabilityHeader = "x-kurioticket-price-alert-protocol";
export const priceAlertMutationClockHeader = "x-kurioticket-price-alert-mutation-clock";
export const priceAlertMutationCapability = "1";

export const priceAlertActions = [
  "price_alert_created", "price_alert_paused", "price_alert_reactivated", "price_alert_deleted",
] as const;
export type PriceAlertAction = (typeof priceAlertActions)[number];
export type PriceAlertMutationScope = { requestId: string; resultId?: string };

export function priceAlertMutationResultReference(value: unknown): string | undefined {
  if (typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value)) return value;
}

export function priceAlertMutationScopeFromHeaders(headers: Headers): PriceAlertMutationScope | undefined {
  const requestId = savedMutationSearchReference(headers.get(priceAlertMutationSearchHeader));
  const rawResultId = headers.get(priceAlertMutationResultHeader);
  const resultId = priceAlertMutationResultReference(rawResultId);
  if (!requestId || (rawResultId !== null && !resultId)) return;
  return { requestId, ...(resultId ? { resultId } : {}) };
}
