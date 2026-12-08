import assert from "node:assert/strict";
import test from "node:test";
import {
  priceAlertMutationCapabilityHeader, priceAlertMutationClockHeader, priceAlertMutationCommandHeader,
  priceAlertMutationResultHeader, priceAlertMutationSearchHeader, priceAlertMutationSessionHeader,
} from "@/shared/priceAlertMutationProtocol";
import { requestPriceAlertMutation, type PriceAlertSearchIntent } from "./priceAlertMutationClient";

const requestId = "2964d423-47b2-4d03-9c7d-5833af162f86";
const account = "fixture-session";
const intent = (isCurrent = () => true): PriceAlertSearchIntent => ({
  product: "CAR", requestId, resultId: "fixture-result", consent: new AbortController().signal, isCurrent,
});
const command = { method: "PATCH", alertId: "fixture/alert", status: "PAUSED" } as const;

test("browser update reuses one exact keyed attempt after an ambiguous acknowledgement", async t => {
  const mutations: RequestInit[] = [];
  const fetch = t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    if (!init.method) {
      assert.equal(path, "/api/price-alerts");
      assert.equal(new Headers(init.headers).get(priceAlertMutationSearchHeader), null);
      return Response.json({ alerts: [] }, { headers: { [priceAlertMutationCapabilityHeader]: "1" } });
    }
    assert.equal(path, "/api/price-alerts/fixture%2Falert");
    mutations.push(init);
    if (mutations.length === 1) throw new TypeError("Network loss");
    return Response.json({ alert: { status: "PAUSED" } });
  });
  const response = await requestPriceAlertMutation(command, account, intent());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { alert: { status: "PAUSED" } });
  assert.equal(fetch.mock.callCount(), 3);
  assert.deepEqual(mutations[0], mutations[1]);
  const headers = new Headers(mutations[1].headers);
  assert.equal(headers.get(priceAlertMutationSearchHeader), requestId);
  assert.equal(headers.get(priceAlertMutationResultHeader), "fixture-result");
  assert.equal(headers.get(priceAlertMutationSessionHeader), account);
  assert.match(headers.get(priceAlertMutationCommandHeader) ?? "", /^\d{13}\./);
});

test("revoked scope during capability read prevents a second mutation", async t => {
  let current = true;
  const fetch = t.mock.method(globalThis, "fetch", async (_path: string, init: RequestInit) => {
    if (init.method) throw new TypeError("Network loss");
    current = false;
    return Response.json({}, { headers: { [priceAlertMutationCapabilityHeader]: "1" } });
  });
  await assert.rejects(requestPriceAlertMutation(command, account, intent(() => current)), TypeError);
  assert.equal(fetch.mock.callCount(), 2);
});

test("an unrepresentable selected Flight result leaves the account action unscoped", async t => {
  const seen: Headers[] = [];
  t.mock.method(globalThis, "fetch", async (_path: string, init: RequestInit) => {
    seen.push(new Headers(init.headers));
    return Response.json({ alert: { status: "PAUSED" } });
  });
  assert.equal((await requestPriceAlertMutation(command, account, {
    ...intent(), product: "FLIGHT", resultId: "x".repeat(4097),
  })).status, 200);
  assert.equal(seen.length, 1);
  assert.ok(seen[0].has(priceAlertMutationCommandHeader));
  assert.equal(seen[0].get(priceAlertMutationSearchHeader), null);
  assert.equal(seen[0].get(priceAlertMutationResultHeader), null);
});

test("a clock hint can correct a standalone alert with neither original search nor optional observation", async t => {
  const initialHeaders: Headers[] = [];
  const correctedClock = Date.now() + 120_000;
  t.mock.method(globalThis, "fetch", async (_path: string, init: RequestInit) => {
    initialHeaders.push(new Headers(init.headers));
    if (initialHeaders.length === 1) {
      return Response.json({}, { status: 400, headers: { [priceAlertMutationClockHeader]: String(correctedClock) } });
    }
    return Response.json({ alert: { status: "PAUSED" } });
  });
  const response = await requestPriceAlertMutation(command, account);
  assert.equal(response.status, 200);
  assert.equal(initialHeaders.length, 2);
  assert.ok(initialHeaders.every(headers => headers.get(priceAlertMutationSearchHeader) === null
    && headers.get(priceAlertMutationResultHeader) === null && headers.get(priceAlertMutationSessionHeader) === account));
  assert.equal(initialHeaders[1].get(priceAlertMutationCommandHeader),
    `${correctedClock}.${initialHeaders[0].get(priceAlertMutationCommandHeader)?.split(".")[1]}`);
});
