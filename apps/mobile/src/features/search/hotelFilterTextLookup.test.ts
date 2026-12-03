import assert from "node:assert/strict";
import test from "node:test";
import { createHotelFilterTextLookup } from "./hotelFilterTextLookup";

test("normalization preserves Unicode whitespace/dash/default-locale and literal substring semantics", () => {
  const text = createHotelFilterTextLookup();
  assert.equal(text.normalize("  A\u00a0\u2003B—C  "), "a b-c");
  assert.equal(text.normalize(" E\u0301 "), "e\u0301");
  assert.equal(text.normalize(" İIıi "), "İIıi".toLocaleLowerCase());
  assert.equal(text.normalize(" GROSSẞ Σ "), "GROSSẞ Σ".toLocaleLowerCase());
  assert.equal(text.includesTerms("FULL BOARD", ["board"]), true);
  assert.equal(text.includesTerms("Hotel", ["Hotel"]), false);
  assert.equal(text.includesTerms("Hotel", ["unmatched", "hotel"]), true);
  assert.equal(text.includesTerms("Hotel", []), false);
});

test("literal lowering preserves whitespace and dashes and the captured locale", () => {
  const raw = "  I\u00a0İ—FULL BOARD\tΣẞ  ";
  for (const locale of [undefined, "en", "tr", "de"]) {
    const text = createHotelFilterTextLookup(locale);
    const expected = locale === undefined ? raw.toLocaleLowerCase() : raw.toLocaleLowerCase(locale);
    assert.equal(text.lower(raw), expected);
    assert.notEqual(text.lower(raw), text.normalize(raw), "literal term matching must not normalize its input");
  }
});

test("one calculation shares the exact lowered text between matching and normalization", t => {
  const original = String.prototype.toLocaleLowerCase; let calls = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    calls++; return original.apply(this, args);
  });
  const text = createHotelFilterTextLookup();
  assert.equal(text.normalize("  HOTEL\u00a0ROOM "), "hotel room");
  assert.equal(text.includesTerms("HOTEL ROOM", ["absent", "hotel", "room"]), true);
  assert.equal(text.normalize(" HOTEL ROOM "), "hotel room");
  assert.equal(text.includesTerms("not evaluated", []), false);
  assert.equal(calls, 1);
});

test("entry saturation computes correctly without evicting early entries", t => {
  const original = String.prototype.toLocaleLowerCase; let calls = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    calls++; return original.apply(this, args);
  });
  const text = createHotelFilterTextLookup();
  for (let index = 0; index < 4096; index++) assert.equal(text.normalize(`KEY-${index}`), `key-${index}`);
  assert.equal(calls, 4096);
  assert.equal(text.normalize("KEY-0"), "key-0"); assert.equal(calls, 4096);
  assert.equal(text.normalize("AFTER-BOUND"), "after-bound");
  assert.equal(text.normalize("AFTER-BOUND"), "after-bound"); assert.equal(calls, 4098);
  assert.equal(text.includesTerms("KEY-0", ["key"]), true); assert.equal(calls, 4098);
});

test("aggregate character admission falls back uncached without evicting existing text", t => {
  const original = String.prototype.toLocaleLowerCase; let calls = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    calls++; return original.apply(this, args);
  });
  const text = createHotelFilterTextLookup();
  const first = "A".repeat(70_000); const second = "B".repeat(70_000);
  assert.equal(text.normalize(first), "a".repeat(70_000));
  assert.equal(text.normalize(second), "b".repeat(70_000));
  assert.equal(text.normalize(second), "b".repeat(70_000));
  assert.equal(text.normalize(first), "a".repeat(70_000)); assert.equal(calls, 3);
  const oversized = "C".repeat(140_000);
  assert.equal(text.includesTerms(oversized, ["c"]), true);
  assert.equal(text.includesTerms(oversized, ["c"]), true); assert.equal(calls, 5);
});

test("separate calculations observe the current locale without sharing cached text", t => {
  const original = String.prototype.toLocaleLowerCase; let locale = "en-US"; let calls = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string) {
    calls++; return original.call(this, locale);
  });
  assert.equal(createHotelFilterTextLookup().normalize("I"), "i");
  locale = "tr";
  assert.equal(createHotelFilterTextLookup().normalize("I"), "ı"); assert.equal(calls, 2);
});

test("a failing built-in remains the original failure and cannot populate a cache entry", t => {
  const original = String.prototype.toLocaleLowerCase; const expected = new Error("synthetic locale failure"); let fail = true;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    if (fail) throw expected;
    return original.apply(this, args);
  });
  const text = createHotelFilterTextLookup();
  assert.throws(() => text.normalize("Hotel"), error => error === expected);
  fail = false; assert.equal(text.normalize("Hotel"), "hotel");
});

test("facet reset releases prior text and both admission budgets", t => {
  const original = String.prototype.toLocaleLowerCase; let calls = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    calls++; return original.apply(this, args);
  });
  const text = createHotelFilterTextLookup("en-US");
  for (let i = 0; i < 4096; i++) text.normalize(`AREA-${i}`);
  text.clear(); calls = 0;
  text.normalize("LATE FACILITY"); text.normalize("LATE FACILITY");
  assert.equal(calls, 1);
  text.normalize("AREA-0"); assert.equal(calls, 2, "previous phase text was discarded");
  text.clear();
  text.normalize("A".repeat(100_000));
  text.clear(); calls = 0;
  text.normalize("B".repeat(100_000)); text.normalize("B".repeat(100_000));
  assert.equal(calls, 1, "character admission was reset");
});
