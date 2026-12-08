import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as priceAlertWire from "../../../../src/shared/priceAlertMutationProtocol";
import { priceAlertMutationCapability, priceAlertMutationCapabilityHeader, priceAlertMutationClockHeader,
  priceAlertMutationCommandHeader, priceAlertMutationResultHeader, priceAlertMutationSearchHeader,
} from "../../../../src/shared/priceAlertMutationProtocol";
import { nativeTravelApiHarness } from "./testsupport/travelApiHarness";

const base = "https://staging.kurioticket.com";
const path = "/api/mobile/v1/price-alerts";
const activityPath = "/api/activity/price-alerts";
const searchId = "78e1de9e-6dfe-494f-9fdb-83726d83bf64";
const receipt = "78e1de9e-6dfe-494f-9fdb-83726d83bf65";
const token = "A".repeat(43);
const visitor = { headers: async () => ({ "x-kt-visitor": token }), trackingContext: () => 7 };
const turn = () => new Promise<void>(resolve => setImmediate(resolve));

function loadFixtureModule<T>(path: string, dependencies: Record<string, unknown>): T {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  runInNewContext(outputText, { exports, TextEncoder, require: (name: string) => {
    assert.ok(name in dependencies, name);
    return dependencies[name];
  } });
  return exports as T;
}

test("native Car opaque result references reach the first command even with an immediately ready session", async () => {
  let digests = 0;
  const crypto = loadFixtureModule<unknown>("../../node_modules/expo-crypto/src/Crypto.ts", {
    "base64-js": {}, "expo-modules-core": {},
    "./Crypto.types": { CryptoDigestAlgorithm: { SHA256: "SHA-256" } },
    "./ExpoCrypto": { default: {
      digest(_algorithm: string, output: Uint8Array, data: Uint8Array) {
        digests++;
        output.set(createHash("sha256").update(data).digest());
      },
      digestStringAsync: () => assert.fail("opaque result unexpectedly depends on a later asynchronous native callback"),
    } },
  });
  const rawResult = `provider result / 北京 / ${"opaque".repeat(90)}`;
  const expected = createHash("sha256").update(rawResult).digest("hex");
  for (const platform of ["android", "ios"]) {
    const { captureNativePriceAlertSearch } = loadFixtureModule<typeof import("../features/privacy/nativePriceAlertSearch")>("../features/privacy/nativePriceAlertSearch.ts", {
      "expo-crypto": crypto, react: {}, "react-native": { Platform: { OS: platform } },
      "../../../../../src/shared/priceAlertMutationProtocol": priceAlertWire,
      "./journeyEvents": { journeyEvents: { hasSearch: (id: string) => id === searchId } },
      "./visitorIdentity": { visitorIdentity: visitor },
    });
    const h = nativeTravelApiHarness(platform, "0.3.0", base, async (url) => url.endsWith(activityPath)
      ? Response.json({ accepted: true }) : Response.json({ alert: { id: "alert" }, mutationReceipt: receipt }), { visitor });
    assert.equal(captureNativePriceAlertSearch("78e1de9e-6dfe-494f-9fdb-83726d83bf99", rawResult), undefined);
    const mutation = h.capturePriceAlertMutation(captureNativePriceAlertSearch(searchId, rawResult));
    await h.api.createPriceAlert({ type: "CAR" }, mutation);
    await turn();
    assert.equal(h.calls.length, 2);
    assert.equal(new Headers(h.calls[0].init.headers).get(priceAlertMutationResultHeader), expected);
    assert.equal(new Headers(h.calls[0].init.headers).get(priceAlertMutationSearchHeader), searchId);
    assert.equal(JSON.parse(String(h.calls[1].init.body)).resultId, expected);
    assert.ok(!JSON.stringify(h.calls).includes(rawResult));
  }
  assert.equal(digests, 2);
});

