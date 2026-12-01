import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, fsCache: false });
const { OverviewDonut } = jiti("./OverviewDonut") as typeof import("./OverviewDonut");
const segments = [
  { label: "Website", value: 4, color: "#2563EB" },
  { label: "iOS", value: 1, color: "#8B5CF6" },
  { label: "Android", value: 0, color: "#16A34A" },
  { label: "Bots", value: 0, color: "#EA580C" },
];

test("compact donut keeps the 88px diameter and displays all real counts without zero-sized segments", () => {
  const html = renderToStaticMarkup(createElement(OverviewDonut, { total: 5, totalLabel: "All Platforms", segments }));
  assert.match(html, /width="88" height="88" viewBox="0 0 88 88"/);
  assert.match(html, /size-\[88px\]/);
  assert.equal((html.match(/cx="44" cy="44" r="35"/g) ?? []).length, 3);
  assert.equal((html.match(/stroke-width="12"/g) ?? []).length, 3);
  assert.match(html, /rotate\(-90 44 44\)/);
  assert.match(html, /text-xs leading-4 text-slate-600/);
  assert.match(html, /text-xs font-semibold leading-4 tabular-nums/);
  assert.match(html, /font-size:20px/);
  assert.equal((html.match(/data-donut-segment=/g) ?? []).length, 2);
  assert.match(html, /data-donut-segment="Website"[^>]*stroke-dasharray="80 20"/);
  assert.match(html, /data-donut-segment="iOS"[^>]*stroke-dasharray="20 80"[^>]*stroke-dashoffset="-80"/);
  assert.doesNotMatch(html, /data-donut-segment="Android"|data-donut-segment="Bots"/);
  for (const label of ["All Platforms", "Website", "iOS", "Android", "Bots"]) assert.ok(html.includes(label));
  assert.equal((html.match(/>0</g) ?? []).length, 2);
  assert.doesNotMatch(html, /Breakdown unavailable/);
});

test("zero recorded handoffs show a neutral ring and retain both identity metrics", () => {
  const html = renderToStaticMarkup(createElement(OverviewDonut, {
    total: 0,
    totalLabel: "Recorded",
    segments: [
      { label: "Flights", value: 0, color: "#2563EB" },
      { label: "Hotels", value: 0, color: "#8B5CF6" },
      { label: "Cars", value: 0, color: "#0891B2" },
    ],
    supplementary: [
      { label: "In consented journeys", value: 0 },
      { label: "Without visitor identity", value: 0 },
    ],
  }));
  assert.doesNotMatch(html, /data-donut-segment=|Breakdown unavailable/);
  assert.equal((html.match(/>0</g) ?? []).length, 6);
  assert.match(html, /In consented journeys/);
  assert.match(html, /Without visitor identity/);
});

test("an inconsistent aggregate cannot be normalized into a misleading full donut", () => {
  const html = renderToStaticMarkup(createElement(OverviewDonut, { total: 8, totalLabel: "All Platforms", segments }));
  assert.match(html, />8</);
  assert.match(html, /Breakdown unavailable/);
  assert.doesNotMatch(html, /data-donut-segment=/);
});

test("a single positive outcome draws a full ring and preserves the other zero outcomes", () => {
  const html = renderToStaticMarkup(createElement(OverviewDonut, {
    total: 5, totalLabel: "Total",
    segments: [
      { label: "Successful", value: 5, color: "#16A34A" },
      { label: "Failed", value: 0, color: "#DC2626" },
      { label: "Partial", value: 0, color: "#EAB308" },
    ],
  }));
  assert.equal((html.match(/data-donut-segment=/g) ?? []).length, 1);
  assert.match(html, /data-donut-segment="Successful"[^>]*stroke-dasharray="100 0"/);
  assert.match(html, /Failed/);
  assert.match(html, /Partial/);
});

test("large exact totals still fit the smaller donut center without truncating counts", () => {
  const total = 123456789;
  const html = renderToStaticMarkup(createElement(OverviewDonut, {
    total, totalLabel: "Recorded",
    segments: [{ label: "Flights", value: total, color: "#2563EB" }],
  }));
  assert.equal((html.match(/>123,456,789</g) ?? []).length, 2);
  assert.match(html, /font-size:8px/);
  assert.match(html, /max-w-\[56px\]/);
  assert.doesNotMatch(html, /truncate|overflow-hidden/);
  assert.doesNotMatch(html, /Breakdown unavailable/);
});

