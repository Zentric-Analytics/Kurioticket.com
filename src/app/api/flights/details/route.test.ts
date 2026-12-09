import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

import type { NormalizedFlightResult } from "@/lib/types";
import { flightDetailsAuthorizedResultIds, type FlightDetailsSuccess } from "@/lib/flights/flightDetailsContract";
import { operationalSessionHeaderName, prepareOperationalSearchSession, readOperationalSearchSession } from "@/lib/operationalSearchSession";
import {
  readResultHandoffAuthorization, resultHandoffAuthorizationHeader, resultHandoffProtocol, resultHandoffProtocolHeader,
} from "@/lib/resultHandoffAuthorizationWire";
import {
  createMemoryFlightCacheBackend,
  getFlightDetailsCacheContext,
  getFlightHandoffFromCache,
  rememberFlights,
  setFlightResultCacheBackendForTests,
} from "@/lib/searchCache";
import { createHandoffSearchBinding, handoffSearchProof, verifyHandoffSearchBinding } from "@/services/handoffSearchBinding";
import { verifyResultHandoffAuthorization } from "@/services/resultHandoffAuthorization";
import { normalizeFlightResult } from "@/services/travel/normalizeFlightResult";
import { loadIsolatedModule } from "@/test-support/loadIsolatedModule";
import { makeResultHandoffAuthorizationFixture } from "@/test-support/resultHandoffAuthorizationFixture";
import { GET } from "./route";

const cached = (): NormalizedFlightResult => ({
  id: "details-invalid-context-fixture",
  provider: "Duffel",
  providerOfferId: "off_server_only",
  providerExpiresAt: Date.now() + 60_000,
  airlineName: "Iberia",
  originAirport: "ORD",
  destinationAirport: "LAS",
  departureTime: "2027-02-10T10:00:00Z",
  arrivalTime: "2027-02-10T14:00:00Z",
  duration: "4h",
  durationMinutes: 240,
  stops: 0,
  layovers: [],
  legs: [],
  cabinClass: "economy",
  baggageInfo: "Baggage details not supplied by the provider",
  refundInfo: "Change and refund rules not supplied by the provider",
  price: 205,
  currency: "USD",
  bookingUrl: "",
  partnerRedirectUrl: "",
  valueScore: 1,
  riskScore: 1,
  comfortScore: 1,
  travelConfidenceScore: 1,
  travelEffortScore: 1,
  recommendationReasons: [],
  badges: [],
});

test("flight details requires a Kurioticket result id", async () => {
  const response = await GET(new Request("https://kurioticket.test/api/flights/details"));
  assert.equal(response.status, 400);
});

test("flight details fails closed for an unknown cached identity", async () => {
  const response = await GET(new Request("https://kurioticket.test/api/flights/details?id=unknown"));
  assert.equal(response.status, 404);
});

test("flight details fails closed without server-owned search context", async () => {
  setFlightResultCacheBackendForTests(createMemoryFlightCacheBackend());
  const flight = cached();
  await rememberFlights([flight]);
  const response = await GET(new Request(`https://kurioticket.test/api/flights/details?id=${flight.id}&adults=6&children=0&infants=0&travelers=6`));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    status: "unavailable",
    error: "This flight search context is no longer available. Please search again.",
  });
});

test("Flight Details never treats browser passenger parameters as authority", async () => {
  const source = await import("node:fs/promises").then(({ readFile }) =>
    readFile(new URL("./route.ts", import.meta.url), "utf8"),
  );
  assert.match(source, /await getFlightDetailsCacheContext\(rawId\)/);
  assert.doesNotMatch(source, /parseFlightDetailsSearch\(searchParams\)/);
});

