import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "playwright";
import { componentBundle, withComponentBrowser } from "@/test-support/componentBrowser";

const requestId = "3f9c2c09-c2b2-4bc4-b0bb-a89f02aac11b";
const confirmation = "a".repeat(64);
const replacementConfirmation = "b".repeat(64);
const detailsPath = "/hotels/details/fixture";
const detailsFolder = "src/components/results/hotelDetails";
const consentModule = "file:src/lib/analyticsConsentClient.ts";
const providerModule = "file:src/components/privacy/JourneyEventsProvider.tsx";

type RecordedRate = { eventId: string; requestId: string; offerId: string; sourcePage: string; panels: { text: string; visible: boolean }[] };
type FixtureWindow = Window & { rateFixture: {
  events: RecordedRate[];
  tap: (...offerIds: string[]) => void;
  pausePresentation: () => void;
  releasePresentation: () => void;
  setPageVisible: (visible: boolean) => void;
  removeRate: (id: string) => void;
  refreshUnchangedRates: () => void;
  changeRateFacts: (id: string) => void;
  changeDetail: () => void;
  confirm: (account: string, proof: string) => void;
  refuse: () => void;
  changeAccount: (account: string) => void;
  openSearchResult: () => void;
  expireSearch: () => void;
} };

let browserBundle: string | undefined;
function disclosureBundle() {
  return browserBundle ??= componentBundle({
    details: `${detailsFolder}/StandaloneHotelDetails.tsx`,
    [providerModule]: providerModule.slice(5),
    [consentModule]: consentModule.slice(5),
  }, {
    "next/image": 'module.exports={__esModule:true,default:()=>null};',
    "next-auth/react": 'exports.useSession=()=>window.fixtureSession;',
    "next/navigation": 'exports.useRouter=()=>({replace:()=>undefined});exports.useSearchParams=()=>new URLSearchParams(location.search);exports.usePathname=()=>location.pathname;',
    "lucide-react": 'const React=require("react");module.exports=new Proxy({}, {get:()=>props=>React.createElement("svg",{"aria-hidden":true,width:props.size||18,height:props.size||18})});',
    "./HotelDetailsGallery": "exports.HotelDetailsGallery=()=>null;",
    "./DesktopHotelStayEditor": "exports.DesktopHotelStayEditor=()=>null;",
    "./MobileHotelStayEditor": "exports.MobileHotelStayEditor=()=>null;",
    "./HotelLocationSection": "exports.HotelLocationSection=()=>null;",
    "./HotelReviewsSection": "exports.HotelReviewsSection=()=>null;",
    "./RelatedHotelsSection": "exports.RelatedHotelsSection=()=>null;",
    "../HotelAmenityList": "exports.HotelAmenityList=()=>null;",
    "../HotelPriceAlertControl": "exports.HotelPriceAlertControl=()=>null;",
  });
}

