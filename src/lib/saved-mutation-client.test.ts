import assert from "node:assert/strict";
import test from "node:test";
import {
  parseSavedMutationCommandKey, savedMutationCapability, savedMutationCapabilityHeader,
  savedMutationClockHeader, savedMutationCommandHeader, savedMutationSearchHeader, savedMutationSessionHeader,
} from "@/shared/savedMutationProtocol";
import { readSavedMutationReceipt, requestSavedItemMutation } from "./saved-mutation-client";

const receipt = "c9f16abf-e168-4ef1-a76a-33c094dd45c7";
const session = "fixture-session";
const search = "2964d423-47b2-4d03-9c7d-5833af162f86";
const scope = (searchRequestId = search, isCurrentSearch = () => true) => ({ searchRequestId, isCurrentSearch });

test("a successful Saved request completes immediately and only accepts a well-formed receipt", async t => {
  const request = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    assert.ok(parseSavedMutationCommandKey(headers.get(savedMutationCommandHeader)!));
    assert.equal(headers.get(savedMutationSessionHeader), session);
    return Response.json({ item: { id: "saved" }, mutationReceipt: receipt }, { status: 201 });
  });
  const response = await requestSavedItemMutation("POST", { type: "hotel", provider: "fixture" }, session);
  assert.equal(response.status, 201);
  assert.equal(readSavedMutationReceipt(await response.json()), receipt);
  assert.equal(readSavedMutationReceipt({ mutationReceipt: "not-a-receipt" }), undefined);
  assert.equal(readSavedMutationReceipt({}), undefined);
  assert.equal(request.mock.callCount(), 1);
});

for (const method of ["POST", "DELETE"] as const) {
  test(`${method} replays a lost transport once with the same session, command, and body`, async t => {
    const writes: RequestInit[] = [];
    const request = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      if (url === "/api/dashboard/saved?type=hotel") {
        assert.equal(init.cache, "no-store");
        assert.equal(new Headers(init.headers).get(savedMutationSearchHeader), null);
        return Response.json({}, { headers: { [savedMutationCapabilityHeader]: savedMutationCapability } });
      }
      assert.equal(url, "/api/dashboard/saved");
      writes.push(init);
      if (writes.length === 1) throw new TypeError("network interrupted after send");
      return Response.json({ mutationReceipt: receipt });
    });
    const response = await requestSavedItemMutation(method, { type: "hotel", id: "fixture-saved" }, session, scope());
    assert.equal(readSavedMutationReceipt(await response.json()), receipt);
    assert.equal(request.mock.callCount(), 3);
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[1], writes[0]);
    assert.equal(new Headers(writes[0].headers).get(savedMutationSearchHeader), search);
    assert.equal(new Headers(writes[1].headers).get(savedMutationSearchHeader), search);
    assert.equal(new Headers(writes[1].headers).get(savedMutationSessionHeader), session);
  });
}

test("only keyed result mutations carry an eligible search UUID", async t => {
  const searchHeaders: Array<string | null> = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    searchHeaders.push(new Headers(init.headers).get(savedMutationSearchHeader));
    return Response.json({});
  });
  await requestSavedItemMutation("POST", { type: "flight" }, session, scope(search.toUpperCase()));
  await requestSavedItemMutation("POST", { type: "flight" }, session, scope("malformed"));
  await requestSavedItemMutation("POST", { type: "flight" }, null, scope());
  await requestSavedItemMutation("POST", { type: "search", searchType: "package" }, session, scope());
  await requestSavedItemMutation("DELETE", { type: "car", id: "account-saved" }, session);
  await requestSavedItemMutation("DELETE", { type: "car", id: "fixture" }, session, scope(search, () => false));
  assert.deepEqual(searchHeaders, [search, null, null, null, null, null]);
});

test("missing capabilities, legacy sessions, and HTTP failures never cause a mutation retry", async t => {
  const request = t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.includes("?type=")) return Response.json({});
    throw new TypeError("network unavailable");
  });
  await assert.rejects(requestSavedItemMutation("DELETE", { type: "car", id: "fixture" }, session), TypeError);
  assert.equal(request.mock.callCount(), 2);
  request.mock.resetCalls();
  await assert.rejects(requestSavedItemMutation("DELETE", { type: "car", id: "fixture" }), TypeError);
  assert.equal(request.mock.callCount(), 1);
  request.mock.resetCalls();
  request.mock.mockImplementation(async () => Response.json({}, { status: 412 }));
  assert.equal((await requestSavedItemMutation("DELETE", { type: "car", id: "fixture" }, session)).status, 412);
  assert.equal(request.mock.callCount(), 1);
});

test("a definite initial pre-write rejection can correct the device clock in the same session", async t => {
  const serverClock = Date.now() + 120_000;
  const keys: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    assert.equal(headers.get(savedMutationSessionHeader), session);
    assert.equal(headers.get(savedMutationSearchHeader), search);
    keys.push(headers.get(savedMutationCommandHeader)!);
    if (keys.length === 1) {
      return Response.json({}, { status: 400, headers: { [savedMutationClockHeader]: String(serverClock) } });
    }
    return Response.json({ mutationReceipt: receipt }, { status: 201 });
  });
  const response = await requestSavedItemMutation("POST", { type: "hotel" }, session, scope());
  assert.equal(readSavedMutationReceipt(await response.json()), receipt);
  assert.equal(keys.length, 2);
  assert.equal(keys[1], `${serverClock}.${keys[0].split(".")[1]}`);
});

test("a scoped ambiguous write stops when consent changes during the capability check", async t => {
  let current = true;
  const request = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.includes("?type=")) {
      current = false;
      return Response.json({}, { headers: { [savedMutationCapabilityHeader]: savedMutationCapability } });
    }
    assert.equal(new Headers(init.headers).get(savedMutationSearchHeader), search);
    throw new TypeError("network interrupted after send");
  });
  await assert.rejects(requestSavedItemMutation("DELETE", { type: "hotel", id: "fixture" }, session, scope(search, () => current)), TypeError);
  assert.equal(request.mock.callCount(), 2);
});

test("a definitive clock hint never reissues an invalidated scoped command", async t => {
  let current = true;
  const request = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get(savedMutationSearchHeader), search);
    current = false;
    return Response.json({}, { status: 400, headers: { [savedMutationClockHeader]: String(Date.now() + 120_000) } });
  });
  const response = await requestSavedItemMutation("POST", { type: "hotel" }, session, scope(search, () => current));
  assert.equal(response.status, 400);
  assert.equal(request.mock.callCount(), 1);
});

test("an ambiguous first result can never be retried with a different clock key", async t => {
  const keys: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.includes("?type=")) {
      return Response.json({}, { headers: { [savedMutationCapabilityHeader]: savedMutationCapability } });
    }
    keys.push(new Headers(init.headers).get(savedMutationCommandHeader)!);
    if (keys.length === 1) throw new TypeError("network interrupted after send");
    return Response.json({}, { status: 400, headers: { [savedMutationClockHeader]: String(Date.now() + 120_000) } });
  });
  assert.equal((await requestSavedItemMutation("POST", { type: "hotel" }, session)).status, 400);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});
