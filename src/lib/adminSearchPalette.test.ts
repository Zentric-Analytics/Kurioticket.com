import assert from "node:assert/strict";
import test from "node:test";
import { adminSearchPalette, needsNavyMarkerBorder } from "./adminSearchPalette";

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
  assert.ok(needsNavyMarkerBorder(adminSearchPalette.BOT));
  assert.ok(needsNavyMarkerBorder(adminSearchPalette.IOS));
  assert.ok(needsNavyMarkerBorder(adminSearchPalette.ANDROID));
  assert.ok(needsNavyMarkerBorder(adminSearchPalette.SUCCESS));
  assert.equal(needsNavyMarkerBorder(adminSearchPalette.PARTIAL), false);
  // The approved Website blue and Bots black need subtle marker borders on navy.
  assert.equal(needsNavyMarkerBorder(adminSearchPalette.WEB), true);
});
