import assert from "node:assert/strict";
import test from "node:test";
import { adminSearchDarkPalette, adminSearchLightPalette, needsNavyMarkerBorder } from "./adminSearchPalette";

test("search categories keep the eight approved color assignments on navy and light surfaces", () => {
  assert.deepEqual(adminSearchDarkPalette, {
    WEB: "#448BFF",
    IOS: "#BE76FF",
    ANDROID: "#FF8A24",
    BOT: "#25D9ED",
    UNKNOWN: "#A4AFBC",
    SUCCESS: "#34D06B",
    PARTIAL: "#F5DB24",
    FAILED: "#FF4599",
  });
  assert.deepEqual(adminSearchLightPalette, {
    WEB: "#005CE6",
    IOS: "#8426D4",
    ANDROID: "#C65D00",
    BOT: "#007F95",
    UNKNOWN: "#64748B",
    SUCCESS: "#16803D",
    PARTIAL: "#947700",
    FAILED: "#D41478",
  });
  for (const palette of [adminSearchDarkPalette, adminSearchLightPalette]) {
    const colors = new Set<string>(Object.values(palette));
    assert.equal(colors.size, 8);
    assert.ok(!colors.has("#FFFFFF"));
  }
});

test("all approved navy chart colors meet the 4.5:1 marker contrast threshold", () => {
  for (const color of Object.values(adminSearchDarkPalette)) {
    assert.equal(needsNavyMarkerBorder(color), false, color);
  }
  // The helper still protects arbitrary lower-contrast markers.
  assert.equal(needsNavyMarkerBorder("#111111"), true);
  assert.equal(needsNavyMarkerBorder("#6221A6"), true);
});

test("light surface marker colors meet the 3:1 graphical contrast threshold", () => {
  function luminance(color: string) {
    const [r, g, b] = [1, 3, 5].map(offset => {
      const v = parseInt(color.slice(offset, offset + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return r * 0.2126 + g * 0.7152 + b * 0.0722;
  }
  for (const color of Object.values(adminSearchLightPalette)) {
    assert.ok((luminance("#F8FAFC") + 0.05) / (luminance(color) + 0.05) >= 3, color);
  }
});