async function withRateBrowser(width: number, run: (page: Page) => Promise<void>) {
  const setup = `
    const React = require('react');
    const {createRoot} = require('react-dom/client');
    const {flushSync} = require('react-dom');
    const {StandaloneHotelDetails} = require('details');
    const {JourneyEventsProvider, useJourneyEvents} = require(${JSON.stringify(providerModule)});
    const consent = require(${JSON.stringify(consentModule)});
    history.replaceState(null, '', ${JSON.stringify(detailsPath)});
    let fixtureId = 0;
    crypto.randomUUID = () => '237c3a3d-7fac-4a58-9221-' + String(++fixtureId).padStart(12, '0');
    let now = 1_800_000_000_000;
    Date.now = () => now;
    let pageVisibility = 'visible';
    Object.defineProperty(document, 'visibilityState', {configurable:true, get:() => pageVisibility});
    window.fixtureSession = {status:'unauthenticated', data:null};
    const events = [];
    window.fetch = async (resource, init) => {
      const body = JSON.parse(init.body);
      if (resource === '/api/journey/events' && body.type === 'RATE_DETAILS_OPENED') {
        const panels = Array.from(document.querySelectorAll('[role="dialog"][aria-label="Rate details"]'), panel => ({
          visible: panel.getClientRects().length > 0 && getComputedStyle(panel).visibility === 'visible', text: panel.textContent,
        }));
        events.push({...body, panels});
      }
      return Response.json({accepted:true});
    };
    const realRaf = requestAnimationFrame.bind(window), realCancel = cancelAnimationFrame.bind(window);
    let pause = false, frameId = 0;
    const frames = new Map();
    window.requestAnimationFrame = callback => {
      if (!pause) return realRaf(callback);
      frames.set(--frameId, callback);
      return frameId;
    };
    window.cancelAnimationFrame = id => id < 0 ? frames.delete(id) : realCancel(id);
    const makeOffer = id => ({ id, providerName:'Provider ' + id, roomName:'Room ' + id,
      nightlyPrice:'$120', totalPrice:'$240', action:{kind:'provider-handoff', providerOfferId:'offer-' + id} });
    let offers = ['A','B'].map(makeOffer);
    let detailContext = {key:'hotel-1:stay', selectionId:'hotel-1'};
    let journeyEvents;
    const root = createRoot(document.getElementById('root'));
    function FixtureDetails() {
      journeyEvents = useJourneyEvents();
      return React.createElement(StandaloneHotelDetails, {
        hotelResultId:'supplier-result-1', hotelName:'Fixture Hotel', rateDisclosureContext:detailContext,
        starRating:null, locationParts:[], propertyDetails:null, reviewScore:'', reviewCountText:'', relatedHotels:[], amenityItems:[],
        isSaved:false, savedHotelLabel:'Save', saveText:'Save', onSave:()=>undefined, resultsHref:'/hotels/results', staySummary:null,
        totalDisplayPrice:null, nightlyDisplayPrice:null, perNightText:'Per night', roomChoices:[],
        galleryProps:{usableIndices:[],activeIndex:0,displayCandidates:[],imageUnavailableText:'No photos'},
        providerOffers:offers, onProviderOfferHandoff:async()=>undefined,
        labels:{priceUnavailable:'Price unavailable',viewDeal:'View deal',continueBooking:'Continue',share:'Share',backToResults:'Back'},
      });
    }
    function redraw() {
      flushSync(() => root.render(React.createElement(JourneyEventsProvider, null, React.createElement(FixtureDetails))));
    }
    window.rateFixture = {
      events,
      tap(...offerIds) {
        flushSync(() => { for (const id of offerIds) document.querySelector('button[aria-label="Rate details for Room ' + id + '"]').click(); });
      },
      pausePresentation() { pause = true; },
      releasePresentation() {
        pause = false;
        const pending = [...frames.values()];
        frames.clear();
        for (const callback of pending) callback(performance.now());
      },
      setPageVisible(visible) {
        pageVisibility = visible ? 'visible' : 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
      },
      removeRate(id) { offers = offers.filter(offer => offer.id !== id); redraw(); },
      refreshUnchangedRates() { offers = offers.map(offer => ({...offer, action:{...offer.action}})); redraw(); },
      changeRateFacts(id) {
        offers = offers.map(offer => offer.id === id ? {...offer, totalPrice:'$250', cancellationLabel:'Revised terms'} : offer);
        redraw();
      },
      changeDetail() { detailContext = {...detailContext, key:detailContext.key + ':replaced'}; redraw(); },
      confirm(account, proof) {
        flushSync(() => {
          if (account === 'guest') localStorage.setItem(consent.analyticsConsentStorageKey, 'granted');
          else consent.setBrowserAccountAnalyticsChoice(account, 'granted');
          window.dispatchEvent(new CustomEvent(consent.analyticsConsentChangedEvent, {detail:{confirmed:true, accountKey:account, proof}}));
        });
      },
      refuse() {
        localStorage.setItem(consent.analyticsConsentStorageKey, 'declined');
        window.dispatchEvent(new CustomEvent(consent.analyticsConsentChangedEvent));
      },
      changeAccount(account) {
        window.fixtureSession = {status:'authenticated', data:{user:{id:account,status:'ACTIVE',emailVerified:true,accountSessionId:'fixture-session'}}};
        redraw();
      },
      openSearchResult() {
        const id = detailContext.selectionId;
        const expectedRequest = ${JSON.stringify(requestId)};
        history.pushState(null, '', '/hotels/results');
        const destination = journeyEvents.detailsOpeningHref('hotel', id, expectedRequest, ${JSON.stringify(detailsPath)});
        history.pushState(null, '', destination);
        journeyEvents.commitDetailsOpening('hotel', id);
        if (journeyEvents.interactionRequestId('hotel', id) !== expectedRequest) {
          throw new Error('The fixture could not commit its eligible Hotel result opening');
        }
      },
      expireSearch() { now += 30 * 60_000; },
    };
    redraw();
    window.rateFixture.confirm('guest', ${JSON.stringify(confirmation)});
    window.rateFixture.openSearchResult();
  `;
  await withComponentBrowser(disclosureBundle(), setup, async page => {
    page.setDefaultTimeout(8_000);
    await run(page);
  }, width);
}

