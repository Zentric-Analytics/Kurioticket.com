import { createHmac, timingSafeEqual } from "node:crypto";
import { isSavedMutationReceipt, savedMutationSearchReference } from "@/shared/savedMutationProtocol";

type Scope = { userId: string; accountSessionId: string; environment: string; key: string };

/** Keep a UUID-shaped audit receipt and avoid storing the search reference in
 * the essential mutation. The caller still has to prove result membership. */
export function scopedSavedMutationReceipt(scope: Scope, requestId: unknown) {
  const id = savedMutationSearchReference(requestId);
  const secret = [process.env.AUTH_SECRET, process.env.NEXTAUTH_SECRET].find(value => value && value.length >= 32);
  if (!id || !secret) return;
  const bytes = createHmac("sha256", secret).update(JSON.stringify([
    "saved-mutation-search-v1", scope.environment, scope.userId, scope.accountSessionId, scope.key, id,
  ])).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function savedMutationReceiptMatchesSearch(scope: Scope, receipt: string, requestId: string) {
  if (!isSavedMutationReceipt(receipt)) return false;
  const expected = scopedSavedMutationReceipt(scope, requestId);
  return Boolean(expected && timingSafeEqual(Buffer.from(expected), Buffer.from(receipt.toLowerCase())));
}
