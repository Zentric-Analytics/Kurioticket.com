import { crawlerCatalog } from "./botRegistry";
import assert from "node:assert/strict";
import test from "node:test";
import { BOT_DIRECTORY, botDirectoryHref, botDirectorySubtitle, botDirectoryTime, botFilters, botName, botTime, botType, botVerification, botAccessLabel, describeLiveBotEvent } from "./adminBotReport";
import { isAdminWorkspaceSectionActive } from "./adminNavigation";

const now = new Date("2026-11-26T15:30:00.000Z");

test("bot reports default to the current UTC day and can select all recorded time", () => {
  assert.deepEqual(botFilters({}, "today", now).window, {
    from: new Date("2026-11-26T00:00:00.000Z"), to: now,
  });
  assert.equal(botFilters({ range: "all" }, "today", now).window, undefined);
});

test("custom reporting includes both UTC calendar dates and enforces the 90-day maximum", () => {
  assert.deepEqual(botFilters({ range: "custom", from: "2026-08-28", to: "2026-11-25" }, "today", now).window, {
    from: new Date("2026-08-28T00:00:00.000Z"), to: new Date("2026-11-26T00:00:00.000Z"),
  });
  for (const [from, to] of [["2026-08-27", "2026-11-25"], ["2026-11-25", "2026-11-24"], ["2026-11-25", "2026-11-27"], ["2026-11-25", ""]]) {
    assert.equal(botFilters({ range: "custom", from, to }, "today", now).window, null);
  }
});

test("directory links keep the validated directory filters and exclude investigation filters", () => {
  const filters = botFilters({ q: "bot & crawler", group: "SEARCH_ENGINE", range: "7d", page: "2", decision: "DENIED" }, "today", now);
  assert.equal(botDirectoryHref(filters), BOT_DIRECTORY + "?range=7d&q=bot+%26+crawler&group=SEARCH_ENGINE&page=2");
  assert.equal(botFilters({ page: "Infinity", group: "fabricated", kind: "invalid" }).page, 1);
});

test("bot details highlight the Bot Management workspace entry", () => {
  assert.equal(isAdminWorkspaceSectionActive(BOT_DIRECTORY + "/example", BOT_DIRECTORY), true);
  assert.equal(isAdminWorkspaceSectionActive(BOT_DIRECTORY + "/example", "/admin/users"), false);
});

test("bot directory shows the owner or short reference without replacing the full identity", () => {
  const id = "415cbf42-0d0f-4efb-a4b7-6047bd20d38f";
  assert.equal(botDirectorySubtitle({ id, group: "UNKNOWN", owner: null }), "Ref: 415cbf42");
  assert.equal(botDirectorySubtitle({ id, group: "UNKNOWN", owner: "Unverified claim" }), "Ref: 415cbf42");
  assert.equal(botDirectorySubtitle({ id, group: "OTHER_RECOGNIZED", owner: "Meta" }), "Meta");
  assert.equal(botDirectorySubtitle({ id, group: "SEARCH_ENGINE", owner: null }), "Ref: 415cbf42");
});

test("directory displays UTC minutes without changing details timestamp precision", () => {
  const instant = new Date("2026-11-27T07:02:08Z");
  assert.equal(botDirectoryTime(instant), "27 Nov 2026, 07:02");
  assert.equal(botTime(instant), "27 Nov 2026, 07:02:08");
  assert.equal(botDirectoryTime(null), "Not recorded");
  assert.equal(botDirectoryTime(undefined), "Not recorded");
});

test("unknown bot names use recorded declaration tokens without approving or reclassifying the bot", () => {
  for (const [token, label] of [["BINGBOT", "Bingbot"], ["GOOGLEBOT", "Googlebot"], ["MJ12BOT", "MJ12BOT"], ["OAI-SEARCHBOT", "OAI-SEARCHBOT"], ["AASA-BOT", "AASA-BOT"], ["GOOGLE_INSPECTION_TOOL", "Google-InspectionTool"]]) {
    assert.equal(botName({ group: "UNKNOWN", name: null, identityKey: "UNKNOWN:" + token }), label);
    assert.equal(botName({ group: "UNKNOWN", name: token }), label);
  }
  assert.equal(botAccessLabel("BLOCKED"), "Blocked");
  assert.equal(botName({ group: "SEARCH_ENGINE", name: "GOOGLEBOT", identityKey: "SEARCH_ENGINE:GOOGLEBOT" }), "Googlebot");
});