test("KAYAK Flight Details resolves the selected offer and compatible fares from server cache", async () => {
  setFlightResultCacheBackendForTests(createMemoryFlightCacheBackend());
  const search = { tripType:"one-way" as const, origin:"ORD", destination:"LAS", departureDate:"2027-02-10", adults:1, children:0, infants:0, travelers:1, cabinClass:"economy" as const };
  const outbound = { direction:"outbound" as const, originAirport:"ORD", destinationAirport:"LAS", departureTime:"2027-02-10T10:00:00Z", arrivalTime:"2027-02-10T14:00:00Z", duration:"4h", durationMinutes:240, stops:0, layovers:[], segments:[{originAirport:"ORD",destinationAirport:"LAS",departureTime:"2027-02-10T10:00:00Z",arrivalTime:"2027-02-10T14:00:00Z",airlineName:"KAYAK airline",flightNumber:"KT1"}] };
  const selected = { ...cached(), id:"kayak-sandbox:selected", provider:"KAYAK sandbox", providerOfferId:"selected", legs:[outbound], cabinClass:"Economy", fareBrandName:"Saver supplied", price:120, partnerRedirectUrl:"https://affiliates.kayak.com/sandbox-clickout" };
  const flexible = { ...selected, id:"kayak-sandbox:flex", providerOfferId:"flex", fareBrandName:"Flexible supplied", price:175 };
  await rememberFlights([selected, flexible], Date.now(), search);
  const response = await GET(new Request(`https://kurioticket.test/api/flights/details?id=${selected.id}`));
  assert.equal(response.status, 200);
  const details = await response.json();
  assert.deepEqual(details.fareChoices.map((choice: {label:string;selectedOffer:boolean})=>[choice.label,choice.selectedOffer]), [["Saver supplied",true],["Flexible supplied",false]]);
  assert.doesNotMatch(JSON.stringify(details), /providerOfferId|partnerRedirectUrl|bookingUrl/);
});

test("KAYAK Flight Details accepts an id that retained a route escape", async () => {
  setFlightResultCacheBackendForTests(createMemoryFlightCacheBackend());
  const search = { tripType:"one-way" as const, origin:"ORD", destination:"LAS", departureDate:"2027-02-10", adults:1, children:0, infants:0, travelers:1, cabinClass:"economy" as const };
  const selected = { ...cached(), id:"kayak-sandbox:escaped", provider:"KAYAK sandbox", providerOfferId:"escaped", legs:[{ direction:"outbound" as const, originAirport:"ORD", destinationAirport:"LAS", departureTime:"2027-02-10T10:00:00Z", arrivalTime:"2027-02-10T14:00:00Z", duration:"4h", durationMinutes:240, stops:0, layovers:[], segments:[{originAirport:"ORD",destinationAirport:"LAS",departureTime:"2027-02-10T10:00:00Z",arrivalTime:"2027-02-10T14:00:00Z",airlineName:"KAYAK airline",flightNumber:"KT1"}]}], cabinClass:"Economy", price:120, partnerRedirectUrl:"https://affiliates.kayak.com/sandbox-clickout" };
  await rememberFlights([selected], Date.now(), search);
  const response = await GET(new Request("https://kurioticket.test/api/flights/details?id=kayak-sandbox%253Aescaped"));
  assert.equal(response.status, 200);
});

test("Flight Details preserves a provider ID that legitimately contains an escape", async () => {
  setFlightResultCacheBackendForTests(createMemoryFlightCacheBackend());
  const search = { tripType:"one-way" as const, origin:"ORD", destination:"LAS", departureDate:"2027-02-10", adults:1, children:0, infants:0, travelers:1, cabinClass:"economy" as const };
  const selected = { ...cached(), id:"kayak-sandbox:opaque%3Avalue", provider:"KAYAK sandbox", providerOfferId:"opaque", legs:[], cabinClass:"Economy", price:120, partnerRedirectUrl:"https://affiliates.kayak.com/sandbox-clickout" };
  await rememberFlights([selected], Date.now(), search);
  const response = await GET(new Request("https://kurioticket.test/api/flights/details?id=kayak-sandbox%3Aopaque%253Avalue"));
  // A details response can be unavailable for this intentionally minimal
  // itinerary, but it must not be a 404: the exact opaque cache key resolved.
  assert.equal(response.status, 409);
});

