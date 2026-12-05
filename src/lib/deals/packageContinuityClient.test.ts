import assert from "node:assert/strict";
import test from "node:test";
import { activePackageContinuity, clearPackageContinuity, packageContinuityGeneration, setPackageContinuityActor } from "./packageContinuityClient";
import { browserTravelOwnerMarker } from "../operationalHandoffProofClient";

test("Package tab continuity prunes expired grants and clears when the authenticated actor changes", () => {
  const initialStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  try {
    const active = `${"a".repeat(32)}.${Date.now() + 60_000}.${"b".repeat(43)}`;
    const expired = `${"a".repeat(32)}.${Date.now() - 1}.${"b".repeat(43)}`;
    setPackageContinuityActor("guest");
    const guestGeneration = packageContinuityGeneration();
    assert.equal(activePackageContinuity("first", active), active);
    assert.equal(activePackageContinuity("second", expired), undefined);
    assert.equal(activePackageContinuity("first"), active);
    setPackageContinuityActor("account:one");
    assert.equal(activePackageContinuity("first"), undefined);
    assert.equal(packageContinuityGeneration(), guestGeneration + 1);
    assert.equal(activePackageContinuity("second", active), active);
    setPackageContinuityActor("account:other");
    assert.equal(activePackageContinuity("second"), undefined);
    assert.equal(activePackageContinuity("third", active), active);
    setPackageContinuityActor("guest");
    assert.equal(activePackageContinuity("third"), undefined);

    assert.equal(activePackageContinuity("signed-out", active), active);
    clearPackageContinuity();
    assert.equal(values.has("kt:package-continuity:v1"), false);
    assert.equal(values.has("kt:package-continuity-owner:v1"), false);
    values.set("kt:package-continuity-owner:v1", browserTravelOwnerMarker("account:prior-document", sessionStorage));
    values.set("kt:package-continuity:v1", JSON.stringify({ reloaded: active }));
    setPackageContinuityActor("account:replacement");
    assert.equal(activePackageContinuity("reloaded"), undefined);
  } finally {
    clearPackageContinuity();
    if (initialStorage) Object.defineProperty(globalThis, "sessionStorage", initialStorage);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});
