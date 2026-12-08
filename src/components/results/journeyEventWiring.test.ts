import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");

test("both results surfaces use the response request ID and gate emission on visible current inventory", () => {
  for (const file of ["./FlightResultsClient.tsx", "./HotelResultsClient.tsx"]) {
    const text = source(file);
    assert.match(text, /requestId: journeyRequestId\(data.requestId\)/);
    assert.match(text, /displayedJourneyRequest\(\{ response: journeyResponse, currentSearchKey:/);
    assert.match(text, /useEffect\(\(\) => \{ journeyEvents.resultsViewed\(visibleJourneyRequestId\); \}/);
    assert.match(text, /searchRequestId=\{visibleJourneyRequestId\}/);
  }
});

test("opening flight or hotel details does not count as selecting an offer", () => {
  const flight = source("./FlightCard.tsx");
  const mobile = source("./MobileFlightCard.tsx");
  const hotel = source("./HotelCard.tsx");
  assert.match(flight, /router\.push\(detailsNavigationHref\(resolvedDetailsHref\)\)/);
  assert.match(flight, /detailsHref=\{resolvedDetailsHref\}/);
  assert.doesNotMatch(flight, /recordSelection|journeyEvents\.offerSelected|onSelect=\{recordSelection\}/);
  assert.doesNotMatch(hotel, /recordSelection|journeyEvents\.offerSelected/);
  assert.match(hotel, /href=\{resolvedDetailsHref\}/);
  assert.match(mobile, /href=\{detailsHref\}.*onNavigate=\{onNavigate\}/);
  assert.match(flight, /onSelect=\{rememberOperationalDetails\}/);
  assert.match(flight, /journeyEvents\.detailsOpeningHref\("flight", flight\.id, searchRequestId \?\? null, href\)/);
  assert.match(hotel, /journeyEvents\.detailsOpeningHref\("hotel", hotel\.id, searchRequestId \?\? null, resolvedDetailsHref, guidedDetailsScope\)/);
  assert.equal((hotel.match(/onClick=\{rememberOperationalDetails\}/g) ?? []).length, 2);
  assert.equal((hotel.match(/onNavigate=\{onDetailsNavigate\}/g) ?? []).length, 2);
  assert.equal((flight.match(/onNavigate=\{onDetailsNavigate\}/g) ?? []).length, 2);
  const recorder = readFileSync(new URL("../privacy/JourneyEventsProvider.tsx", import.meta.url), "utf8");
  assert.match(recorder, /detailsOpenings\.commit\(product, resultId, scope\)/);
  assert.doesNotMatch(recorder, /rememberJourneySelection|readJourneySelection/);
});

test("flight and hotel detail selection is observed independently of the provider handoff", () => {
  const flight = source("./flightDetails/StandaloneFlightDetails.tsx");
  const mobileFare = source("./flightDetails/MobileNativeFareInformationDeck.tsx");
  const hotel = source("./HotelDetailsClient.tsx");
  const selectFare = flight.slice(flight.indexOf("function selectFare("), flight.indexOf("function selectDeal("));
  assert.match(selectFare, /if \(fare\.key !== selectedFare\?\.key \|\| selectedDeal\)[\s\S]*?journeyEvents\.offerSelected\("flight", id, fare\.offer\.provider, undefined, fare\.offer\.id\)/);
  const selectDeal = flight.slice(flight.indexOf("function selectDeal("), flight.indexOf("function handleFareKeyDown("));
  assert.match(selectDeal, /if \(!forHandoff && deal && selectedDeal\?\.offerId !== offerId\)[\s\S]*?journeyEvents\.providerDealSelected\(requestId, offerId, deal\.providerName\)/);
  assert.match(flight, /onSelectDeal\(deal.offerId, true\);\s*onViewDeal\(deal.offerId\)/);
  assert.match(mobileFare, /onSelectDeal\(deal.offerId, true\);\s*onViewDeal\(deal.offerId\)/);
  for (const handoff of [
    flight.slice(flight.indexOf("async function continueToOffer("), flight.indexOf("if (!response && !error)")),
    hotel.slice(hotel.indexOf("async function runProviderRedirect("), hotel.indexOf("async function continueToProvider(")),
  ]) {
    assert.match(handoff, /fetch\("\/api\/redirect"/);
    assert.doesNotMatch(handoff, /journeyEvents\.(?:offerSelected|providerDealSelected)/);
  }
  for (const layout of ["./hotelDetails/DesktopHotelDetails.tsx", "./hotelDetails/MobileHotelDetails.tsx"]) {
    const details = source(layout);
    const start = details.indexOf("function selectProviderOffer(");
    const end = details.indexOf("\n  function ", start + 1);
    assert.ok(start >= 0 && end > start);
    const selection = details.slice(start, end);
    assert.match(selection, /offer\?\.action.kind === "provider-handoff"/);
    assert.match(selection, /journeyEvents\.offerSelected\("hotel", selectionId, offer\.providerName, undefined, offer\.action\.providerOfferId\)/);
  }
  assert.match(hotel, /onSelect=\{\(\) => setSelectedRoomId\(option.id\)\}/, "room planning precedes a confirmed plan selection");
  const legacy = source("./FlightDetailsClient.tsx");
  const activate = legacy.slice(legacy.indexOf("const activateFlight ="), legacy.indexOf("const content ="));
  assert.match(activate, /primaryAction\.onActivate\(\)/);
  assert.doesNotMatch(activate, /offerSelected/);
});

test("handoffs carry the original result selection context for alternate fares and hotel rates", () => {
  const flight = source("./flightDetails/StandaloneFlightDetails.tsx");
  const hotel = source("./HotelDetailsClient.tsx");
  assert.match(flight, /const handoff = journeyEvents.prepareHandoff\("flight", id\)/);
  assert.match(flight, /prepareLegacyHandoff\("flight", id\)\(\), prepareOperationalHandoff\("flight", offerId\)\(\)/);
  assert.match(flight, /JSON.stringify\(\{ id: offerId, type: "flight", sourcePage: "flight_details", \.\.\.handoff\(\), \.\.\.operationalReference \}\)/);
  assert.match(hotel, /const handoff = journeyEvents.prepareHandoff\("hotel", id\)/);
  assert.match(hotel, /id: offerId,[\s\S]*?type: "hotel",[\s\S]*?\.\.\.handoff\(\)/);
  const redirect = source("./RedirectClient.tsx");
  assert.match(redirect, /action.current\?\.key !== key/);
  assert.match(redirect, /\.\.\.action.current.metadata\(\)/);
  assert.doesNotMatch(redirect, /params.get\("(?:requestId|handoffId|visitorToken)"\)/);
});

test("requested provider continuity is independent of Analytics and stays on first-party transport", () => {
  const auth = readFileSync(new URL("../auth/AuthProvider.tsx", import.meta.url), "utf8");
  const operational = readFileSync(new URL("../auth/OperationalHandoffProvider.tsx", import.meta.url), "utf8");
  const proofs = readFileSync(new URL("../../lib/operationalHandoffProofClient.ts", import.meta.url), "utf8");
  assert.match(auth, /<OperationalHandoffProvider>\s*<JourneyEventsProvider>/);
  assert.doesNotMatch(operational + proofs, /browserAllowsAnalytics|captureContext|analyticsConsent|localStorage|fetch\(/i, "proof storage has no Analytics or transport dependency");
  assert.match(proofs, /window\.sessionStorage/, "valid proofs can survive a page reload within the tab");
  assert.match(source("./FlightCard.tsx"), /operationalHandoff.remember\("flight"/);
  const flight = source("./flightDetails/StandaloneFlightDetails.tsx");
  assert.match(flight, /prepareOperationalHandoff\("flight", detailsId\)/);
  assert.match(flight, /\[resultHandoffAuthorizationHeader\]: resultHandoffAuthorization/);
  assert.match(flight, /\.\.\.operationalReference \}\)/);
  assert.match(source("./HotelCard.tsx"), /operationalHandoff.remember\("hotel"/);
  assert.match(source("./HotelDetailsClient.tsx"), /operationalHandoff.prepare\("hotel", id\)/);
  assert.match(source("./HotelDetailsClient.tsx"), /\.\.\.operationalReference\(\)/);
  assert.match(source("./RedirectClient.tsx"), /\.\.\.action.current.operational\(\)/);
});