test("Flight Details renews exact authorized descendants beyond v1 and denies renewal from a bare or foreign scope", async t => {
  const startedAt = Date.parse("2026-12-05T12:00:00Z");
  let now = startedAt;
  t.mock.method(Date, "now", () => now);
  const settings = {
    AUTH_SECRET: "synthetic-flight-signing-key-long-only-for-tests",
    DUFFEL_API_KEY: "synthetic-flight-provider-fixture",
    DUFFEL_API_MODE: "test",
    ALLOW_SANDBOX_PROVIDERS: "true",
    TRAVEL_PROVIDER_MODE: "staging",
    NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com",
    NEXTAUTH_URL: "https://staging.kurioticket.com",
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  let resultAuthorizationEnabled = true;
  const authorizationFixture = makeResultHandoffAuthorizationFixture(() => resultAuthorizationEnabled);
  const jiti = createJiti(import.meta.url);
  const { GET: getDetails } = loadIsolatedModule<{ GET: typeof GET }>("src/app/api/flights/details/route.ts", {
    ...Object.fromEntries([
      "next/server", "@/lib/mobile-auth", "@/lib/operationalSearchSession", "@/lib/resultHandoffAuthorizationWire",
      "@/lib/web-api-auth", "@/services/travel/standaloneFlightDetails",
    ].map(name => [name, jiti(name)])),
    "@/lib/searchCache": { getFlightDetailsCacheContext },
    "@/services/resultHandoffAuthorization": authorizationFixture,
  });
  setFlightResultCacheBackendForTests(createMemoryFlightCacheBackend());
  const search = { tripType: "one-way", origin: "ORD", destination: "LAS", departureDate: "2027-02-10",
    adults: 1, children: 0, infants: 0, travelers: 1, cabinClass: "economy" } as const;
  const raw = (id: string, fare: string, expiresAt: number, price: string) => ({
    id, fare_brand_name: fare, expires_at: new Date(expiresAt).toISOString(), total_amount: price, total_currency: "USD",
    slices: [{
      duration: "PT4H",
      segments: [{
        id: "same-physical-segment", departing_at: "2027-02-10T10:00:00Z", arriving_at: "2027-02-10T14:00:00Z",
        origin: { iata_code: "ORD" }, destination: { iata_code: "LAS" },
        marketing_carrier: { name: "Fixture Air", iata_code: "FX" }, marketing_carrier_flight_number: "77",
        passengers: [{ cabin_class: "economy" }],
      }],
    }],
  });
  const providerExpiry = startedAt + 120 * 60_000;
  const parentOffer = raw("off-exact-parent", "Basic", providerExpiry, "125");
  const initial = normalizeFlightResult("Duffel", parentOffer, search);
  assert.ok(initial);
  const alternative = normalizeFlightResult("Duffel",
    raw("off-exact-flex", "Flex", startedAt + 29.5 * 60_000, "180"), search);
  assert.ok(alternative);
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    assert.equal(url.origin, "https://api.duffel.com");
    if (url.pathname.endsWith("/upsell_offers")) {
      return Response.json({ data: [raw("off-exact-plus", "Plus", now + 20 * 60_000, "150")] });
    }
    assert.match(url.pathname, /^\/air\/offers\/off-exact-(parent|plus|flex)$/);
    const returned = url.pathname.endsWith("parent") ? parentOffer
      : url.pathname.endsWith("flex") ? raw("off-exact-flex", "Flex", now + 90_000, "180")
      : raw("off-exact-plus", "Plus", now + 20 * 60_000, "150");
    return Response.json({ data: returned });
  });
  const native = (id: string, proof?: string, originalSession?: string) => new Request(
    `https://staging.kurioticket.com/api/flights/details?id=${encodeURIComponent(id)}`, {
      headers: {
        "x-mobile-platform": "ios", "x-kt-search-protocol": "v2", [resultHandoffProtocolHeader]: resultHandoffProtocol,
        ...(proof !== undefined ? { [resultHandoffAuthorizationHeader]: proof } : {}),
        ...(originalSession ? { [operationalSessionHeaderName]: originalSession } : {}),
      },
    },
  );
  const session = prepareOperationalSearchSession(native(initial.id), startedAt - 25 * 60_000);
  assert.ok(session);
  const binding = createHandoffSearchBinding({ requestId: crypto.randomUUID(), originProduct: "flight",
    identity: { userId: null }, session, request: native(initial.id), now: startedAt });
  assert.ok(binding);
  const initialWrite = await rememberFlights([initial, alternative], startedAt, search, binding.requestId, binding);
  assert.equal(initialWrite.validForMs, 29.5 * 60_000);
  assert.equal(initialWrite.handoffAuthorizationExpiresAt, startedAt + 30 * 60_000);
  assert.ok(initialWrite.handoffAuthorizationExpiresAt);
  const originalGrant = readResultHandoffAuthorization(await authorizationFixture.issueResultHandoffAuthorization(binding, "search",
    initialWrite.handoffAuthorizationExpiresAt, native(initial.id)));
  const v1Proof = handoffSearchProof(binding).correlationProof;
  assert.ok(originalGrant && v1Proof);

  now = startedAt + 29 * 60_000;
  assert.equal(readOperationalSearchSession(native(initial.id, undefined, session.credential), now), null);
  const publicDetails = async (request: Request) => {
    const response = await getDetails(request);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return await response.json() as FlightDetailsSuccess;
  };
  const first = await publicDetails(native(initial.id, originalGrant.proof));
  const firstGrant = readResultHandoffAuthorization(first);
  assert.ok(firstGrant);
  assert.ok(flightDetailsAuthorizedResultIds(first).includes(first.flight.id));
  const flexId = first.fareChoices.find(({ label }) => label === "Flex")?.offer.id;
  assert.ok(flexId && flightDetailsAuthorizedResultIds(first).includes(flexId));
  for (const id of flightDetailsAuthorizedResultIds(first)) {
    const result = await getFlightHandoffFromCache(id, now);
    assert.deepEqual(result?.binding, binding);
    assert.ok(result?.generation?.refreshedFrom);
    assert.notEqual(result.authorizationScope, "search");
  }
  assert.doesNotMatch(JSON.stringify(first), /authorizationScope|generationId|off-exact-/);
  const bare = await publicDetails(native(initial.id));
  assert.equal(bare.resultHandoffAuthorization, undefined);
  assert.equal((await getFlightHandoffFromCache(bare.flight.id, now))?.authorizationScope, undefined);
  const invalid = await publicDetails(native(initial.id, "v2.invalid"));
  assert.equal(invalid.resultHandoffAuthorization, undefined);

  now = startedAt + 30.5 * 60_000;
  assert.equal((await getDetails(native(flexId, firstGrant.proof))).status, 404);
  assert.ok(await getFlightHandoffFromCache(first.flight.id, now));

  now = startedAt + 58 * 60_000;
  const second = await publicDetails(native(first.flight.id, firstGrant.proof));
  const renewedGrant = readResultHandoffAuthorization(second);
  assert.ok(renewedGrant);
  assert.ok(renewedGrant.expiresAt > binding.expiresAt);
  const selected = await getFlightHandoffFromCache(second.flight.id, now);
  assert.ok(selected?.authorizationScope);
  assert.deepEqual(selected.binding, binding);
  assert.equal(selected.generation?.refreshedFrom?.resultId, first.flight.id);
  const verify = (proof: string) => verifyResultHandoffAuthorization({
    request: native(second.flight.id, proof), binding, scope: selected.authorizationScope!, proof,
    resultExpiresAt: selected.expiresAt, userId: null, session: null, references: [], now,
  });
  assert.deepEqual(verify(firstGrant.proof), { reason: "invalid_result_reference" });

  now = binding.expiresAt + 1;
  assert.deepEqual(verifyHandoffSearchBinding({
    request: native(second.flight.id), binding, proof: v1Proof, product: "flight", userId: null,
    session: null, references: [], now,
  }), { reason: "expired_result_reference" });
  const accepted = verify(renewedGrant.proof);
  assert.ok("verified" in accepted);
  assert.equal(accepted.verified.requestId, binding.requestId);
  assert.equal(accepted.verified.owner, "guest");

  resultAuthorizationEnabled = false;
  const rolledBack = await publicDetails(native(second.flight.id, renewedGrant.proof));
  assert.equal(rolledBack.resultHandoffAuthorization, undefined);
  assert.deepEqual(verify(renewedGrant.proof), accepted);

  now = selected.expiresAt;
  assert.equal((await getDetails(native(second.flight.id, renewedGrant.proof))).status, 404);
});
