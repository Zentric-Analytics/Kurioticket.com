import { createHmac, timingSafeEqual } from "node:crypto";
import {
  isPriceAlertMutationReceipt, priceAlertMutationResultReference, priceAlertMutationSearchReference,
} from "@/shared/priceAlertMutationProtocol";

type Scope = { userId: string; accountSessionId: string; environment: string; key: string };

/** Commit the dispatch-time origin without storing a request ID on the alert
 * or the essential audit. The optional writer still verifies membership. */
export function scopedPriceAlertReceipt(scope: Scope, requestId: unknown, resultId?: string) {
  const request = priceAlertMutationSearchReference(requestId);
  const secret = [process.env.AUTH_SECRET, process.env.NEXTAUTH_SECRET].find(value => value && value.length >= 32);
  if (!request || !secret || (resultId !== undefined && !priceAlertMutationResultReference(resultId))) return;
  const bytes = createHmac("sha256", secret).update(JSON.stringify([
    "price-alert-mutation-search-v1", scope.environment, scope.userId, scope.accountSessionId, scope.key, request, resultId ?? null,
  ])).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function priceAlertReceiptMatchesSearch(scope: Scope, receipt: string, requestId: string, resultId?: string) {
  if (!isPriceAlertMutationReceipt(receipt)) return false;
  const expected = scopedPriceAlertReceipt(scope, requestId, resultId);
  return Boolean(expected && timingSafeEqual(Buffer.from(expected), Buffer.from(receipt.toLowerCase())));
}
