import assert from "node:assert/strict";
import test from "node:test";
import { createHotelOptionWorkCache } from "./hotelOptionWorkCache";

test("exact input and operation scopes retain empty labels and zero masks", () => {
  const cache = createHotelOptionWorkCache(); let calls = 0;
  const label = () => { calls++; return ""; }, mask = () => { calls++; return 0; };
  assert.equal(cache.string("label", " I—İ ", label), "");
  assert.equal(cache.string("label", " I—İ ", label), "");
  assert.equal(cache.mask("meals", " I—İ ", mask), 0);
  assert.equal(cache.mask("meals", " I—İ ", mask), 0); assert.equal(calls, 2);
  assert.equal(cache.string("facility-label", " I—İ ", () => "different cleanup"), "different cleanup");
  assert.equal(cache.mask("bedTypes", " I—İ ", () => 7), 7);
  assert.equal(cache.mask("facility-exclusion", " I—İ ", () => 1), 1);
  assert.equal(cache.string("label", "I—İ", () => "different exact input"), "different exact input");
});

test("entry admission is shared across string and mask scopes and never evicts", () => {
  const cache = createHotelOptionWorkCache(); let calls = 0;
  for (let index = 0; index < 4096; index++) cache.string("label", String(index), () => String(index));
  assert.equal(cache.string("label", "0", () => { throw new Error("evicted"); }), "0");
  const compute = () => { calls++; return 3; };
  assert.equal(cache.mask("meals", "late", compute), 3);
  assert.equal(cache.mask("meals", "late", compute), 3); assert.equal(calls, 2);
});

test("aggregate string admission includes keys and values across scopes", () => {
  const cache = createHotelOptionWorkCache(); let calls = 0;
  const first = "A".repeat(70_000), second = "B".repeat(70_000);
  const compute = () => { calls++; return second; };
  assert.equal(cache.string("label", first, () => first), first);
  assert.equal(cache.string("facility-label", second, compute), second);
  assert.equal(cache.string("facility-label", second, compute), second); assert.equal(calls, 2);
  assert.equal(cache.string("label", first, () => { throw new Error("evicted"); }), first);
  const oversized = "C".repeat(262_145); let maskCalls = 0;
  for (let i = 0; i < 2; i++) assert.equal(cache.mask("bedTypes", oversized, () => { maskCalls++; return 1; }), 1);
  assert.equal(maskCalls, 2);
});

test("failed computations are not retained and independent calculations stay fresh", () => {
  const cache = createHotelOptionWorkCache(), expected = new Error("synthetic failure");
  assert.throws(() => cache.string("normalized", "I", () => { throw expected; }), error => error === expected);
  assert.equal(cache.string("normalized", "I", () => "i"), "i");
  assert.equal(createHotelOptionWorkCache().string("normalized", "I", () => "ı"), "ı");
  assert.throws(() => cache.mask("meals", "text", () => { throw expected; }), error => error === expected);
  assert.equal(cache.mask("meals", "text", () => 2), 2);
});

test("nested computation rechecks the shared entry budget before outer admission", () => {
  const cache = createHotelOptionWorkCache(); let outerCalls = 0;
  for (let index = 0; index < 4095; index++) cache.string("label", String(index), () => String(index));
  const outer = () => {
    outerCalls++;
    return cache.string("label", "inner", () => "nested result");
  };
  assert.equal(cache.string("provider-room", "outer", outer), "nested result");
  assert.equal(cache.string("provider-room", "outer", outer), "nested result");
  assert.equal(outerCalls, 2, "the nested final entry prevents outer admission");
  assert.equal(cache.string("label", "inner", () => { throw new Error("evicted"); }), "nested result");
});

test("facet reset discards previous entries and restores entry and character admission", () => {
  const cache = createHotelOptionWorkCache(); let calls = 0;
  const compute = () => { calls++; return 7; };
  for (let i = 0; i < 4096; i++) cache.string("label", String(i), () => String(i));
  cache.clear();
  assert.equal(cache.mask("meals", "late", compute), 7);
  assert.equal(cache.mask("meals", "late", compute), 7); assert.equal(calls, 1);
  assert.equal(cache.string("label", "0", () => "new phase"), "new phase");
  cache.clear();
  const large = "A".repeat(100_000);
  cache.string("label", large, () => large);
  cache.clear(); calls = 0;
  const later = "B".repeat(100_000);
  const label = () => { calls++; return later; };
  assert.equal(cache.string("label", later, label), later);
  assert.equal(cache.string("label", later, label), later); assert.equal(calls, 1);
});
