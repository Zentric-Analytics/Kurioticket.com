import assert from "node:assert/strict";
import test from "node:test";
import { mobileClientExecutionPolicy } from "./clientExecutionPolicy";

const staging = { MOBILE_ANDROID_COOPERATIVE_HOTEL_OPTIONS: "true", RENDER: "true", RENDER_SERVICE_ID: "srv-dabmo50jo6nc73881d60",
  TRAVEL_PROVIDER_MODE: "staging", NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com", NEXTAUTH_URL: "https://staging.kurioticket.com/" };

test("hotel execution rollout is default off and requires every exact staging boundary", () => {
  assert.deepEqual(mobileClientExecutionPolicy({}), { version: 1, androidHotelOptionsCooperative: false, androidHotelPresentationCooperative: false });
  assert.equal(mobileClientExecutionPolicy(staging).androidHotelOptionsCooperative, true);
  for (const key of Object.keys(staging)) assert.equal(mobileClientExecutionPolicy({ ...staging, [key]: undefined }).androidHotelOptionsCooperative, false, key);
  for (const update of [{ MOBILE_ANDROID_COOPERATIVE_HOTEL_OPTIONS: "TRUE" }, { RENDER_SERVICE_ID: "production" }, { TRAVEL_PROVIDER_MODE: "production" },
    { NEXT_PUBLIC_APP_URL: "https://kurioticket.com" }, { NEXTAUTH_URL: "https://staging.kurioticket.com/path" },
    { NEXT_PUBLIC_APP_URL: "https://user:pass@staging.kurioticket.com" }, { NEXTAUTH_URL: "https://staging.kurioticket.com/?flag=true" }]) {
    assert.equal(mobileClientExecutionPolicy({ ...staging, ...update }).androidHotelOptionsCooperative, false);
  }
});

test("presentation rollout is independent and retains every staging boundary", () => {
  const presentation = { ...staging, MOBILE_ANDROID_COOPERATIVE_HOTEL_OPTIONS: undefined, MOBILE_ANDROID_COOPERATIVE_HOTEL_PRESENTATION: "true" };
  assert.equal(mobileClientExecutionPolicy(presentation).androidHotelPresentationCooperative, true);
  assert.equal(mobileClientExecutionPolicy(presentation).androidHotelOptionsCooperative, false);
  assert.equal(mobileClientExecutionPolicy(staging).androidHotelPresentationCooperative, false);
  for (const key of Object.keys(presentation).filter(key => key !== "MOBILE_ANDROID_COOPERATIVE_HOTEL_OPTIONS")) {
    assert.equal(mobileClientExecutionPolicy({ ...presentation, [key]: undefined }).androidHotelPresentationCooperative, false, key);
  }
  for (const update of [{ MOBILE_ANDROID_COOPERATIVE_HOTEL_PRESENTATION: "TRUE" }, { RENDER_SERVICE_ID: "production" },
    { TRAVEL_PROVIDER_MODE: "production" }, { NEXT_PUBLIC_APP_URL: "https://kurioticket.com" },
    { NEXTAUTH_URL: "https://staging.kurioticket.com/path" }]) {
    assert.equal(mobileClientExecutionPolicy({ ...presentation, ...update }).androidHotelPresentationCooperative, false);
  }
});