test("linked donuts use a pointer cursor without a hover box and retain circular keyboard focus", () => {
  for (const total of [0, 5]) {
    const html = renderToStaticMarkup(createElement(OverviewDonut, {
      total, totalLabel: "Events",
      segments: [{ label: "Search events", value: total, color: "#2563EB" }],
      chartLink: { href: "/admin/journeys", label: "View visitor activity" },
    }));
    const link = html.match(/<a\b[^>]*>/)?.[0] ?? "";
    assert.match(link, /href="\/admin\/journeys"/);
    assert.ok(link.includes('aria-label="View visitor activity: ' + total + ' events"'));
    assert.match(link, /cursor-pointer rounded-full outline-none/);
    assert.match(link, /focus-visible:outline-solid/);
    assert.match(link, /focus-visible:outline-2/);
    assert.match(link, /focus-visible:outline-offset-2/);
    assert.match(link, /focus-visible:outline-\[#004BB8\]/);
    assert.doesNotMatch(link, /hover:|focus-ring|rounded-lg|tabindex="-1"/);
    assert.match(html, /data-testid="overview-donut-ring"/);
  }
});

test("below legend is opt-in, left aligned, inline and responsive without changing the 88px ring", () => {
  const props = { total: 5, totalLabel: "Total", segments };
  const side = renderToStaticMarkup(createElement(OverviewDonut, props));
  assert.match(side, /class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"/);
  assert.match(side, /class="space-y-0\.5"/);
  assert.match(side, /class="min-w-0 flex-\[1_1_8rem\]"/);
  assert.doesNotMatch(side, /max-w-\[180px\]|w-fit/);
  assert.doesNotMatch(side, /aria-hidden="true" class="mr-1"/);
  const below = renderToStaticMarkup(createElement(OverviewDonut, { ...props, legendPosition: "below" }));
  assert.match(below, /class="flex min-w-0 flex-col items-start gap-1"/);
  assert.match(below, /class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0\.5"/);
  assert.equal((below.match(/aria-hidden="true" class="mr-1">=<\/span>/g) ?? []).length, segments.length);
  assert.ok(below.indexOf('data-testid="overview-donut-ring"') < below.indexOf('class="flex min-w-0 flex-wrap items-baseline'));
  assert.match(below, /width="88" height="88"/);
  assert.match(below, /data-donut-segment="Website"[^>]*stroke-dasharray="80 20"/);
  assert.equal((below.match(/>0</g) ?? []).length, 2);
  assert.doesNotMatch(below, /Breakdown unavailable|overflow-hidden|whitespace-nowrap/);
});

test("Support alone can opt into a medium-width side legend with aligned counts and room after labels", () => {
  const props = {
    total: 3, totalLabel: "Active tickets",
    segments: [{ label: "Open", value: 1, color: "#2563EB" }, { label: "Waiting on team", value: 1, color: "#EAB308" }, { label: "Waiting on user", value: 1, color: "#8B5CF6" }],
  };
  const html = renderToStaticMarkup(createElement(OverviewDonut, { ...props, sideLegendWidth: "medium" }));
  assert.match(html, /class="min-w-0 flex-\[1_1_8rem\] max-w-\[180px\]"/);
  assert.match(html, /class="space-y-0\.5"/);
  assert.equal((html.match(/justify-between gap-2/g) ?? []).length, 3);
  assert.doesNotMatch(html, /aria-hidden="true" class="mr-1"|w-fit/);
  assert.equal((html.match(/>1<\/dd>/g) ?? []).length, 3);
  assert.match(html, /width="88" height="88"/);
  const restored = renderToStaticMarkup(createElement(OverviewDonut, props));
  assert.equal(html.replace(" max-w-[180px]", ""), restored);
  const below = renderToStaticMarkup(createElement(OverviewDonut, { ...props, legendPosition: "below", sideLegendWidth: "medium" }));
  assert.doesNotMatch(below, /max-w-\[180px\]/);
  assert.equal(below, renderToStaticMarkup(createElement(OverviewDonut, { ...props, legendPosition: "below" })));
});
