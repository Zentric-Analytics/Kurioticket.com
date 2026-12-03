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


test("cooperative ASCII capability preserves explicit locale and Unicode fallback outputs", () => {
  const samples = ["District 10204, Paris", "Independent Room 10204", "I i J", "I\u0307", "J\u0301", "I\u0300", "İIıi", "ΟΣ ΣΟΣ", "GROSSẞ", "  A\u00a0B—C  ", "\u0000ASCII\t\n\u007f", "é Hotel", ""];
  for (const locale of ["en", "tr", "az", "lt"]) {
    const text = createHotelFilterTextLookup(locale, true);
    for (const raw of samples) {
      assert.equal(text.lower(raw), raw.toLocaleLowerCase(locale), `${locale}: literal`);
      const normalized = raw.trim().replace(/[‐‑‒–—]/g, "-").replace(/\s+/g, " ");
      assert.equal(text.normalize(raw), normalized.toLocaleLowerCase(locale), `${locale}: normalized`);
      assert.equal(text.includesTerms(raw, ["room", "i", "σ"]), ["room", "i", "σ"].some(term => raw.toLocaleLowerCase(locale).includes(term)));
    }
    text.clear();
    for (const raw of samples) assert.equal(text.lower(raw), raw.toLocaleLowerCase(locale));
  }
});

test("explicit English cooperative high-cardinality ASCII uses three native calls and survives cache clears", t => {
  const original = String.prototype.toLocaleLowerCase; let calls = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    calls++; assert.deepEqual(args, ["en"]); return original.apply(this, args);
  });
  const text = createHotelFilterTextLookup("en", true);
  for (let index = 0; index < 10000; index++) {
    assert.equal(text.lower(`District ${index}, Paris`), `district ${index}, paris`);
    assert.equal(text.lower(`Independent Room ${index}`), `independent room ${index}`);
  }
  assert.equal(calls, 3, "first actual lower plus two native capability probes, not a native timing claim");
  text.clear(); assert.equal(text.lower("Independent Room after clear"), "independent room after clear");
  assert.equal(calls, 3, "capability survives facet clears, including saturated cache");
  assert.equal(text.lower("É Hotel"), "é hotel"); assert.equal(calls, 4, "Unicode is still native");
});

test("cooperative cache admission still preserves entry/character bounds and native fallback", t => {
  const original = String.prototype.toLocaleLowerCase; let calls = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    calls++; return original.apply(this, args);
  });
  const text = createHotelFilterTextLookup("en", true);
  for (let index = 0; index < 4096; index++) assert.equal(text.lower(`É${index}`), `é${index}`);
  assert.equal(calls, 4098);
  assert.equal(text.lower("É0"), "é0"); assert.equal(calls, 4098);
  assert.equal(text.lower("É late"), "é late"); assert.equal(text.lower("É late"), "é late"); assert.equal(calls, 4100);
  text.clear(); calls = 0;
  const first = "É".repeat(70000), second = "À".repeat(70000);
  assert.equal(text.lower(first), "é".repeat(70000)); assert.equal(text.lower(second), "à".repeat(70000));
  assert.equal(text.lower(second), "à".repeat(70000)); assert.equal(text.lower(first), "é".repeat(70000));
  assert.equal(calls, 3, "character saturation does not evict the first entry or reprobe");
  text.clear(); assert.equal(text.lower(second), "à".repeat(70000)); assert.equal(text.lower(second), "à".repeat(70000));
  assert.equal(calls, 4, "clear resets character admission");
});

test("cooperative first native failure and invalid locale preserve original throw timing", t => {
  const original = String.prototype.toLocaleLowerCase, expected = new Error("synthetic first native failure");
  let calls = 0, fail = true;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    calls++; if (fail) throw expected; return original.apply(this, args);
  });
  const text = createHotelFilterTextLookup("en", true);
  assert.throws(() => text.lower("District 1"), error => error === expected); assert.equal(calls, 1);
  fail = false; assert.equal(text.lower("District 1"), "district 1"); assert.equal(calls, 4);
  assert.equal(text.lower("Independent 2"), "independent 2"); assert.equal(calls, 4);
  const invalid = createHotelFilterTextLookup("not_a_locale", true); calls = 0;
  assert.throws(() => invalid.lower("District 1"), RangeError); assert.equal(calls, 1);
  assert.throws(() => invalid.lower("District 1"), RangeError); assert.equal(calls, 2);
});

test("failed native capability probes preserve successful first output and disable acceleration", t => {
  const original = String.prototype.toLocaleLowerCase;
  for (const failedCall of [2, 3]) {
    let calls = 0;
    const mocked = t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
      if (++calls === failedCall) throw Error("synthetic probe failure");
      return original.apply(this, args);
    });
    const text = createHotelFilterTextLookup("en", true);
    assert.equal(text.lower("District 1"), "district 1"); assert.equal(calls, failedCall);
    assert.equal(text.lower("District 2"), "district 2"); assert.equal(calls, failedCall + 1);
    text.clear(); assert.equal(text.lower("Independent 3"), "independent 3"); assert.equal(calls, failedCall + 2);
    mocked.mock.restore();
  }
});

test("implicit default keeps uppercase I native after successful probe and default-locale changes", t => {
  const original = String.prototype.toLocaleLowerCase; let currentLocale = "en", calls = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    calls++; assert.equal(args.length, 0); return original.call(this, currentLocale);
  });
  const text = createHotelFilterTextLookup(undefined, true);
  assert.equal(text.lower("District 1"), "district 1"); assert.equal(calls, 2, "first actual call and no-I probe only");
  assert.equal(text.lower("District 2"), "district 2"); assert.equal(calls, 2);
  assert.equal(text.lower("Independent 1"), "independent 1"); assert.equal(calls, 3);
  currentLocale = "tr";
  assert.equal(text.lower("Independent 2"), "ındependent 2"); assert.equal(calls, 4);
  text.clear(); assert.equal(text.lower("Independent 1"), "ındependent 1"); assert.equal(calls, 5);
  assert.equal(text.lower("District 3"), "district 3"); assert.equal(calls, 5);
});


test("capability mismatches fail closed separately for no-I and uppercase-I input", t => {
  const original = String.prototype.toLocaleLowerCase;
  for (const mismatchAt of [2, 3]) {
    let calls = 0;
    const mocked = t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
      if (++calls === mismatchAt) return "synthetic unsupported capability mapping";
      return original.apply(this, args);
    });
    const text = createHotelFilterTextLookup("en", true);
    assert.equal(text.lower("District 1"), "district 1");
    const afterProbe = calls;
    assert.equal(text.lower("District 2"), "district 2");
    assert.equal(calls, afterProbe + (mismatchAt === 2 ? 1 : 0));
    const beforeI = calls;
    assert.equal(text.lower("Independent 1"), "independent 1");
    assert.equal(calls, beforeI + 1, "unsupported I mapping always retains native fallback");
    mocked.mock.restore();
  }
});
