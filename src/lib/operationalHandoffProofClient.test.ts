import assert from "node:assert/strict";
import test from "node:test";
import { clearBrowserHandoffProofs, createOperationalHandoffProofClient } from "./operationalHandoffProofClient";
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

test("a hard reload preserves the first signed-in tab owner and clears proofs on a subsequent owner change", () => {
  const now = 1_800_000_000_000;
  const expires = now + 1000;
  const proof = `v2.${expires}.${firstProof}`;
  for (const replacement of ["guest", "account:replacement"]) {
    const storage = makeStorage();
    const client = () => createOperationalHandoffProofClient(() => now, () => storage);
    const guest = client();
    guest.setActor("guest");
    guest.capture()("hotel", [quote("guest-hotel")], { correlationProof: firstProof, correlationProofExpiresAt: expires,
      resultHandoffAuthorization: proof, resultHandoffAuthorizationExpiresAt: expires });

    const registered = client();
    registered.setActor("account:first");
    assert.equal(registered.prepareResultAuthorization("hotel", "guest-hotel")(), proof);
    registered.capture()("flight", [quote("owned-flight")], { correlationProof: secondProof, correlationProofExpiresAt: expires });

    const sameAccount = client();
    sameAccount.setActor("account:first");
    assert.equal(sameAccount.prepare("hotel", "guest-hotel")(), firstProof);
    assert.equal(sameAccount.prepare("flight", "owned-flight")(), secondProof);
    assert.equal(sameAccount.prepareResultAuthorization("hotel", "guest-hotel")(), proof);

    const nextAccount = client();
    nextAccount.setActor(replacement);
    assert.equal(nextAccount.prepare("hotel", "guest-hotel")(), undefined);
    assert.equal(nextAccount.prepare("flight", "owned-flight")(), undefined);
    assert.equal(nextAccount.prepareResultAuthorization("hotel", "guest-hotel")(), undefined);
    nextAccount.setActor("account:third");
    assert.equal(nextAccount.prepareResultAuthorization("hotel", "guest-hotel")(), undefined);
  }
});

test("deliberate sign-out clears both stores and pending proof readers before navigation", () => {
  const storage = makeStorage();
  const now = 1_800_000_000_000;
  const expires = now + 1000;
  const proof = `v2.${expires}.${firstProof}`;
  const make = () => createOperationalHandoffProofClient(() => now, () => storage);
  const client = make();
  client.setActor("account:first");
  const capture = client.capture();
  const response = { correlationProof: firstProof, correlationProofExpiresAt: expires,
    resultHandoffAuthorization: proof, resultHandoffAuthorizationExpiresAt: expires };
  capture("car", [quote("owned-car")], response);
  const read = client.prepareResultAuthorization("car", "owned-car");
  assert.equal(read(), proof);
  storage.setItem(resultHandoffTransferStorageKey, "pending-transfer");

  clearBrowserHandoffProofs(storage);
  client.clear();
  assert.equal(read(), undefined);
  capture("car", [quote("late")], response);
  assert.equal(storage.values.size, 0);

  const restored = make();
  restored.setActor("guest");
  assert.equal(restored.prepare("car", "owned-car")(), undefined);
  assert.equal(restored.prepareResultAuthorization("car", "late")(), undefined);
});

test("a missing partition salt cannot restore account proofs and blocked storage keeps active in-memory grants", () => {
  const storage = makeStorage();
  const now = 1_800_000_000_000;
  const expires = now + 1000;
  const proof = `v2.${expires}.${firstProof}`;
  const response = { resultHandoffAuthorization: proof, resultHandoffAuthorizationExpiresAt: expires };
  const account = "account:first";
  const client = createOperationalHandoffProofClient(() => now, () => storage);
  client.setActor(account);
  client.capture()("flight", [quote("stored")], response);
  assert.ok([...storage.values.values()].every(value => !value.includes(account)));
  storage.removeItem("kt:handoff-owner-salt:v1");
  const restored = createOperationalHandoffProofClient(() => now, () => storage);
  restored.setActor(account);
  assert.equal(restored.prepareResultAuthorization("flight", "stored")(), undefined);

  let storageAvailable = false;
  const memory = createOperationalHandoffProofClient(() => now, () => storageAvailable ? storage : null);
  memory.setActor(account);
  memory.capture()("flight", [quote("in-memory")], response);
  storageAvailable = true;
  assert.equal(memory.prepareResultAuthorization("flight", "in-memory")(), proof);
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
