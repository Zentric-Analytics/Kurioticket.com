import assert from "node:assert/strict";
import test from "node:test";
import { handoffDetailHref, handoffReturnHref, legacyUnlinkedHandoffsHref, referralHandoffReturnHref, referralReportingAsOf, unlinkedHandoffsHref } from "./adminReferralHandoffNavigation";

const from = "2026-10-22T00:00:00.000Z";
const to = "2026-11-03T12:00:00.000Z";
const now = new Date("2026-11-04T00:00:00Z");
const timeZone = "America/Los_Angeles";

function listQuery(href: string | null) {
  assert.ok(href);
  const url = new URL(href, "https://example.test");
  assert.equal(url.pathname, "/admin/redirects");
  assert.equal(url.hash, "");
  return Object.fromEntries(url.searchParams);
}

test("the Referral Attribution drilldown opens unlinked records for the identical report window", () => {
  const query = listQuery(unlinkedHandoffsHref({
    environment: "staging",
    recordProvider: "KAYAK sandbox",
    recordProduct: "CAR",
    identity: "guest",
    visitorId: "visitor_123",
    sourcePage: "/car-rental",
    recordCursor: "old_cursor",
    correlation: "exact",
  }, { start: from, end: to }));
  assert.deepEqual(query, {
    environment: "staging", product: "CAR", identity: "guest", visitorId: "visitor_123", provider: "KAYAK sandbox",
    correlation: "unavailable", from, to, range: "custom", sourcePage: "/car-rental",
  });
});

test("the bare old shortcut opens today's unlinked handoffs", () => {
  assert.equal(legacyUnlinkedHandoffsHref({ view: "unlinked" }, now, timeZone), "/admin/redirects?correlation=unavailable");
});

test("legacy bookmarks retain absolute bounds and supported filters and restart pagination", () => {
  const query = listQuery(legacyUnlinkedHandoffsHref({
    view: "unlinked", from, to, range: "custom", provider: "Duffel", product: "FLIGHT", identity: "registered", userId: "user_123",
    recordProvider: "old provider", recordProduct: "HOTEL", period: "today", asOf: to,
    cursor: "new_style_cursor", pageTrail: "first", limit: "25", recordCursor: "old_cursor", recordTrail: ".", recordPage: "2",
    correlation: "exact", returnTo: "https://elsewhere.example",
  }, now, timeZone));
  assert.deepEqual(query, {
    from, to, range: "custom", provider: "Duffel", product: "FLIGHT", identity: "registered", userId: "user_123", correlation: "unavailable",
  });
});

test("legacy bookmarks keep viewer-local day starts and rolling windows pinned to asOf", () => {
  const today = listQuery(legacyUnlinkedHandoffsHref({ view: "unlinked", period: "today", asOf: to }, now, timeZone));
  assert.deepEqual(today, { range: "custom", from: "2026-11-03T08:00:00.000Z", to, correlation: "unavailable" });
  const rolling = listQuery(legacyUnlinkedHandoffsHref({ view: "unlinked", days: "90", asOf: to }, now, timeZone));
  assert.deepEqual(rolling, { range: "custom", from: "2026-08-05T12:00:00.000Z", to, correlation: "unavailable" });
  assert.equal(legacyUnlinkedHandoffsHref({ view: "unlinked", days: "91" }, now, timeZone), null);
});

test("detail and back URLs retain allowed filters and canonical pagination, with record environment enforced", () => {
  const raw = {
    from, to, provider: "Duffel", product: "FLIGHT", correlation: "unavailable", sourcePage: "/flight_details",
    cursor: "abc123", pageTrail: Array.from({ length: 7 }, (_, i) => "A".repeat(390) + String(i)).join("."),
    environment: "production",
  };
  assert.ok(raw.pageTrail.length > 2048 && raw.pageTrail.length < 8192);
  const detail = new URL(handoffDetailHref("redirect_123", "staging", { ...raw, danger: "https://evil.test" }), "https://example.test");
  assert.equal(detail.pathname, "/admin/redirects/redirect_123");
  assert.equal(detail.searchParams.get("environment"), "staging");
  assert.equal(detail.searchParams.has("danger"), false);
  assert.deepEqual(listQuery(handoffReturnHref(Object.fromEntries(detail.searchParams))), { ...raw, environment: "staging" });
});

test("legacy detail origins all return to the filtered list with the original reporting context", () => {
  for (const origin of ["unlinked-handoffs", "providers-attribution", "referral-attribution"]) {
    const query = listQuery(referralHandoffReturnHref({
      origin, asOf: to, days: "7", environment: "staging", recordProvider: "KAYAK sandbox", recordProduct: "HOTEL",
      recordCursor: "third_page_cursor", recordTrail: ".,second_page_cursor", recordPage: "3",
    }, now, timeZone));
    assert.deepEqual(query, {
      environment: "staging", correlation: "unavailable", range: "custom", from: "2026-10-27T12:00:00.000Z", to,
      provider: "KAYAK sandbox", product: "HOTEL",
    });
  }
});

test("legacy detail return validates reporting context and accepts only known return origins", () => {
  const scope = { asOf: to, period: "today" };
  assert.equal(referralHandoffReturnHref({ ...scope, origin: "//another.example" }, now, timeZone), null);
  const raw = { ...scope, origin: "providers-attribution" };
  assert.equal(referralHandoffReturnHref({ ...raw, days: "7" }, now, timeZone), null);
  assert.equal(referralHandoffReturnHref({ ...raw, period: undefined, days: ["7"] }, now, timeZone), null);
  assert.equal(referralHandoffReturnHref({ ...raw, period: undefined, days: "today" }, now, timeZone), null);
  assert.equal(referralHandoffReturnHref({ ...raw, asOf: "2026-11-05T00:00:00.000Z" }, now, timeZone), null);
  assert.equal(referralReportingAsOf({ asOf: ["2026-11-01T00:00:00.000Z", to] }, now), undefined);
  assert.equal(referralReportingAsOf({ asOf: "2026-02-30T12:00:00.000Z" }, now), undefined);
  assert.deepEqual(listQuery(referralHandoffReturnHref({
    ...raw, returnTo: "https://another.example", recordProvider: "Bad\nname",
    recordCursor: "//malformed", recordTrail: "first,second", recordProduct: "OTHER", recordPage: "42",
  }, now, timeZone)), { range: "custom", from: "2026-11-03T08:00:00.000Z", to, correlation: "unavailable" });
});
