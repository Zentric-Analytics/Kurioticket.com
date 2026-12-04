import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createDefaultDealsSearch } from "@/lib/deals/dealsSearchParams";
import {
  buildDealsJourneyUrl,
  getFirstDealsJourneyStage,
} from "@/lib/deals/dealsJourneyRoutes";

const form = readFileSync(
  new URL("./DealsSearchForm.tsx", import.meta.url),
  "utf8",
);
const en = readFileSync(
  new URL("../../lib/i18n/en.ts", import.meta.url),
  "utf8",
);

test("guided preview is query gated to the landing variant only", () => {
  assert.match(form, /const isLandingVariant = variant === "landing"/);
  assert.match(
    form,
    /isLandingVariant && params\.get\("guidedPreview"\) === "1"/,
  );
  assert.match(form, /const guidedPreviewPanel = guidedPreviewEnabled \?/);
  assert.doesNotMatch(
    form,
    /variant === "results"[\s\S]{0,200}guidedPreviewEnabled/,
  );
  assert.doesNotMatch(
    form,
    /guidedPreviewEnabled[\s\S]{0,200}variant === "results"/,
  );
});

test("guided preview copy is translated and truthful about status", () => {
  assert.match(
    en,
    /"deals\.guidedPreview\.description":[\s\S]{0,300}Hotel[\s\S]{0,300}Flight[\s\S]{0,300}Car[\s\S]{0,300}Review[\s\S]{0,300}handoff/i,
  );
  assert.match(
    en,
    /"deals\.guidedPreview\.availableCar":[\s\S]{0,300}results[\s\S]{0,300}filters[\s\S]{0,300}sorting[\s\S]{0,300}details[\s\S]{0,300}confirmation/i,
  );
  assert.doesNotMatch(
    en,
    /"deals\.guidedPreview\.description": "[^"]*still in progress/i,
  );
  for (const key of [
    "deals.guidedPreview.badge",
    "deals.guidedPreview.title",
    "deals.guidedPreview.description",
    "deals.guidedPreview.availableHotel",
    "deals.guidedPreview.availableFlight",
    "deals.guidedPreview.availableCar",
    "deals.guidedPreview.availableReview",
    "deals.guidedPreview.availableHandoff",
    "deals.guidedPreview.previewOnlyTitle",
    "deals.guidedPreview.previewOnlyPublicLaunch",
    "deals.guidedPreview.previewOnlyBooking",
    "deals.guidedPreview.action",
    "deals.guidedPreview.accessibleName",
  ]) {
    assert.match(form, new RegExp(`t\\("${key}"\\)`));
    assert.match(en, new RegExp(`"${key}":`));
  }
  assert.match(en, /Hotel results, room selection, details, and confirmation/);
  assert.match(
    en,
    /Flight results, filters, sorting, details, and confirmation/,
  );
  assert.match(en, /Car results, filters, sorting, details, and confirmation/);
  assert.match(en, /Trip Review with persisted opened-step progress/);
  assert.match(en, /Final booking-partner handoff/);
  assert.doesNotMatch(
    en,
    /Car results[^"\n]*(?:in progress|incomplete|unfinished)/i,
  );
});

