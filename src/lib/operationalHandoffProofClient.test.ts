import assert from "node:assert/strict";
import test from "node:test";
import { createOperationalHandoffProofClient } from "./operationalHandoffProofClient";
import { resultHandoffTransferStorageKey } from "./resultHandoffAuthorizationWire";

const firstProof = "A".repeat(43);
const secondProof = "B".repeat(43);
const quote = (id: string) => ({ id });

function makeStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    values,
  };
}

test("the original proof survives reload, filtering, sorting, and subsequent searches within the tab", () => {
  const storage = makeStorage();
  const otherTab = makeStorage();
  let now = 1000;
  const client = createOperationalHandoffProofClient(() => now, () => storage);
  client.setActor("guest");
  const earlier = client.capture();
  const later = client.capture();
  later("flight", [quote("two")], { correlationProof: secondProof, correlationProofExpiresAt: 3000 });
  earlier("flight", [quote("one-b"), quote("one-a")], { correlationProof: firstProof, correlationProofExpiresAt: 2000 });

  const restored = createOperationalHandoffProofClient(() => now, () => storage);
  restored.setActor("guest");
  const separateTab = createOperationalHandoffProofClient(() => now, () => otherTab);
  separateTab.setActor("guest");
  assert.equal(restored.prepare("flight", "two")(), secondProof);
  assert.equal(restored.prepare("flight", "one-a")(), firstProof);
  assert.equal(restored.prepare("flight", "one-b")(), firstProof);
  assert.equal(restored.prepare("hotel", "one-b")(), undefined);
  assert.equal(separateTab.prepare("flight", "one-b")(), undefined);
  const retry = restored.prepare("flight", "one-a");
  assert.equal(retry(), firstProof);
  assert.equal(retry(), firstProof, "a transport retry can reuse the same proof");
  now = 2000;
  assert.equal(retry(), undefined, "an exact expired proof no longer dispatches");
  assert.equal(restored.prepare("flight", "two")(), secondProof);
  assert.ok([...storage.values.values()].every(value => !value.includes(firstProof)));
});

test("result-bound grants survive same-tab refresh, respect the exact result and do not revive legacy expiry", () => {
  const storage = makeStorage();
  let now = 1_800_000_000_000;
  const expires = now + 60 * 60_000 + 1000;
  const proof = `v2.${expires}.${firstProof}`;
  const client = createOperationalHandoffProofClient(() => now, () => storage);
  client.setActor("account:original");
  client.capture()("flight", [quote("refresh-child")], {
    resultHandoffAuthorization: proof, resultHandoffAuthorizationExpiresAt: expires,
    correlationProof: firstProof, correlationProofExpiresAt: now + 60 * 60_000,
  });
  now += 60 * 60_000;
  const restored = createOperationalHandoffProofClient(() => now, () => storage);
  restored.setActor("account:original");
  assert.equal(restored.prepare("flight", "refresh-child")(), undefined);
  assert.equal(restored.prepareResultAuthorization("flight", "refresh-child")(), proof);
  assert.equal(restored.prepareResultAuthorization("flight", "sibling")(), undefined);
  const replacement = createOperationalHandoffProofClient(() => now, () => storage);
  replacement.setActor("account:replacement");
  assert.equal(replacement.prepareResultAuthorization("flight", "refresh-child")(), undefined);
  now = expires;
  assert.equal(restored.prepareResultAuthorization("flight", "refresh-child")(), undefined);
});

