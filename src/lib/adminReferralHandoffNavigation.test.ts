import assert from "node:assert/strict";
import test from "node:test";
import { handoffDetailHref, handoffReturnHref, referralHandoffDetailHref, referralHandoffHref, referralHandoffRecordsState, referralHandoffReturnHref, referralReportingAsOf, referralUnlinkedRecordsParams } from "./adminReferralHandoffNavigation";

const from = "2026-10-22T00:00:00.000Z";
const to = "2026-11-03T12:00:00.000Z";

test("report drilldowns preserve the server-defined reporting window, environment and provider", () => {
  const url = new URL(referralHandoffHref({
    start: from, end: to, environment: "staging", provider: "KAYAK sandbox", product: "hotel",
  }), "https://example.test");
  assert.equal(url.pathname, "/admin/redirects");
  assert.equal(url.searchParams.get("from"), from);
  assert.equal(url.searchParams.get("to"), to);
  assert.equal(url.searchParams.get("environment"), "staging");
  assert.equal(url.searchParams.get("provider"), "KAYAK sandbox");
  assert.equal(url.searchParams.get("product"), "HOTEL");
});

test("source page and unlinked breakdowns open matching scoped handoff records", () => {
  const source = new URL(referralHandoffHref({
    start: from, end: to, environment: "production", sourcePage: "/hotel_details",
  }), "https://example.test");
  assert.equal(source.searchParams.get("sourcePage"), "/hotel_details");
  const unlinked = new URL(referralHandoffHref({
    start: from, end: to, environment: "production", correlation: "unavailable",
  }), "https://example.test");
  assert.equal(unlinked.searchParams.get("correlation"), "unavailable");
  assert.equal(unlinked.searchParams.get("from"), from);
});

test("Cars are accepted by referral navigation and unlinked handoff filters", () => {
  const link = new URL(referralHandoffHref({ start: from, end: to, environment: "staging", product: "car" }), "https://example.test");
  assert.equal(link.searchParams.get("product"), "CAR");
  const unlinked = referralUnlinkedRecordsParams({ start: from, end: to, environment: "staging", product: "CAR" });
  assert.equal(unlinked.get("product"), "CAR");
  assert.equal(unlinked.get("correlation"), "unavailable");
});

test("detail and back URLs retain only allowed filters, with record environment enforced", () => {
  const raw = { from, to, provider: "Duffel", product: "FLIGHT", correlation: "exact", sourcePage: "/flight_details", cursor: "abc123", environment: "production", danger: "https://evil.test" };
  const detail = new URL(handoffDetailHref("redirect_123", "staging", raw), "https://example.test");
  assert.equal(detail.searchParams.get("environment"), "staging");
  assert.equal(detail.searchParams.has("danger"), false);
  const back = new URL(handoffReturnHref(Object.fromEntries(detail.searchParams)), "https://example.test");
  assert.equal(back.pathname, "/admin/redirects");
  for (const key of ["from", "to", "provider", "product", "correlation", "sourcePage", "cursor"]) {
    assert.equal(back.searchParams.get(key), raw[key as keyof typeof raw]);
  }
  assert.equal(back.searchParams.get("environment"), "staging");
});

test("legitimate pagination history survives detail and back navigation past 2048 characters", () => {
  const trail = Array.from({ length: 7 }, (_, i) => "A".repeat(390) + String(i)).join(".");
  assert.ok(trail.length > 2048 && trail.length < 8192);
  const detail = new URL(handoffDetailHref("redirect_123", "staging", { pageTrail: trail, cursor: "cursorCurrent" }), "https://example.test");
  assert.equal(detail.searchParams.get("pageTrail"), trail);
  const back = new URL(handoffReturnHref(Object.fromEntries(detail.searchParams)), "https://example.test");
  assert.equal(back.searchParams.get("pageTrail"), trail);
});

test("Providers inline unlinked records keep the exact attribution window and no cross-workspace href", () => {
  const params = referralUnlinkedRecordsParams({
    start: from, end: to, environment: "staging",
  });
  assert.equal(params.get("from"), from);
  assert.equal(params.get("to"), to);
  assert.equal(params.get("environment"), "staging");
  assert.equal(params.get("correlation"), "unavailable");
  assert.equal(params.get("limit"), "25");
  assert.equal(params.has("cursor"), false);
  assert.equal(params.has("view"), false);
});

