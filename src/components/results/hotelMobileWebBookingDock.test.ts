import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const details = readFileSync(
  new URL("./hotelDetails/StandaloneHotelDetails.tsx", import.meta.url),
  "utf8",
);
const client = readFileSync(
  new URL("./HotelDetailsClient.tsx", import.meta.url),
  "utf8",
);
const mobileDetails = readFileSync(
  new URL("./hotelDetails/MobileHotelDetails.tsx", import.meta.url),
  "utf8",
);
const providerCard = readFileSync(new URL("./hotelDetails/HotelPriceComparisonSection.tsx", import.meta.url), "utf8");
const mobileStyles = readFileSync(new URL("./hotelDetails/HotelDetailsMobile.module.css", import.meta.url), "utf8");
const continuation = readFileSync(
  new URL("./hotelDetails/hotelBookingContinuation.ts", import.meta.url),
  "utf8",
);
const loading = readFileSync(
  new URL("./hotelDetails/HotelDetailsPageStates.tsx", import.meta.url),
  "utf8",
);

test("standalone web Hotel Rates receive the current actionable external provider", () => {
  assert.match(client, /const standaloneProviderOffers: HotelDetailsProviderOffer\[\]/);
  assert.match(client, /providerName: offer\.bookingProviderName/);
  assert.match(client, /providerLogoUrl: offer\.providerLogoUrl/);
  assert.match(client, /nightlyPrice: nightly\.formatted/);
  assert.match(client, /totalPrice: format\(price\.totalPrice\)\.formatted/);
  assert.match(client, /kind: "provider-handoff"/);
  assert.match(client, /providerOfferId: offer\.id/);
  assert.match(client, /providerOffers=\{standaloneProviderOffers\}/);
  assert.match(client, /onProviderOfferHandoff=/);
  assert.match(client, /await runProviderRedirect\(targetWindow, providerOfferId\)/);
  assert.match(client, /id: offerId/);
});

