import assert from "node:assert/strict";
import test from "node:test";
import { cooperativeHotelOptionsEnabled, cooperativeHotelPresentationEnabled } from "./hotelOptionsRollout";
const context = { platform: "android", variant: "preview", channel: "preview", apiBaseUrl: "https://staging.kurioticket.com" };
const config = { apiVersion: "v1", environment: "staging", maintenanceMode: false, clientExecution: { version: 1, androidHotelOptionsCooperative: true } };
test("only explicit compatible Android Preview staging policy enables cooperative options", () => {
  assert.equal(cooperativeHotelOptionsEnabled(context, config), true);
  for (const update of [{ platform: "ios" }, { platform: "web" }, { variant: "production" }, { channel: "production" },
    { apiBaseUrl: "https://kurioticket.com" }, { apiBaseUrl: "https://staging.kurioticket.com/extra" }, { apiBaseUrl: "https://staging.kurioticket.com.evil.invalid" }]) {
    assert.equal(cooperativeHotelOptionsEnabled({ ...context, ...update }, config), false);
  }
  for (const invalid of [undefined, null, {}, { ...config, environment: "production" }, { ...config, maintenanceMode: true },
    { ...config, clientExecution: undefined }, { ...config, clientExecution: { version: 2, androidHotelOptionsCooperative: true } },
    { ...config, clientExecution: { version: 1, androidHotelOptionsCooperative: "true" } },
    { ...config, clientExecution: { version: 1, androidHotelOptionsCooperative: false } }]) {
    assert.equal(cooperativeHotelOptionsEnabled(context, invalid), false);
  }
});

test("presentation policy is independently gated to compatible Android Preview staging", () => {
  const presentation = { ...config, clientExecution: { version: 1, androidHotelPresentationCooperative: true } };
  assert.equal(cooperativeHotelPresentationEnabled(context, presentation), true);
  assert.equal(cooperativeHotelOptionsEnabled(context, presentation), false);
  assert.equal(cooperativeHotelPresentationEnabled(context, config), false);
  for (const update of [{ platform: "ios" }, { platform: "web" }, { variant: "production" }, { channel: "production" },
    { apiBaseUrl: "https://kurioticket.com" }, { apiBaseUrl: "https://staging.kurioticket.com/path" }]) {
    assert.equal(cooperativeHotelPresentationEnabled({ ...context, ...update }, presentation), false);
  }
  for (const update of [{ environment: "production" }, { maintenanceMode: true }, { apiVersion: "v2" },
    { clientExecution: { version: 2, androidHotelPresentationCooperative: true } },
    { clientExecution: { version: 1, androidHotelPresentationCooperative: "true" } }]) {
    assert.equal(cooperativeHotelPresentationEnabled(context, { ...presentation, ...update }), false);
  }
});