test("Providers inline filters and pagination retain the unlinked correlation restriction", () => {
  const params = referralUnlinkedRecordsParams({
    start: from, end: to, environment: "production",
    provider: "KAYAK sandbox", product: "HOTEL",
    cursor: "test_cursor", limit: 25,
  });
  assert.equal(params.get("provider"), "KAYAK sandbox");
  assert.equal(params.get("product"), "HOTEL");
  assert.equal(params.get("cursor"), "test_cursor");
  assert.equal(params.get("correlation"), "unavailable");
  assert.equal(params.get("from"), from);
  assert.equal(params.get("to"), to);
});

test("dedicated detail returns to Unlinked Handoffs with its original reporting and paging context", () => {
  const state = {
    provider: "KAYAK sandbox", product: "HOTEL" as const, cursor: "third_page_cursor",
    previousCursors: [null, "second_page_cursor"], page: 3,
  };
  for (const embedded of [true, false]) {
    const detail = new URL(referralHandoffDetailHref({
      id: "handoff_123", environment: "staging", asOf: to,
      period: embedded ? "today" : "rolling", days: 7, state,
    }), "https://example.test");
    assert.equal(detail.pathname, "/admin/redirects/handoff_123");
    assert.equal(detail.searchParams.get("environment"), "staging");
    const href = referralHandoffReturnHref(Object.fromEntries(detail.searchParams), new Date("2026-11-04T20:00:00.000Z"));
    assert.ok(href);
    const returned = new URL(href, "https://example.test");
    const raw = Object.fromEntries(returned.searchParams);
    assert.equal(returned.pathname, "/admin/redirects");
    assert.equal(returned.hash, "");
    assert.equal(raw.view, "unlinked");
    assert.equal(detail.searchParams.get("origin"), "unlinked-handoffs");
    assert.equal(raw.period, embedded ? "today" : undefined);
    assert.equal(raw.days, embedded ? undefined : "7");
    assert.equal(raw.asOf, to);
    assert.equal(raw.environment, undefined);
    assert.deepEqual(referralHandoffRecordsState(raw), state);
  }
});

test("return navigation validates route, period, timestamp and list context", () => {
  const now = new Date("2026-11-04T00:00:00.000Z");
  const scope = { asOf: to, period: "today" };
  assert.equal(referralHandoffReturnHref({ ...scope, origin: "//another.example" }, now), null);
  const embedded = { ...scope, origin: "providers-attribution" };
  assert.equal(referralHandoffReturnHref({ ...embedded, days: "7" }, now), null);
  assert.equal(referralHandoffReturnHref({ ...embedded, asOf: "2026-11-05T00:00:00.000Z" }, now), null);
  assert.equal(referralReportingAsOf({ asOf: ["2026-11-01T00:00:00.000Z", to] }, now), undefined);
  assert.equal(referralReportingAsOf({ asOf: "2026-02-30T12:00:00.000Z" }, now), undefined);
  assert.equal(referralHandoffReturnHref({
    ...embedded, returnTo: "https://another.example", recordProvider: "Bad\nname",
    recordCursor: "//malformed", recordTrail: "first,second", recordProduct: "OTHER", recordPage: "42",
  }, now), "/admin/redirects?asOf=2026-11-03T12%3A00%3A00.000Z&period=today&view=unlinked");
});


test("legacy attribution detail links return to the relocated view", () => {
  for (const origin of ["providers-attribution", "referral-attribution"]) {
    const href = referralHandoffReturnHref({ origin, asOf: to, period: "today", recordProvider: "KAYAK sandbox", recordProduct: "HOTEL" }, new Date("2026-11-04T00:00:00Z"));
    const url = new URL(href!, "https://example.test");
    assert.equal(url.pathname, "/admin/redirects");
    assert.equal(url.searchParams.get("view"), "unlinked");
    assert.equal(url.searchParams.get("recordProvider"), "KAYAK sandbox");
    assert.equal(url.searchParams.get("recordProduct"), "HOTEL");
    assert.equal(url.searchParams.get("asOf"), to);
  }
});
