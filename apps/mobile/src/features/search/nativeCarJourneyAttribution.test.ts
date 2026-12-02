import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { nativeTravelApiHarness } from "../../api/testsupport/travelApiHarness";
import { isVisitorTrackedPath } from "../privacy/visitorIdentityCoordinator";

const carResults = readFileSync("src/features/search/ApprovedCarResultsScreen.tsx", "utf8");
const coordinator = readFileSync("src/features/privacy/journeyEventCoordinator.ts", "utf8");

test("native Car search receives the visitor identity and keeps its original response consent context", async () => {
  const searchPath = "/api/cars/search";
  const canonicalId = "78e1de9e-6dfe-494f-9fdb-83726d83bf64";
  const attemptId = "78e1de9e-6dfe-494f-9fdb-83726d83bf65";
  const visitorToken = "A".repeat(43);
  const session = `v2.${canonicalId}.${Date.now() + 20 * 60_000}.staging.ios.${"B".repeat(43)}`;
  let consentContext = 7;
  const native = nativeTravelApiHarness("ios", "0.3.0", "https://staging.kurioticket.com", async url => {
    if (url.endsWith(searchPath)) {
      consentContext = 8;
      return Response.json({ requestId: canonicalId, results: [], status: "success" }, { headers: { "X-Kt-Search-Session": session } });
    }
    return Response.json({ accepted: true });
  }, { registered: false, visitor: {
    headers: async (path): Promise<Record<string, string>> => isVisitorTrackedPath(path) ? { "x-kt-visitor": visitorToken } : {},
    trackingContext: () => consentContext,
  } });

  const response = await native.api.searchCars({}, { requestId: attemptId });
  const searchHeaders = new Headers(native.calls[0].init.headers);
  assert.equal(searchHeaders.get("x-kt-visitor"), visitorToken);
  assert.equal(searchHeaders.get("x-search-request-id"), attemptId);
  assert.equal(response.requestId, canonicalId);
  assert.equal(native.journeyResponses[0], response);
  assert.deepEqual(native.journeyContexts, [7]);

  await native.api.recordCarHandoff("car-result", "seller-offer", { operationalRequestId: canonicalId });
  assert.match(native.calls[1].url, /\/api\/cars\/handoff$/);
  assert.equal(new Headers(native.calls[1].init.headers).get("x-kt-search-session"), session);
  assert.equal(JSON.parse(String(native.calls[1].init.body)).operationalRequestId, canonicalId);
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
