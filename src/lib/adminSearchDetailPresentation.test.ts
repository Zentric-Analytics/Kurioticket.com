import assert from "node:assert/strict";
import test from "node:test";
import { searchActivityIdentityLabels, searchActivityPlatformLabel, searchDetailDuration, searchDetailHeadline, searchDetailOutcomeLabel, searchDetailDiagnosisSummary, searchDetailNextChecks, searchDetailCrawlerName, searchDetailCrawlerEvidenceLabel } from "./adminSearchDetailPresentation";

test("search detail titles reflect product and available locations", () => {
  assert.equal(searchDetailHeadline({ product: "FLIGHT", origin: "LOS", destination: "LHR" }), "Flight · LOS → LHR");
  assert.equal(searchDetailHeadline({ product: "PACKAGE", origin: "LOS", destination: "LHR" }), "Package · LOS → LHR");
  assert.equal(searchDetailHeadline({ product: "CAR", origin: "Ibadan", destination: "Lagos" }), "Car · Ibadan → Lagos");
  assert.equal(searchDetailHeadline({ product: "HOTEL", origin: null, destination: "London" }), "Hotels in London");
  assert.equal(searchDetailHeadline({ product: "CAR", origin: "Ibadan", destination: null }), "Cars in Ibadan");
  assert.equal(searchDetailHeadline({ product: "PACKAGE", origin: null, destination: null }), "Package search");
});

test("search outcomes and duration are displayed without changing underlying records", () => {
  assert.equal(searchDetailOutcomeLabel("ZERO_RESULTS"), "No results");
  assert.equal(searchDetailOutcomeLabel("SUCCESS"), "Complete");
  assert.equal(searchDetailDuration(2450), "2.5s");
  assert.equal(searchDetailDuration(null), "—");
});

test("Search Activity labels identity independently of the recorded platform", () => {
  assert.deepEqual(searchActivityIdentityLabels, { registered: "Registered", guest: "Guest", bot: "Bot" });
  assert.equal(searchActivityPlatformLabel("WEB"), "Website");
  assert.equal(searchActivityPlatformLabel("WEB", "desktop"), "Desktop web");
  assert.equal(searchActivityPlatformLabel("WEB", "mobile"), "Mobile web");
  assert.equal(searchActivityPlatformLabel("IOS"), "iOS");
  assert.equal(searchActivityPlatformLabel("ANDROID"), "Android");
  assert.equal(searchActivityPlatformLabel("BOT"), "Bot");
  assert.equal(searchActivityPlatformLabel("UNKNOWN"), "Source not recorded");
  assert.equal(searchActivityPlatformLabel(undefined), "Source not recorded");
});

test("diagnosis does not repeat an exact provider reason", () => {
  const providers = [{ provider: "KAYAK sandbox", status: "FAILED" as const, reason: "Authentication / configuration", reasonCode: "AUTH_OR_CONFIG" }];
  assert.equal(searchDetailDiagnosisSummary({ reason: "Authentication / configuration", providers: providers.map(p => ({ ...p, retryable: false, latencyMs: null, observedAt: "2026-10-27T00:00:00Z" })) }), null);
  assert.equal(searchDetailDiagnosisSummary({ reason: "No available provider completed the search successfully.", providers: providers.map(p => ({ ...p, retryable: false, latencyMs: null, observedAt: "2026-10-27T00:00:00Z" })) }), "No available provider completed the search successfully.");
  assert.deepEqual(searchDetailNextChecks([providers[0], providers[0]]), [{ provider: "KAYAK sandbox", guidance: "Check the provider integration's authentication and configuration." }]);
});

test("crawler labels distinguish verified DNS, declared agents and unavailable evidence", () => {
  assert.equal(searchDetailCrawlerName("GOOGLEBOT"), "Googlebot");
  assert.equal(searchDetailCrawlerName("BINGBOT"), "Bingbot");
  assert.equal(searchDetailCrawlerName("PERPLEXITYBOT"), "PerplexityBot");
  assert.equal(searchDetailCrawlerName("PERPLEXITY_USER"), "Perplexity-User");
  assert.equal(searchDetailCrawlerName("META_WEBINDEXER"), "Meta Web Indexer");
  assert.equal(searchDetailCrawlerName("GPTBOT"), "GPTBot");
  assert.equal(searchDetailCrawlerName("SOMENEWBOT"), "SOMENEWBOT");
  assert.equal(searchDetailCrawlerName(null), "Unknown bot");
  assert.equal(searchDetailCrawlerEvidenceLabel("VERIFIED_DNS"), "DNS verified");
  assert.equal(searchDetailCrawlerEvidenceLabel("VERIFIED_IP_RANGE"), "Official IP list verified");
  assert.equal(searchDetailCrawlerEvidenceLabel("DECLARED_USER_AGENT"), "User-Agent identified");
  assert.equal(searchDetailCrawlerEvidenceLabel(null), "Not recorded");
});
