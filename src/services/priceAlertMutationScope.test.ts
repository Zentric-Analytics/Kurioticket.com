import assert from "node:assert/strict";
import test from "node:test";
import {
  isPriceAlertMutationReceipt, priceAlertMutationResultHeader, priceAlertMutationScopeFromHeaders, priceAlertMutationSearchHeader,
} from "@/shared/priceAlertMutationProtocol";
import { scopedSavedMutationReceipt } from "@/services/savedMutationSearchScope";
import { priceAlertReceiptMatchesSearch, scopedPriceAlertReceipt } from "./priceAlertMutationScope";

const requestId = "9f43d4f7-b153-440a-9c79-acecadc53213";
const otherRequestId = "872122c8-474e-45c1-8f66-5aa775d25fa5";

test("malformed selected-result evidence cannot become itinerary-only attribution", () => {
  const headers = new Headers({ [priceAlertMutationSearchHeader]: requestId.toUpperCase() });
  assert.deepEqual(priceAlertMutationScopeFromHeaders(headers), { requestId });
  headers.set(priceAlertMutationResultHeader, "inventory:rate-a");
  assert.deepEqual(priceAlertMutationScopeFromHeaders(headers), { requestId, resultId: "inventory:rate-a" });
  headers.set(priceAlertMutationResultHeader, "bad identifier");
  assert.equal(priceAlertMutationScopeFromHeaders(headers), undefined);
  headers.delete(priceAlertMutationSearchHeader);
  assert.equal(priceAlertMutationScopeFromHeaders(headers), undefined);
});

test("a scoped receipt is bound to this Price Alert command, exact request and result", t => {
  const previous = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "synthetic-price-alert-scope-fixture-secret";
  t.after(() => {
    if (previous === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previous;
  });
  const scope = { userId: "account-a", accountSessionId: "session-a", environment: "staging", key: "command-a" };
  const resultId = "hotel:rate-a";
  const receipt = scopedPriceAlertReceipt(scope, requestId, resultId);
  assert.ok(isPriceAlertMutationReceipt(receipt));
  assert.equal(priceAlertReceiptMatchesSearch(scope, receipt, requestId, resultId), true);
  assert.equal(priceAlertReceiptMatchesSearch(scope, receipt, requestId), false);
  assert.equal(priceAlertReceiptMatchesSearch(scope, receipt, requestId, "hotel:rate-b"), false);
  assert.equal(priceAlertReceiptMatchesSearch(scope, receipt, otherRequestId, resultId), false);
  assert.equal(priceAlertReceiptMatchesSearch({ ...scope, accountSessionId: "session-b" }, receipt, requestId, resultId), false);
  assert.equal(priceAlertReceiptMatchesSearch({ ...scope, environment: "production" }, receipt, requestId, resultId), false);
  assert.notEqual(scopedPriceAlertReceipt(scope, requestId), scopedSavedMutationReceipt(scope, requestId));
  assert.equal(scopedPriceAlertReceipt(scope, requestId, "bad identifier"), undefined);
});