test("a server-exchanged Package grant is adopted once in the target tab", () => {
  const now = 1_800_000_000_000;
  const expires = now + 1000;
  const source = makeStorage();
  const target = makeStorage();
  const proof = `v2.${expires}.${firstProof}`;
  target.setItem(resultHandoffTransferStorageKey, JSON.stringify({ product: "hotel", resultIds: ["selected-rate"],
    resultHandoffAuthorization: proof, resultHandoffAuthorizationExpiresAt: expires }));
  const a = createOperationalHandoffProofClient(() => now, () => source);
  const b = createOperationalHandoffProofClient(() => now, () => target);
  a.setActor("guest");
  b.setActor("guest");
  assert.equal(target.getItem(resultHandoffTransferStorageKey), null);
  assert.equal(a.prepareResultAuthorization("hotel", "selected-rate")(), undefined);
  assert.equal(b.prepareResultAuthorization("hotel", "selected-rate")(), proof);
  assert.equal(b.prepareResultAuthorization("hotel", "unrelated")(), undefined);
  b.setActor("account:one");
  b.setActor("account:two");
  assert.equal(b.prepareResultAuthorization("hotel", "selected-rate")(), undefined);
});

test("guest sign-in retains a candidate for server verification, while logout and switching clear proofs", () => {
  const storage = makeStorage();
  const client = createOperationalHandoffProofClient(() => 1000, () => storage);
  client.setActor("guest");
  client.capture()("hotel", [quote("guest-hotel")], { correlationProof: firstProof, correlationProofExpiresAt: 2000 });
  const guestAction = client.prepare("hotel", "guest-hotel");
  client.setActor(null);
  assert.equal(guestAction(), undefined);
  client.setActor("account:one");
  assert.equal(guestAction(), undefined);
  assert.equal(client.prepare("hotel", "guest-hotel")(), firstProof);
  client.capture()("car", [quote("car")], { correlationProof: secondProof, correlationProofExpiresAt: 2000 });
  assert.ok([...storage.values.values()].every(value => !value.includes("account:one")));
  const oldAccountSearch = client.capture();
  const oldAccountAction = client.prepare("car", "car");
  client.setActor("account:two");
  oldAccountSearch("car", [quote("late")], { correlationProof: firstProof, correlationProofExpiresAt: 2000 });
  assert.equal(oldAccountAction(), undefined);
  assert.equal(client.prepare("hotel", "guest-hotel")(), undefined);
  assert.equal(client.prepare("car", "late")(), undefined);
  client.capture()("car", [quote("car")], { correlationProof: firstProof, correlationProofExpiresAt: 2000 });
  client.setActor("guest");
  assert.equal(client.prepare("car", "car")(), undefined);
  assert.equal(storage.values.size, 0);
});

test("conflicting results, malformed proofs, and expired entries cannot supply correlation", () => {
  const client = createOperationalHandoffProofClient(() => 1000, () => null);
  client.setActor("guest");
  const capture = client.capture();
  capture("car", [quote("shared")], { correlationProof: firstProof, correlationProofExpiresAt: 2000 });
  const beforeConflict = client.prepare("car", "shared");
  assert.equal(beforeConflict(), firstProof, "storage denial keeps continuity in the current page");
  capture("car", [quote("shared")], { correlationProof: secondProof, correlationProofExpiresAt: 2000 });
  capture("flight", [quote("already-expired")], { correlationProof: firstProof, correlationProofExpiresAt: 1000 });
  capture("flight", [quote("invalid")], { correlationProof: "bad", correlationProofExpiresAt: 2000 });
  assert.equal(beforeConflict(), undefined);
  assert.equal(client.prepare("car", "shared")(), undefined);
  assert.equal(client.prepare("flight", "already-expired")(), undefined);
  assert.equal(client.prepare("flight", "invalid")(), undefined);
});

test("clock skew does not discard fresh inventory and display-only IDs do not enter browser storage", () => {
  let now = 1000;
  const storage = makeStorage();
  const client = createOperationalHandoffProofClient(() => now, () => storage);
  client.setActor("guest");
  client.capture()("flight", [quote("live"), { id: "display-only", sandboxDisplayOnly: true }], {
    correlationProof: firstProof, correlationProofExpiresAt: now + 60 * 60_000 + 5000,
  });
  assert.equal(client.prepare("flight", "live")(), firstProof);
  assert.equal(client.prepare("flight", "display-only")(), undefined);
  assert.ok([...storage.values.values()].every(value => !value.includes("display-only")));
  now += 60 * 60_000;
  assert.equal(client.prepare("flight", "live")(), undefined);
});
