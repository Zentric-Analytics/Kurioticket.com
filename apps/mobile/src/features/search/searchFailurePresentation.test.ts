import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { test } from "node:test";
import { presentSearchResults, hotelSearchRequiresDestinationReselection, hotelDestinationReselectionMessage } from "./searchFailurePresentation";

test("only an exact local-selection 422 offers safe destination reselection", () => {
  const failure = { status: 422, details: { code: "LOCATION_RESOLUTION_FAILED", error: diagnosis } };
  assert.equal(hotelSearchRequiresDestinationReselection(failure), true);
  for (const candidate of [undefined, { status: 403, details: failure.details }, { status: 503, details: failure.details },
    { status: 422, details: { code: "UNSUPPORTED_LOCATION" } }, { status: 422, details: { error: "LOCATION_RESOLUTION_FAILED" } },
    { status: 422, details: [] }, { status: 422, details: null }, { status: 0, details: failure.details }]) {
    assert.equal(hotelSearchRequiresDestinationReselection(candidate), false);
  }
  assert.match(hotelDestinationReselectionMessage, /destination again.*Edit search/);
  assert.doesNotMatch(hotelDestinationReselectionMessage, /403|token|KAYAK|authentication/);
});

test("hotel reselection removes only unchanged retry and retains partial offers and Edit search", () => {
  const screen = readFileSync(new URL("./ApprovedResultsScreen.tsx", import.meta.url), "utf8");
  const failure = screen.slice(screen.indexOf('{product === "hotel" && status === "error"'), screen.indexOf('{status === "ready" && product === "hotel"'));
  assert.match(failure, /retry=\{hotelDestinationReselectionRequired \? undefined/);
  assert.match(failure, /edit=\{edit\}/);
  assert.match(screen, /setHotelProgressivePending\(false\); setHotelDestinationReselectionRequired\(false\)/);
  assert.match(screen, /You can browse the hotels already loaded\. Choose the destination again/);
  assert.match(screen, /setStatus\(resultsRef\.current\.length \? "ready" : continuationFailed \? "error" : "empty"\)/);
});

const diagnosis = "KAYAK HTTP 403: synthetic provider authentication failure";

test("legacy diagnostic text never displaces valid flight, hotel or car results", () => {
  for (const product of ["flight", "hotel", "car"] as const) {
    const response = { status: "partial", warnings: [diagnosis] };
    assert.deepEqual(presentSearchResults(product, 1, response), { status: "ready", message: "" });
  }
  const olderHotel = { status: "unavailable", warningCategory: "provider_unavailable", warnings: [diagnosis] };
  assert.deepEqual(presentSearchResults("hotel", 1, olderHotel), { status: "ready", message: "" });
});

test("unavailable, unsupported and no-results outcomes stay distinct without displaying provider text", () => {
  const response = { status: "unavailable", warnings: [diagnosis] };
  for (const [product, label] of [["flight", "Flight"], ["hotel", "Hotel"], ["car", "Car"]] as const) {
    assert.deepEqual(presentSearchResults(product, 0, response), {
      status: "error", message: `${label} search is temporarily unavailable. Please try again.`,
    });
    assert.deepEqual(presentSearchResults(product, 0, { status: "empty" }), { status: "empty", message: "" });
  }
  assert.match(presentSearchResults("hotel", 0, { warningCategory: "unsupported_search" }).message, /change your search/);
});

test("native search screens use the safe presentation boundary, not API-supplied messages", () => {
  for (const file of ["ApprovedResultsScreen.tsx", "ApprovedCarResultsScreen.tsx"]) {
    const screen = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
    assert.match(screen, /setMessage\(presentation\.message\)/);
    assert.doesNotMatch(screen, /FlightProviderWarning|response\.warnings|setMessage\(error\.message/);
  }
});
