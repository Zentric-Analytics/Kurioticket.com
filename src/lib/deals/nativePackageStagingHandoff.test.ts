import assert from "node:assert/strict";
import test from "node:test";
import type { NormalizedCarResult } from "@/lib/cars/types";
import type { PublicFlightResult, PublicHotelResult } from "@/lib/types";
import { nativePackageProtocol, nativePackageProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import { allowsNativePackageStagingHandoff, nativePackageStagingCar, nativePackageStagingFlight,
  nativePackageStagingHotel } from "./nativePackageStagingHandoff";

test("Package sandbox staging admission requires both the server environment and the explicit trusted native transport", t => {
  const settings = { NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com", TRAVEL_PROVIDER_MODE: "staging" };
  const before = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, previous] of Object.entries(before)) {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
  });
  const makeRequest = (platform: string, headers: Record<string, string> = {}) => new Request("https://staging.kurioticket.com/api/packages/search", {
    headers: { "X-Mobile-Platform": platform, ...headers },
  });
  const negotiated = { [nativePackageProtocolHeader]: nativePackageProtocol };
  assert.equal(allowsNativePackageStagingHandoff(makeRequest("ios", negotiated)), true);
  assert.equal(allowsNativePackageStagingHandoff(makeRequest("android", negotiated)), true);
  assert.equal(allowsNativePackageStagingHandoff(makeRequest("ios")), false);
  assert.equal(allowsNativePackageStagingHandoff(makeRequest("web", negotiated)), false);
  assert.equal(allowsNativePackageStagingHandoff(makeRequest("android", { ...negotiated, "Sec-Fetch-Site": "same-origin" })), false);
  process.env.NEXT_PUBLIC_APP_URL = "https://kurioticket.com";
  assert.equal(allowsNativePackageStagingHandoff(makeRequest("android", negotiated)), false, "production display policy wins over a staging flag");
});

test("admission identifies only actual approved Flight, Hotel and exact lowest-total Car offers", () => {
  const bookingUrl = "https://affiliates.kayak.com/sandbox-clickout";
  const flight = { id: "kayak-sandbox:flight", provider: "KAYAK sandbox", partnerRedirectUrl: "", bookingUrl,
    providerHandoffAvailable: true } as PublicFlightResult & { providerHandoffAvailable: boolean };
  const hotel = { id: "kayak-sandbox:hotel", provider: "KAYAK sandbox", partnerRedirectUrl: "", bookingUrl,
    inventoryKind: "bookable", totalPrice: 400, pricePerNight: 100, currency: "USD" } as PublicHotelResult & { inventoryKind: "bookable" };
  const car = { id: "kayak-sandbox:car", inventorySource: "kayak-sandbox", offers: [
    { id: "higher", bookingUrl, totalPrice: 400, pricePerDay: 100 },
    { id: "selected", bookingUrl, totalPrice: 300, pricePerDay: 75 },
  ] } as NormalizedCarResult;
  assert.deepEqual(nativePackageStagingFlight(flight), [{ resultId: flight.id }]);
  assert.deepEqual(nativePackageStagingHotel(hotel), [{ resultId: hotel.id }]);
  assert.deepEqual(nativePackageStagingCar(car), [{ resultId: car.id, rateId: "selected" }]);
  assert.deepEqual(nativePackageStagingFlight({ ...flight, providerHandoffAvailable: false }), []);
  assert.deepEqual(nativePackageStagingFlight({ ...flight, provider: "Duffel" }), []);
  assert.deepEqual(nativePackageStagingFlight({ ...flight, bookingUrl: "https://affiliate.invalid/test" }), []);
  assert.deepEqual(nativePackageStagingHotel({ ...hotel, totalPrice: 0 }), []);
  assert.deepEqual(nativePackageStagingHotel({ ...hotel, inventoryKind: "discovery", totalPrice: undefined,
    pricePerNight: undefined, currency: undefined, bookingUrl: undefined, partnerRedirectUrl: undefined }), []);
  assert.deepEqual(nativePackageStagingCar({ ...car, offers: [car.offers[0], { ...car.offers[1], bookingUrl: "" }] }), []);
  const displayOnly = { sandboxDisplayOnly: true };
  assert.deepEqual(nativePackageStagingFlight({ ...flight, ...displayOnly }), []);
  assert.deepEqual(nativePackageStagingHotel({ ...hotel, ...displayOnly }), []);
  assert.deepEqual(nativePackageStagingCar({ ...car, ...displayOnly }), []);
});