test("unknown registry entries without a safe recorded declaration keep the fallback", () => {
  for (const identityKey of [undefined, "UNKNOWN:UNATTRIBUTED", "UNKNOWN:", "UNKNOWN:arbitrary user agent", "UNKNOWN:<script>bot", "SEARCH_ENGINE:GOOGLEBOT"]) {
    assert.equal(botName({ group: "UNKNOWN", name: null, identityKey }), "Unknown bot");
  }
});

test("each catalogued declaration displays its type independently of verification", () => {
  const labels = { search: "Search engine", ai: "AI crawler & retrieval", social: "Social media & Meta",
    google: "Google additional services", seo: "SEO tools", archive: "Archiving" };
  for (const [token, entry] of Object.entries(crawlerCatalog)) {
    const bot = { group: "UNKNOWN", name: token, category: null };
    assert.equal(botType(bot), labels[entry.category], token);
    assert.equal(botType({ ...bot, name: null, identityKey: "UNKNOWN:" + token }), labels[entry.category], token);
  }
  assert.equal(botVerification("DECLARED"), "Unverified (self-declared)");
  assert.equal(botVerification("VERIFIED"), "Verified");
  assert.equal(botVerification("SUSPICIOUS"), "Suspicious");
});

test("documented additional declarations have reporting types, ambiguous identities stay unknown", () => {
  for (const [name, expected] of [["MJ12BOT", "SEO tools"], ["OAI-SEARCHBOT", "AI crawler & retrieval"],
    ["AASA-BOT", "App site association"], ["NEWBOT", "Unknown"], ["UNATTRIBUTED", "Unknown"]]) {
    assert.equal(botType({ group: "UNKNOWN", name, category: null }), expected);
  }
});

const liveEvent = {
  kind: "PAGE", endpoint: "/faq", product: null, decision: "ALLOWED",
  responseStatus: null, dispatched: false, executionOutcome: null,
  id: "historical-event",
};

test("live bot activity preserves existing page and search labels, outcomes and event identity", () => {
  const requested = describeLiveBotEvent(liveEvent);
  assert.equal(requested.activity, "FAQ page requested");
  assert.equal(requested.destination, "FAQ page");
  assert.equal(requested.status, "Allowed");
  assert.equal(requested.id, liveEvent.id);
  assert.equal(describeLiveBotEvent({ ...liveEvent, responseStatus: 200 }).activity, "FAQ page visited");
  const search = describeLiveBotEvent({
    ...liveEvent, endpoint: "/api/flights/search", kind: "SEARCH_ATTEMPT", product: "FLIGHT",
    dispatched: true, executionOutcome: "SUCCESS",
  });
  assert.equal(search.activity, "Flight search");
  assert.equal(search.destination, "Flight");
  assert.equal(search.status, "Successful");
});

test("live bot activity resolves previously unmapped recorded pages, APIs and resources", () => {
  for (const [kind, endpoint, destination] of [
    ["PAGE", "/about", "About"],
    ["PAGE", "/contact", "Contact"],
    ["PAGE", "/privacy", "Privacy policy"],
    ["PAGE", "/guides/:slug", "Guide page"],
    ["PAGE", "/flights/results", "Flight results"],
    ["RESOURCE", "/robots.txt", "Robots.txt"],
    ["RESOURCE", "/images/:resource", "Image resource"],
    ["RESOURCE", "/_next/static/:resource", "Static resource"],
    ["API", "/api/content/faqs", "FAQ content"],
    ["API", "/api/:restricted", "Restricted API"],
    ["PAGE", "/:restricted", "Restricted page"],
  ]) {
    const row = describeLiveBotEvent({ ...liveEvent, kind, endpoint });
    assert.equal(row.destination, destination, endpoint);
    assert.equal(row.status, "Allowed");
    assert.equal(row.endpoint, endpoint);
  }
});

test("live bot activity distinguishes missing and unidentified endpoints without exposing raw URLs", () => {
  for (const endpoint of [null, undefined, ""]) {
    assert.equal(describeLiveBotEvent({ ...liveEvent, endpoint }).destination, "Not recorded");
  }
  for (const endpoint of ["/not-catalogued?token=secret", "/guides/private-slug", "constructor"]) {
    assert.equal(describeLiveBotEvent({ ...liveEvent, endpoint }).destination, "Not identified");
  }
  const denied = describeLiveBotEvent({ ...liveEvent, endpoint: "/:restricted", decision: "DENIED" });
  assert.equal(denied.destination, "Restricted page");
  assert.equal(denied.status, "Denied");
});