for (const [platform, type, resultId] of [["android", "HOTEL", "hotel-property"], ["ios", "CAR", "car-result"]] as const) {
  test(`${platform}: ${type} acknowledgments publish exact create, pause and reactivation receipts without waiting for activity delivery`, async () => {
    const finishDelivery: Array<(response: Response) => void> = [];
    let status = "ACTIVE";
    let sequence = 0;
    const h = nativeTravelApiHarness(platform, "0.3.0", base, async (url, init) => {
      if (url.endsWith(activityPath)) return new Promise(resolve => finishDelivery.push(resolve));
      if (init.method === "PATCH") status = JSON.parse(String(init.body)).status;
      return Response.json({ alert: { id: "alert", type, status }, mutationReceipt: receipt });
    }, { visitor, randomUUID: () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}` });
    const mutation = h.capturePriceAlertMutation({ context: 7, requestId: searchId, readResultId: () => resultId });

    await h.api.createPriceAlert({ type }, mutation);
    assert.equal((await h.api.updatePriceAlertStatus("alert", "PAUSED", mutation)).alert.status, "PAUSED");
    assert.equal((await h.api.updatePriceAlertStatus("alert", "ACTIVE", mutation)).alert.status, "ACTIVE");
    await turn();
    assert.equal(finishDelivery.length, 3, "business responses resolve while all optional requests remain pending");
    const essential = h.calls.filter(call => call.url.includes(path));
    const optional = h.calls.filter(call => call.url.endsWith(activityPath));
    assert.deepEqual(essential.map(call => call.init.method), ["POST", "PATCH", "PATCH"]);
    assert.equal(new Set(essential.map(({ init }) => new Headers(init.headers).get(priceAlertMutationCommandHeader))).size, 3);
    for (const { init } of essential) {
      const headers = new Headers(init.headers);
      assert.equal(headers.get(priceAlertMutationSearchHeader), searchId);
      assert.equal(headers.get(priceAlertMutationResultHeader), resultId);
      assert.equal(headers.get("x-kt-visitor"), null);
      assert.equal(headers.get("x-mobile-platform"), platform);
      assert.equal(JSON.parse(String(init.body)).journeyRequestId, undefined);
    }
    const actions = ["price_alert_created", "price_alert_paused", "price_alert_reactivated"];
    optional.forEach(({ init }, index) => {
      const { eventId, ...payload } = JSON.parse(String(init.body));
      assert.ok(eventId);
      assert.deepEqual(payload, { action: actions[index], requestId: searchId, resultId, mutationReceipt: receipt });
      assert.equal(new Headers(init.headers).get("x-kt-visitor"), token);
    });
    for (const resolve of finishDelivery) resolve(Response.json({ accepted: true }));
  });
}

test("Flight itinerary observations can omit a representative result and account management remains independent", async () => {
  const h = nativeTravelApiHarness("ios", "0.3.0", base, async (url) => url.endsWith(activityPath)
    ? Response.json({ accepted: true })
    : Response.json({ alert: { id: "alert", type: "FLIGHT" }, deleted: true, id: "alert", mutationReceipt: receipt }), { visitor });
  const mutation = h.capturePriceAlertMutation({ context: 7, requestId: searchId });
  await h.api.createPriceAlert({ type: "FLIGHT" }, mutation);
  await h.api.updatePriceAlertStatus("alert", "PAUSED");
  await h.api.updatePriceAlertStatus("alert", "ACTIVE");
  await h.api.deletePriceAlert("alert");
  await turn();
  const essential = h.calls.filter(call => call.url.includes(path));
  assert.deepEqual(essential.map(({ init }) => new Headers(init.headers).get(priceAlertMutationSearchHeader)), [searchId, null, null, null]);
  assert.ok(essential.every(({ init }) => new Headers(init.headers).get(priceAlertMutationResultHeader) === null));
  assert.ok(essential.every(({ init }) => new Headers(init.headers).get(priceAlertMutationCommandHeader)));
  const events = h.calls.filter(call => call.url.endsWith(activityPath));
  assert.equal(events.length, 1);
  assert.equal(JSON.parse(String(events[0].init.body)).resultId, undefined);
});

test("price alert clock correction and ambiguous replay retain their exact scoped command", async () => {
  for (const failure of ["network", "clock"]) {
    const clock = Date.now() - 60_000;
    let writes = 0;
    const h = nativeTravelApiHarness("android", "0.3.0", base, async (url, init) => {
      if (url.endsWith(activityPath)) return Response.json({ accepted: true });
      if (init.method === "PATCH" && ++writes === 1) {
        if (failure === "network") throw Error("reply lost");
        return Response.json({ error: "Invalid key" }, { status: 400, headers: { [priceAlertMutationClockHeader]: String(clock) } });
      }
      return Response.json({ alert: { id: "alert" }, mutationReceipt: receipt }, {
        headers: { [priceAlertMutationCapabilityHeader]: priceAlertMutationCapability },
      });
    }, { visitor });
    const mutation = h.capturePriceAlertMutation({ context: 7, requestId: searchId, readResultId: () => "car-result" });
    await h.api.updatePriceAlertStatus("alert", "ACTIVE", mutation);
    await turn();
    const writesOnly = h.calls.filter(call => call.init.method === "PATCH");
    assert.equal(writesOnly.length, 2);
    const headers = writesOnly.map(({ init }) => new Headers(init.headers));
    const commands = headers.map(header => header.get(priceAlertMutationCommandHeader)!);
    if (failure === "network") assert.equal(commands[0], commands[1]);
    else assert.equal(commands[1], `${clock}.${commands[0].split(".")[1]}`);
    assert.ok(headers.every(header => header.get(priceAlertMutationSearchHeader) === searchId));
    assert.ok(headers.every(header => header.get(priceAlertMutationResultHeader) === "car-result"));
    assert.equal(writesOnly[0].init.body, writesOnly[1].init.body);
    if (failure === "network") {
      const capability = h.calls.find(call => !call.init.method)!;
      assert.equal(new Headers(capability.init.headers).get(priceAlertMutationSearchHeader), null);
      assert.equal(new Headers(capability.init.headers).get(priceAlertMutationResultHeader), null);
    }
    assert.equal(h.calls.filter(call => call.url.endsWith(activityPath)).length, 1);
  }
});

test("transient price alert activity delivery retries the same event and receipt without repeating the account mutation", { timeout: 3000 }, async () => {
  const optionalBodies: RequestInit["body"][] = [];
  let finish!: () => void;
  const retried = new Promise<void>(resolve => { finish = resolve; });
  const h = nativeTravelApiHarness("android", "0.3.0", base, async (url, init) => {
    if (!url.endsWith(activityPath)) return Response.json({ alert: { id: "alert" }, mutationReceipt: receipt });
    optionalBodies.push(init.body);
    if (optionalBodies.length === 1) return Response.json({ retryable: true }, { status: 503 });
    finish();
    return Response.json({ accepted: true });
  }, { visitor });
  const mutation = h.capturePriceAlertMutation({ context: 7, requestId: searchId, readResultId: () => "car-result" });
  await h.api.createPriceAlert({ type: "CAR" }, mutation);
  await retried;
  assert.equal(optionalBodies.length, 2);
  assert.equal(optionalBodies[0], optionalBodies[1]);
  assert.equal(JSON.parse(String(optionalBodies[1])).mutationReceipt, receipt);
  assert.equal(h.calls.filter(call => call.url.endsWith(path)).length, 1);
});

test("receiptless ACKs, no-ops and changed consent never emit price alert activity", async () => {
  let context: number | null = 7;
  let scenario = "legacy";
  const h = nativeTravelApiHarness("android", "0.3.0", base, async (_url, init) => {
    if (scenario === "legacy") return Response.json({ alert: { id: "alert" } });
    if (scenario === "duplicate") return Response.json({ duplicate: true, mutationReceipt: receipt }, { status: 409 });
    if (scenario === "withdrawal") context = null;
    assert.equal(init.method, "POST");
    return Response.json({ alert: { id: "alert" }, mutationReceipt: receipt });
  }, { visitor: { ...visitor, trackingContext: () => context } });
  const mutation = h.capturePriceAlertMutation({ context: 7, requestId: searchId, readResultId: () => "hotel" });
  await h.api.createPriceAlert({ type: "HOTEL" }, mutation);
  scenario = "duplicate";
  await assert.rejects(h.api.createPriceAlert({ type: "HOTEL" }, mutation), { status: 409 });
  scenario = "withdrawal";
  await h.api.createPriceAlert({ type: "HOTEL" }, mutation);
  scenario = "stale";
  context = 7;
  const unknownResult = h.capturePriceAlertMutation({ context: 7, requestId: searchId, readResultId: () => undefined });
  await h.api.createPriceAlert({ type: "HOTEL" }, unknownResult);
  await turn();
  assert.equal(new Headers(h.calls.at(-1)?.init.headers).get(priceAlertMutationSearchHeader), null);
  assert.ok(h.calls.every(call => call.url.endsWith(path)));
});

test("a retained price alert control cannot mutate a replacement account after an asynchronous list", async () => {
  const h = nativeTravelApiHarness("ios", "0.3.0", base, async () => Response.json({ alerts: [] }), { visitor });
  const original = h.capturePriceAlertMutation({ context: 7, requestId: searchId });
  await h.api.priceAlerts(original);
  h.setSession({ user: { id: "different" }, token: "different-token" });
  await assert.rejects(h.api.createPriceAlert({ type: "FLIGHT" }, original), { code: "cancelled" });
  assert.equal(h.calls.length, 1);
  assert.equal(new Headers(h.calls[0].init.headers).get("authorization"), "Bearer test-session");
});