test("standalone provider handoff remains server-authoritative", () => {
  assert.match(client, /fetch\("\/api\/redirect"/);
  assert.match(client, /type: "hotel"/);
  assert.match(client, /sourcePage: "hotel_details"/);
  assert.match(
    client,
    /if \(targetWindow && !targetWindow\.closed\) \{[\s\S]*?targetWindow\.location\.replace\(data\.url\);[\s\S]*?setRedirecting\(false\);[\s\S]*?\} else \{[\s\S]*?window\.location\.href = data\.url;[\s\S]*?\}/,
  );
  const offerBlock = client.slice(
    client.indexOf("const standaloneProviderOffers"),
    client.indexOf("const guidedSelection"),
  );
  assert.doesNotMatch(offerBlock, /bookingUrl|partnerRedirectUrl|sourceUrl/);
});

test("Hotel selection defaults to the first actionable rate and preserves later user selection", () => {
  assert.match(
    continuation,
    /if \(selectedOfferId && actionableOffers\.some\(\(offer\) => offer\.id === selectedOfferId\)\) return selectedOfferId;/,
  );
  assert.match(continuation, /return actionableOffers\[0\]\?\.id \?\? null;/);
  assert.match(details, /mobile \? <MobileHotelDetails/);
  assert.match(mobileDetails, /props\.roomChoices\.length \? \[\{/);
  assert.match(mobileDetails, /offers\.find\(offer => offer\.id === selectedId\) \?\? offers\[0\]/);
});

test("mobile Hotel inline rate actions target their own provider rather than an obsolete booking dock", () => {
  assert.match(mobileDetails, /offers\.map\(offer => <MobileProviderOffer/);
  assert.match(mobileDetails, /selected=\{selected\?\.id === offer\.id\}/);
  assert.match(mobileDetails, /pendingOfferId=\{pending \? selected\?\.id \?\? null : null\}/);
  assert.match(mobileDetails, /offers\.find\(candidate => candidate\.id === offerId\)/);
  assert.match(mobileDetails, /if \(nextOffer\) void viewDeal\(nextOffer\)/);
  assert.match(mobileDetails, /offer\.action\.kind === "internal-room-flow"[\s\S]*setOverlay\("rooms"\)/);
  assert.match(providerCard, /View deal with \$\{offer\.providerName\}/);
  assert.match(providerCard, /disabled=\{!selectable \|\| pendingOfferId !== null \|\| !onContinue\}/);
});

test("changing the selected Hotel rate clears stale provider handoff feedback", () => {
  assert.match(
    mobileDetails,
    /function selectProviderOffer\(offerId: string\) \{[\s\S]*?setHandoffError\(""\);[\s\S]*?setSelectedId\(offerId\);[\s\S]*?\}/,
  );
  assert.match(mobileDetails, /onSelect=\{selectProviderOffer\}/);
  const start = mobileDetails.indexOf("function selectProviderOffer(");
  const end = mobileDetails.indexOf("\n  function ", start + 1);
  assert.ok(start >= 0 && end > start);
  const handler = mobileDetails.slice(start, end).replace("(offerId: string)", "(offerId)");
  const changes: unknown[] = [];
  const createSelectionHandler = new Function("offers", "selected", "journeyEvents", "props", "setHandoffError", "setSelectedId",
    `${handler} return selectProviderOffer;`);
  const select = (rateDisclosureContext: { key: string; selectionId: string } | null) => createSelectionHandler(
    [{ id: "next-provider", providerName: "Next provider", action: { kind: "provider-handoff", providerOfferId: "offer-id" } }],
    { id: "initial-provider" }, { offerSelected: (...args: unknown[]) => changes.push(args) },
    { hotelResultId: "details-result-id", rateDisclosureContext },
    (value: string) => changes.push(value), (value: string) => changes.push(value),
  ) as (offerId: string) => void;
  select({ key: "committed-stay", selectionId: "selected-result-id" })("next-provider");
  assert.deepEqual(changes, [
    ["hotel", "selected-result-id", "Next provider", undefined, "offer-id"], "", "next-provider",
  ]);
  changes.length = 0;
  select(null)("next-provider");
  assert.deepEqual(changes, ["", "next-provider"]);
});

test("web Hotel provider action stays live-price gated and server-authoritative", () => {
  assert.match(client, /const providerEnabled = canUseHotelDetailsProviderLink\(hotel\)/);
  assert.match(
    client,
    /if \(!price \|\| !canUseHotelDetailsProviderLink\(offer\)/,
  );
  assert.match(client, /fetch\("\/api\/redirect"/);
  assert.match(
    client,
    /if \(targetWindow && !targetWindow\.closed\) \{[\s\S]*?targetWindow\.location\.replace\(data\.url\);[\s\S]*?setRedirecting\(false\);[\s\S]*?\} else \{[\s\S]*?window\.location\.href = data\.url;[\s\S]*?\}/,
  );
});

test("mobile Hotel inline rate actions fit narrow phones and content respects the safe area", () => {
  assert.match(providerCard, /grid-cols-\[max-content_max-content_max-content\]/);
  assert.match(providerCard, /justify-between gap-x-1/);
  assert.match(providerCard, /max-\[349px\]:px-2/);
  assert.match(providerCard, /min-h-8 items-center justify-center justify-self-end whitespace-nowrap/);
  assert.match(providerCard, /max-\[349px\]:text-\[13px\]/);
  assert.match(providerCard, /text-\[16px\] font-semibold leading-5/);
  assert.match(providerCard, /onContinue\?\.\(offer\.id, event\.currentTarget\)/);
  assert.match(mobileStyles, /padding-bottom: max\(16px, env\(safe-area-inset-bottom\)\)/);
});

test("Hotel Details loading dock uses the same narrow-phone geometry", () => {
  assert.match(loading, /data-hotel-loading-mobile-dock/);
  assert.match(loading, /grid-cols-\[minmax\(0,1fr\)_minmax\(124px,42%\)\]/);
  assert.match(loading, /min-\[390px\]:grid-cols-\[minmax\(0,1fr\)_minmax\(140px,0\.82fr\)\]/);
  assert.match(loading, /env\(safe-area-inset-bottom\)/);
});


test("mobile web external Hotel View deal reserves a new tab before the async redirect", () => {
  assert.match(mobileDetails, /window\.open\("about:blank", "_blank"\)/);
  assert.match(mobileDetails, /providerWindow\.opener = null/);
  assert.match(
    mobileDetails,
    /onProviderOfferHandoff\?\.\(offer\.action\.providerOfferId, providerWindow\)/,
  );
  assert.match(mobileDetails, /providerWindow && !providerWindow\.closed/);
  assert.match(mobileDetails, /providerWindow\.close\(\)/);
  assert.doesNotMatch(
    mobileDetails.slice(
      mobileDetails.indexOf("async function viewDeal"),
      mobileDetails.indexOf("const facts"),
    ),
    /window\.location\.href/,
  );
});