const rateDialog = (page: Page) => page.getByRole("dialog", { name: "Rate details", exact: true });
const recorded = (page: Page) => page.evaluate(() => (window as unknown as FixtureWindow).rateFixture.events);
async function waitForRecords(page: Page, count: number) {
  await page.waitForFunction(expected => (window as unknown as FixtureWindow).rateFixture.events.length === expected, count);
}
async function settlePresentation(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

for (const width of [390, 1280]) {
  test(`mounted Hotel rate disclosure emits only the visible batched selection and permits reopening at ${width}px`, async () => {
    await withRateBrowser(width, async page => {
      await page.getByRole("button", { name: "Rate details for Room A" }).waitFor();
      await page.evaluate(() => {
        const fixture = (window as unknown as FixtureWindow).rateFixture;
        fixture.pausePresentation();
        fixture.tap("A", "A");
      });
      assert.equal((await recorded(page)).length, 0);
      await page.evaluate(() => (window as unknown as FixtureWindow).rateFixture.releasePresentation());
      await waitForRecords(page, 1);
      await settlePresentation(page);
      assert.deepEqual((await recorded(page)).map(event => event.offerId), ["offer-A"]);
      await rateDialog(page).getByRole("button", { name: "Close Rate details" }).click();

      await page.evaluate(() => {
        const fixture = (window as unknown as FixtureWindow).rateFixture;
        fixture.pausePresentation();
        fixture.tap("A", "B");
        fixture.refreshUnchangedRates();
      });
      assert.equal((await recorded(page)).length, 1);
      await page.evaluate(() => (window as unknown as FixtureWindow).rateFixture.releasePresentation());
      await waitForRecords(page, 2);
      const [, first] = await recorded(page);
      assert.equal(first.requestId, requestId);
      assert.equal(first.sourcePage, "/hotels/details");
      assert.equal(first.offerId, "offer-B");
      assert.equal(first.panels.length, 1);
      assert.equal(first.panels[0].visible, true);
      assert.match(first.panels[0].text, /Room B/);

      await rateDialog(page).getByRole("button", { name: "Close Rate details" }).click();
      await rateDialog(page).waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Rate details for Room B" }).click();
      await waitForRecords(page, 3);
      const [, , second] = await recorded(page);
      assert.equal(second.offerId, "offer-B");
      assert.notEqual(second.eventId, first.eventId);
    });
  });
}

test("a pending disclosure is discarded on dismissal, hidden page, layout, anchor, rate or Hotel changes", async () => {
  await withRateBrowser(1280, async page => {
    await page.evaluate(() => {
      const fixture = (window as unknown as FixtureWindow).rateFixture;
      fixture.pausePresentation();
      fixture.tap("A");
    });
    await rateDialog(page).waitFor();
    await page.keyboard.press("Escape");
    await page.evaluate(() => (window as unknown as FixtureWindow).rateFixture.releasePresentation());
    await rateDialog(page).waitFor({ state: "hidden" });
    await settlePresentation(page);
    assert.equal((await recorded(page)).length, 0);

    await page.evaluate(() => {
      const fixture = (window as unknown as FixtureWindow).rateFixture;
      fixture.pausePresentation();
      fixture.tap("B");
      window.history.replaceState(null, "", "/hotels/details/other?checkOut=2027-01-03");
      fixture.releasePresentation();
    });
    await rateDialog(page).waitFor({ state: "hidden" });
    await settlePresentation(page);
    assert.equal((await recorded(page)).length, 0);
    await page.evaluate(() => (window as unknown as FixtureWindow).rateFixture.openSearchResult());

    await page.evaluate(() => {
      const fixture = (window as unknown as FixtureWindow).rateFixture;
      fixture.pausePresentation();
      fixture.tap("B");
      fixture.changeRateFacts("B");
      fixture.releasePresentation();
    });
    await rateDialog(page).waitFor({ state: "hidden" });
    await settlePresentation(page);
    assert.equal((await recorded(page)).length, 0);

    await page.evaluate(() => {
      const fixture = (window as unknown as FixtureWindow).rateFixture;
      fixture.pausePresentation();
      fixture.tap("A");
      fixture.setPageVisible(false);
      fixture.releasePresentation();
      fixture.setPageVisible(true);
    });
    await rateDialog(page).waitFor();
    await settlePresentation(page);
    assert.equal((await recorded(page)).length, 0);
    await rateDialog(page).getByRole("button", { name: "Close Rate details" }).click();

    await page.evaluate(() => {
      const fixture = (window as unknown as FixtureWindow).rateFixture;
      fixture.pausePresentation();
      fixture.tap("A");
    });
    await page.setViewportSize({ width: 390, height: 900 });
    await page.locator("[data-mobile-hotel-details]").waitFor();
    await page.evaluate(() => (window as unknown as FixtureWindow).rateFixture.releasePresentation());
    await settlePresentation(page);
    assert.equal((await recorded(page)).length, 0);

    await page.evaluate(() => {
      const fixture = (window as unknown as FixtureWindow).rateFixture;
      fixture.pausePresentation();
      fixture.tap("A");
      fixture.removeRate("A");
      fixture.releasePresentation();
    });
    await rateDialog(page).waitFor({ state: "hidden" });
    await settlePresentation(page);
    assert.equal((await recorded(page)).length, 0);

    await page.evaluate(() => {
      const fixture = (window as unknown as FixtureWindow).rateFixture;
      fixture.pausePresentation();
      fixture.tap("B");
      fixture.changeDetail();
      fixture.releasePresentation();
    });
    await rateDialog(page).waitFor({ state: "hidden" });
    await settlePresentation(page);
    assert.equal((await recorded(page)).length, 0);
  });
});

test("a visible rate does not reuse an expired search or replay after refusal, regrant or account switch", async () => {
  await withRateBrowser(390, async page => {
    await page.evaluate(() => {
      const fixture = (window as unknown as FixtureWindow).rateFixture;
      fixture.pausePresentation();
      fixture.tap("A");
      fixture.expireSearch();
      fixture.releasePresentation();
    });
    await rateDialog(page).waitFor();
    await settlePresentation(page);
    assert.equal((await recorded(page)).length, 0);
    await rateDialog(page).getByRole("button", { name: "Close Rate details" }).click();

    await page.evaluate(proof => {
      const fixture = (window as unknown as FixtureWindow).rateFixture;
      fixture.pausePresentation();
      fixture.refuse();
      fixture.tap("A");
      fixture.confirm("guest", proof);
      fixture.openSearchResult();
      fixture.releasePresentation();
    }, confirmation);
    await rateDialog(page).waitFor();
    await settlePresentation(page);
    assert.equal((await recorded(page)).length, 0);
    await rateDialog(page).getByRole("button", { name: "Close Rate details" }).click();

    await page.evaluate(proof => {
      const fixture = (window as unknown as FixtureWindow).rateFixture;
      fixture.openSearchResult();
      fixture.pausePresentation();
      fixture.tap("A");
      fixture.refuse();
      fixture.confirm("guest", proof);
      fixture.releasePresentation();
    }, replacementConfirmation);
    await rateDialog(page).waitFor();
    await settlePresentation(page);
    assert.equal((await recorded(page)).length, 0);
    await rateDialog(page).getByRole("button", { name: "Close Rate details" }).click();

    await page.evaluate(() => {
      const fixture = (window as unknown as FixtureWindow).rateFixture;
      fixture.openSearchResult();
      fixture.pausePresentation();
      fixture.tap("A");
      fixture.changeAccount("fixture-account");
    });
    await page.evaluate(proof => {
      const fixture = (window as unknown as FixtureWindow).rateFixture;
      fixture.confirm("fixture-account", proof);
      fixture.openSearchResult();
      fixture.releasePresentation();
    }, confirmation);
    await rateDialog(page).waitFor();
    await settlePresentation(page);
    assert.equal((await recorded(page)).length, 0);
    await rateDialog(page).getByRole("button", { name: "Close Rate details" }).click();
    await page.getByRole("button", { name: "Rate details for Room A" }).click();
    await waitForRecords(page, 1);
    assert.equal((await recorded(page))[0].offerId, "offer-A");
  });
});
