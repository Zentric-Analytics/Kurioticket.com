import assert from "node:assert/strict";
import test from "node:test";
import { featureControlKeys, featureControlRegistry, isFeatureControlAvailable, isFeatureControlKey } from "./registry";

test("registry retains existing controls and adds staging-only result verification", () => {
  const resultVerification = "TRAVEL_RESULT_HANDOFF_V2_ENABLED";
  assert.equal(new Set(featureControlKeys).size, featureControlKeys.length);
  assert.deepEqual(featureControlKeys, ["ALLOW_SANDBOX_RESULTS_IN_PRODUCTION", "FLIGHT_SEARCH_ENABLED", "HOTEL_SEARCH_ENABLED", "CAR_SEARCH_ENABLED", "DEALS_ENABLED", resultVerification, "PRICE_ALERTS_ENABLED", "PRICE_ALERT_PROCESSING_ENABLED"]);
  for (const key of featureControlKeys) {
    const control = featureControlRegistry[key];
    const expectedDefault = key !== "ALLOW_SANDBOX_RESULTS_IN_PRODUCTION" && key !== resultVerification;
    assert.equal(control.defaultStaging, expectedDefault);
    assert.equal(control.defaultProduction, expectedDefault);
    assert.equal(isFeatureControlAvailable(key, "STAGING"), true);
    assert.equal(isFeatureControlAvailable(key, "PRODUCTION"), key !== resultVerification);
    assert.ok(["Travel Search", "Travel Automation", "Provider Management"].includes(control.category));
    assert.ok(["Critical", "High", "Medium"].includes(control.risk));
  }
  assert.equal(featureControlRegistry[resultVerification].clientExposed, false);
  assert.equal(isFeatureControlKey("EXPLORE_V2_ENABLED"), false);
  assert.equal(isFeatureControlKey("anything"), false);
});