test("normal submit enters the package-owned first results stage", () => {
  const submit =
    form.match(
      /const submit = \(event: FormEvent\) => \{[\s\S]*?\n  \};/,
    )?.[0] ?? "";
  assert.match(
    submit,
    /if \(!validateCurrentDealsSearch\(submittedSearch\)\) return/,
  );
  assert.match(submit, /if \(variant === "results" && onSubmitSearch\)/);
  assert.ok(
    submit.indexOf("removeDealsStagedJourneyPlan()") >
      submit.indexOf('if (variant === "results" && onSubmitSearch)'),
  );
  assert.ok(
    submit.indexOf("removeDealsStagedJourneyPlan()") <
      submit.indexOf("router.push"),
  );
  assert.match(
    submit,
    /buildDealsJourneyUrl\([\s\S]*getFirstDealsJourneyStage\(submittedSearch\.mode\)[\s\S]*submittedSearch/,
  );
  assert.doesNotMatch(submit, /guidedPreview/);
});

test("a fresh normal search clears an unrelated staged preview without coupling Preview lifecycle", () => {
  const submit =
    form.match(
      /const submit = \(event: FormEvent\) => \{[\s\S]*?\n  \};/,
    )?.[0] ?? "";
  const preview =
    form.match(/const previewGuidedJourney = \(\) => \{[\s\S]*?\n  \};/)?.[0] ??
    "";
  assert.match(submit, /validateCurrentDealsSearch\(submittedSearch\)/);
  assert.match(submit, /removeDealsStagedJourneyPlan\(\)/);
  assert.doesNotMatch(preview, /removeDealsStagedJourneyPlan/);
});

test("preview action uses shared validation and canonical guided route helpers", () => {
  const preview =
    form.match(/const previewGuidedJourney = \(\) => \{[\s\S]*?\n  \};/)?.[0] ??
    "";
  assert.match(preview, /if \(submissionPending\.current \|\| pending\) return/);
  assert.match(preview, /if \(!validateCurrentDealsSearch\(\)\) return/);
  assert.match(preview, /getFirstDealsJourneyStage\(search\.mode\)/);
  assert.match(preview, /buildDealsJourneyUrl\(firstStage, \{ \.\.\.search, submissionId: crypto\.randomUUID\(\) \}\)/);
  assert.match(preview, /setSubmitting\(true\)/);
  assert.match(preview, /start\(\)/);
  assert.match(preview, /router\.push\(destination\)/);
});

test("preview route helper starts each package mode at its owned first stage", () => {
  const expected = {
    "hotel-flight": "flight-results",
    "hotel-flight-car": "flight-results",
    "hotel-car": "hotel-results",
    "flight-car": "flight-results",
  } as const;
  for (const [mode, stage] of Object.entries(expected)) {
    const search = createDefaultDealsSearch();
    search.mode = mode as keyof typeof expected;
    const firstStage = getFirstDealsJourneyStage(search.mode);
    const href = buildDealsJourneyUrl(firstStage, search);
    const url = new URL(href, "https://example.test");
    assert.equal(firstStage, stage);
    assert.equal(url.pathname, `/packages/journey/${stage}`);
    assert.equal(url.searchParams.has("guidedPreview"), false);
    assert.equal(url.searchParams.has("hotelId"), false);
    assert.equal(url.searchParams.has("flightId"), false);
    assert.equal(url.searchParams.has("carId"), false);
  }
});

test("preview entry does not call guided storage shortcuts", () => {
  const preview =
    form.match(/const previewGuidedJourney = \(\) => \{[\s\S]*?\n  \};/)?.[0] ??
    "";
  for (const forbidden of [
    "createDealsTripPlan",
    "replaceDealsHotelSelection",
    "replaceDealsFlightSelection",
    "replaceDealsCarSelection",
    "writeDealsStagedJourneyPlan",
    "writeDealsTripPlan",
    "markDealsProviderOpened",
  ]) {
    assert.doesNotMatch(preview, new RegExp(forbidden));
  }
});

test("preview panel and action keep accessibility contracts", () => {
  const start = form.indexOf("const guidedPreviewPanel =");
  const end = form.indexOf("const displayedHotelDestination", start);
  assert.ok(start >= 0 && end > start);
  const preview = form.slice(start, end);
  assert.match(
    preview,
    /<section[\s\S]*aria-labelledby="deals-guided-preview-title"/,
  );
  assert.match(preview, /aria-describedby="deals-guided-preview-description"/);
  assert.match(
    preview,
    /aria-label=\{t\("deals\.guidedPreview\.accessibleName"\)\}/,
  );
  assert.equal((preview.match(/<h1/g) ?? []).length, 0);
  assert.match(preview, /<h2\s+id="deals-guided-preview-title"/);
  assert.match(
    preview,
    /<button[\s\S]*type="button"[\s\S]*disabled=\{submitting \|\| pending\}/,
  );
  assert.match(preview, /min-h-11/);
});
