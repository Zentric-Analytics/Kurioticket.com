import assert from "node:assert/strict";
import test from "node:test";
import { adminSearchPalette, needsNavyTrendOutline } from "./adminSearchPalette";

test("search categories keep the eight approved distinct color assignments", () => {
  assert.deepEqual(adminSearchPalette, {
    WEB: "#0047FF",
    IOS: "#6221A6",
    ANDROID: "#A65A2A",
    BOT: "#111111",
    UNKNOWN: "#8F98A7",
    SUCCESS: "#087A38",
    PARTIAL: "#F5E500",
    FAILED: "#FF289B",
  });
  assert.equal(new Set(Object.values(adminSearchPalette)).size, 8);
  assert.ok(!new Set<string>(Object.values(adminSearchPalette)).has("#FFFFFF"));
  assert.ok(needsNavyTrendOutline(adminSearchPalette.BOT));
  assert.equal(needsNavyTrendOutline(adminSearchPalette.PARTIAL), false);
  // The approved Website blue needs a neutral casing for sufficient navy contrast.
  assert.equal(needsNavyTrendOutline(adminSearchPalette.WEB), true);
});
