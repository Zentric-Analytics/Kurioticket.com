import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, fsCache: false });
const { OverviewCategoryBars } = jiti("./OverviewCategoryBars") as typeof import("./OverviewCategoryBars");

const segments = [
  { label: "Website", value: 13, color: "#2563EB" },
  { label: "iOS", value: 3, color: "#8B5CF6" },
  { label: "Android", value: 3, color: "#16A34A" },
  { label: "Bots", value: 0, color: "#EA580C" },
];

function render(total: number, categories = segments) {
  return renderToStaticMarkup(createElement(OverviewCategoryBars, { total, segments: categories, label: "Searches by platform" }));
}

test("category bars use exact donut counts and colors, with a scaled zero-based integer axis", () => {
  const html = render(19);
  assert.match(html, /role="img" aria-label="Searches by platform: Website 13, iOS 3, Android 3, Bots 0; total 19"/);
  assert.match(html, /data-testid="overview-category-bars"/);
  assert.equal((html.match(/data-bar-category=/g) ?? []).length, 4);
  assert.equal((html.match(/data-bar-fill="true"/g) ?? []).length, 3);
  assert.equal((html.match(/data-bar-zero="true"/g) ?? []).length, 1);
  for (const tick of [0, 5, 10, 15]) assert.ok(html.includes('data-axis-tick="' + tick + '"'));
  for (const item of segments) {
    assert.ok(html.includes('data-bar-category="' + item.label + '" data-bar-value="' + item.value + '"'));
    assert.ok(html.includes("background-color:" + item.color));
  }
  assert.match(html, /height:86\.66666666666667%;background-color:#2563EB/);
  assert.equal((html.match(/height:20%;background-color:/g) ?? []).length, 2);
  assert.doesNotMatch(html, /NaN|Infinity|Graph unavailable|<a\b|<button\b/);
});

test("all-zero categories remain zero, and a large count expands the axis", () => {
  const zero = render(0, segments.map(item => ({ ...item, value: 0 })));
  assert.equal((zero.match(/data-bar-zero="true"/g) ?? []).length, 4);
  assert.doesNotMatch(zero, /data-bar-fill|NaN|Infinity/);
  const large = render(12345, [{ label: "Website", value: 12345, color: "#2563EB" }]);
  assert.match(large, /data-axis-tick="15000"/);
  assert.match(large, />12,345</);
  assert.doesNotMatch(large, /NaN|Infinity|Graph unavailable/);
});

test("inconsistent or invalid partitions cannot produce misleading bars", () => {
  for (const html of [render(20), render(-1), render(0, []), render(0, [{ label: "Bots", value: -1, color: "#EA580C" }])]) {
    assert.match(html, /role="status"/);
    assert.match(html, /Graph unavailable: inconsistent breakdown/);
    assert.doesNotMatch(html, /data-bar-category|data-testid="overview-category-bars"/);
  }
});
