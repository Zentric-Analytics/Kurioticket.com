import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync("src/features/search/NativeCarResultOfferPicker.tsx", "utf8");

test("both native car View deal buttons record the provider handoff with the original request", () => {
  assert.match(source, /import \{ journeyEvents \} from "\.\.\/privacy\/journeyEvents"/);
  assert.match(source, /travelApi\.recordCarHandoff\(result\.id, offerId, \{\s*handoff: journeyEvents\.prepareHandoff\(requestId\), operationalRequestId: requestId,/);
  assert.match(source, /onPress=\{bookingUrl \? \(\) => continueRateDeal\(offer\.id, bookingUrl\) : undefined\}/);
  assert.match(source, /onPress=\{selectedRateBookingUrl && selectedChoice \? \(\) => continueRateDeal\(selectedChoice\.offer\.id, selectedRateBookingUrl\) : undefined\}/);
  assert.doesNotMatch(source, /journeyEvents\.offerSelected/);
});

test("native car rate information stays a preview, not an offer selection", () => {
  assert.match(source, /onPress=\{\(\) => \{\s*ratePreviewContext\.current = journeyEvents\.captureContext\(\);\s*setSelectedKey\(key\);/);
  assert.match(source, /onShow=\{recordRatePreview\}/);
  assert.match(source, /hasDisplayOnlyInventory\(result\)\) return;\s*journeyEvents\.workflowDecision\("RATE_DETAILS_OPENED"/);
  assert.match(source, /workflowDecision\("RATE_DETAILS_OPENED", journeyRequestId \?\? undefined, "\/car-results", \{ offerId: selectedChoice\.offer\.id \}, context\)/);
  assert.doesNotMatch(source, /onPress=\{\(\) => \{ journeyEvents\.offerSelected[^}]*setSelectedKey/);
  assert.match(source, /if \(dealOpeningRef\.current\) return;[\s\S]*?void travelApi\.recordCarHandoff[\s\S]*?\.catch\(\(\) => undefined\);\s*void openProviderInApp\(url\)/);
});
