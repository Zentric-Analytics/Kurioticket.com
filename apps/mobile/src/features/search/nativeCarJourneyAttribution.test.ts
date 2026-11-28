import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const carResults = readFileSync("src/features/search/ApprovedCarResultsScreen.tsx", "utf8");
const nativeApi = readFileSync("src/api/travelApi.ts", "utf8");
const identity = readFileSync("src/features/privacy/visitorIdentityCoordinator.ts", "utf8");
const coordinator = readFileSync("src/features/privacy/journeyEventCoordinator.ts", "utf8");

test("native Car search receives the visitor identity and keeps its original response consent context", () => {
  assert.match(identity, /"\/api\/cars\/search"/);
  assert.match(nativeApi, /const operationalSearchPaths = new Set\(\["\/api\/flights\/search", "\/api\/hotels\/search", "\/api\/cars\/search", "\/api\/mobile\/v1\/hotels\/progressive"\]\)/);
  assert.match(nativeApi, /if \(operationalSearchPaths\.has\(path\)\) rememberOperationalSearchResponse\(data\.requestId, epoch, responseOperationalCredential\)/);
  assert.match(nativeApi, /if \(operationalSearchPaths\.has\(path\) \|\| path === "\/api\/packages\/search"\) rememberJourneyResponseContext\(data, requestVisitorContext\)/);
  assert.match(carResults, /journeyEvents\.rememberSearch\(response\.requestId,journeyResponseContext\(response\)\)/);
  assert.match(carResults, /setResultsRequestId\(response\.requestId\)/);
  assert.doesNotMatch(carResults, /rememberSearch\(requestId,/);
});

test("native Car results only record real displayed inventory, without tying display to a retry or account change", () => {
  assert.match(carResults, /setResultsRequestId\(undefined\);\s*setStatus\("loading"\)/);
  assert.match(carResults, /const listData=status==="ready"&&!carResultsApplying\?filtered:\[\]/);
  assert.match(carResults, /if \(AppState\.currentState !== "active" \|\| displayPending \|\| displayUnavailable\) return;/);
  assert.match(carResults, /if \(status === "ready"\) journeyEvents\.resultsViewed\(resultsRequestId, "\/car-results", listData\.length\)/);
  assert.match(coordinator, /resultsViewed\([^\n]+displayedCount: number\) \{\s*if \(displayedCount <= 0\) return;/);
  assert.match(carResults, /canonicalResultsWereSilentlyLost\(acceptance\)/);
  assert.match(carResults, /controller\.signal\.aborted\|\|sequence!==searchSequence\.current/);
  assert.doesNotMatch(carResults, /createVisitorToken|analytics: true/);
});

test("both native Car detail variants record an explicit changed quote selection", () => {
  for (const file of ["ApprovedCarDetailScreen", "NativeKayakCarDetailScreen"]) {
    const source = readFileSync(`src/features/search/${file}.tsx`, "utf8");
    assert.match(source, /const selectCarOffer[\s\S]*?if \(!next \|\| next\.id === offer\?\.id\) return;\s*setSelectedOfferId\(next\.id\);/);
    assert.match(source, /if \(!hasDisplayOnlyInventory\(result\)\) journeyEvents\.carDetailOfferSelected\(one\(params\.journeyRequestId\), next\.id, next\.bookingProviderName\)/);
    assert.match(source, /onSelectOffer=\{selectCarOffer\}/);
  }
});
