import assert from "node:assert/strict";
import test from "node:test";
import { expect } from "@playwright/test";
import type { Page } from "playwright";
import { componentBundle, withComponentBrowser } from "@/test-support/componentBrowser";

const requestId = "3f9c2c09-c2b2-4bc4-b0bb-a89f02aac11b";
const replacementRequestId = "d425eef9-263a-4c89-9fe9-f61ae2f356a8";
const consentProof = "a".repeat(64);
const providerUrl = "https://affiliates.kayak.com/sandbox-clickout";
const operationalProof = "fixture-operational-proof";
const journeyModule = "file:src/components/privacy/JourneyEventsProvider.tsx";
const consentModule = "file:src/lib/analyticsConsentClient.ts";

type Change = "grant" | "refuse" | "regrant" | "switch-account" | "change-search" | "no-search" | "restore-search" | "refresh-rate" | "change-result" | "change-rate" | "change-route" | "hide-page" | "hide-dialog";
type RateView = { requestId: string; offerId: string; sourcePage: string; eventId: string; open: boolean; display: string; proof: string };
type Handoff = { resultId: string; offerId: string; requestId: string; correlationProof: string };
type Fixture = Window & { carRates: {
  views: RateView[];
  handoffs: Handoff[];
  change: (change: Change) => void;
  tap: (offers: string[], change?: Change) => void;
  restoreVisibility: () => void;
} };

let bundle: string | undefined;
function rateBundle() {
  return bundle ??= componentBundle({
    picker: "src/components/results/CarDealPicker.tsx",
    [journeyModule]: journeyModule.slice(5),
    [consentModule]: consentModule.slice(5),
  }, {
    "next-auth/react": "exports.useSession=()=>window.fixtureSession;",
    "next/navigation": "exports.usePathname=()=>location.pathname;",
    "lucide-react": 'const React=require("react");module.exports=new Proxy({}, {get:()=>props=>React.createElement("svg",{"aria-hidden":true,width:props.size||18,height:props.size||18})});',
    "@/components/region/RegionProvider": "const selectedOption={currency:'USD'};exports.useRegion=()=>({selectedOption});",
    "@/components/currency/CurrencyRatesProvider": "const rates={USD:1};exports.useCurrencyRates=()=>({rates,isFallback:false});",
    "@/components/auth/OperationalHandoffProvider": `exports.useOperationalHandoff=()=>({prepare:()=>()=>({correlationProof:${JSON.stringify(operationalProof)}})});`,
    "@/components/results/CarPriceAlertControl": "exports.CarPriceAlertControl=()=>null;",
  });
}

function withCarRates(width: number, account: string, run: (page: Page) => Promise<void>) {
  const setup = `
    const React=require('react'), {createRoot}=require('react-dom/client'), {flushSync}=require('react-dom');
    const {JourneyEventsProvider}=require(${JSON.stringify(journeyModule)});
    const {CarDealPicker}=require('picker');
    const consent=require(${JSON.stringify(consentModule)});
    const originalRequestId=${JSON.stringify(requestId)};
    let account=${JSON.stringify(account)}, requestId=originalRequestId, resultId='car-fixture', rateLabel='Original agency A';
    let visibility='visible', eventSequence=0;
    Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>visibility});
    crypto.randomUUID=()=> '237c3a3d-7fac-4a58-9221-'+String(++eventSequence).padStart(12,'0');
    function updateSession() {
      window.fixtureSession=account==='guest'?{status:'unauthenticated',data:null}:
        {status:'authenticated',data:{user:{id:account,status:'ACTIVE',emailVerified:true,accountSessionId:account+'-session'}}};
    }
    updateSession();
    history.replaceState(null,'','/cars/results?selection=original');
    const views=[], handoffs=[];
    window.fetch=async(url,init)=>{
      const payload=JSON.parse(init.body);
      if(url==='/api/journey/events'&&payload.type==='RATE_DETAILS_OPENED'){
        const dialog=document.querySelector('[data-car-rate-dialog]');
        views.push({...payload,open:dialog.open,display:getComputedStyle(dialog).visibility,proof:new Headers(init.headers).get('x-kt-analytics-context')});
      }
      if(url==='/api/cars/handoff')handoffs.push(payload);
      return Response.json({accepted:true});
    };
    // Keep the actual provider CTA handler, but prevent the fixture from opening a new browser tab.
    document.addEventListener('click',event=>{if(event.target.closest('[data-car-rate-view-deal]'))event.preventDefault();},true);
    function choose(choice) {
      if(account==='guest'){
        localStorage.setItem(consent.analyticsConsentStorageKey,choice);
        window.dispatchEvent(new Event(consent.analyticsConsentChangedEvent));
      } else consent.setBrowserAccountAnalyticsChoice(account,choice);
      if(choice==='granted')window.dispatchEvent(new CustomEvent(consent.analyticsConsentChangedEvent,
        {detail:{confirmed:true,accountKey:account,proof:${JSON.stringify(consentProof)}}}));
    }
    function offer(key,pricePerDay,value) {
      return {id:'offer-'+key,bookingProviderName:'Fixture '+key,rentalCompanyName:'Fixture Rental',currency:'USD',pricePerDay,
        totalPrice:pricePerDay*2,payAtPickup:true,suppliedFacts:[{label:'Rental agency · Display name',value}],bookingUrl:${JSON.stringify(providerUrl)}};
    }
    const root=createRoot(document.getElementById('root'));
    function render() {
      const car={id:resultId,modelName:'Fixture Car',inventorySource:'kayak-sandbox',offers:[offer('A',150,rateLabel),offer('B',175,'Original agency B')]};
      root.render(React.createElement(JourneyEventsProvider,null,React.createElement(CarDealPicker,{car,search:{},requestId,
        compact:${width < 768},expanded:false,onExpandedChange:()=>undefined})));
    }
    function change(value) {
      switch(value){
        case 'grant': choose('granted'); break;
        case 'refuse': choose('declined'); break;
        case 'regrant': choose('declined'); choose('granted'); break;
        case 'switch-account': account='replacement-account'; updateSession(); render(); break;
        case 'change-search': requestId=${JSON.stringify(replacementRequestId)}; render(); break;
        case 'no-search': requestId=null; render(); break;
        case 'restore-search': requestId=originalRequestId; render(); break;
        case 'refresh-rate': render(); break;
        case 'change-result': resultId='replacement-car'; render(); break;
        case 'change-rate': rateLabel='Revised agency A'; render(); break;
        case 'change-route': history.replaceState(null,'','/cars/results?selection=replacement'); break;
        case 'hide-page': visibility='hidden'; document.dispatchEvent(new Event('visibilitychange')); break;
        case 'hide-dialog': document.querySelector('[data-car-rate-dialog]').style.visibility='hidden'; break;
      }
    }
    window.carRates={views,handoffs, change:(value)=>flushSync(()=>change(value)),
      tap(offers,value){flushSync(()=>{
        for(const key of offers)document.querySelector('[data-car-rate-info][aria-label^="Rate information for Fixture '+key+',"]').click();
        if(value)change(value);
      });},
      restoreVisibility(){visibility='visible';document.dispatchEvent(new Event('visibilitychange'));
        document.querySelector('[data-car-rate-dialog]').style.visibility='';}
    };
    flushSync(render);
  `;
  return withComponentBrowser(rateBundle(), setup, run, width);
}

const rateViews = (page: Page) => page.evaluate(() => (window as unknown as Fixture).carRates.views);
const rateDialog = (page: Page) => page.locator("dialog[data-car-rate-dialog]");

const change = (page: Page, change: Change) => page.evaluate(value => (window as unknown as Fixture).carRates.change(value), change);
const tap = (page: Page, offers: string[], change?: Change) => page.evaluate(
  ({ offers, change }) => (window as unknown as Fixture).carRates.tap(offers, change), { offers, change },
);

async function closeRate(page: Page) {
  await page.getByRole("button", { name: "Close rate details" }).click();
  await expect(rateDialog(page)).not.toHaveAttribute("open", "");
  await expect(rateDialog(page).getByRole("heading", { name: "Rate details", includeHidden: true })).toHaveCount(0);
}

for (const [width, account] of [[390, "guest"], [1280, "registered-account"]] as const) {
  test(`Car rate details never acquire consent after the tap at ${width}px`, async () => {
    await withCarRates(width, account, async page => {
      await change(page, "refuse");
      await tap(page, ["A"], "grant");
      await expect(rateDialog(page)).toBeVisible();
      assert.deepEqual(await rateViews(page), []);
      await closeRate(page);

      await tap(page, ["A", "A"]);
      const heading = rateDialog(page).getByRole("heading", { name: "Rate details" });
      await expect(heading).toBeFocused();
      let events = await rateViews(page);
      assert.deepEqual(events.map(event => [event.requestId, event.offerId, event.sourcePage, event.open, event.display, event.proof]),
        [[requestId, "offer-A", "/cars/results", true, "visible", consentProof]]);
      await closeRate(page);

      await tap(page, ["A"], "refresh-rate");
      await expect(heading).toBeFocused();
      await closeRate(page);

      await tap(page, ["A", "B"]);
      await expect(rateDialog(page)).toContainText("Booking provider · Fixture B");
      events = await rateViews(page);
      assert.deepEqual(events.map(event => event.offerId), ["offer-A", "offer-A", "offer-B"]);
      assert.equal(new Set(events.map(event => event.eventId)).size, 3);
      const provider = rateDialog(page).getByRole("link", { name: "View deal from Fixture B" });
      await expect(provider).toHaveAttribute("href", providerUrl);
      await provider.click();
      const handoffs = await page.evaluate(() => (window as unknown as Fixture).carRates.handoffs);
      assert.deepEqual(handoffs.map(handoff => [handoff.resultId, handoff.offerId, handoff.requestId, handoff.correlationProof]),
        [["car-fixture", "offer-B", requestId, operationalProof]]);
      assert.equal((await rateViews(page)).length, 3);
    });
  });
}

test("Car rate presentation discards absent, switched, refused or changed candidates without replay", async () => {
  await withCarRates(1280, "registered-account", async page => {
    await change(page, "grant");
    await change(page, "no-search");
    await tap(page, ["A"], "restore-search");
    await expect(rateDialog(page)).toBeVisible();
    assert.deepEqual(await rateViews(page), []);
    await closeRate(page);

    for (const interrupter of ["change-search", "change-result", "change-rate", "change-route", "regrant", "switch-account"] as const) {
      await tap(page, ["A"], interrupter);
      await expect(rateDialog(page), interrupter).toBeVisible();
      assert.deepEqual(await rateViews(page), [], interrupter);
      await closeRate(page);
      if (interrupter === "switch-account") await change(page, "grant");
    }

    await tap(page, ["A"]);
    await expect(rateDialog(page)).toContainText("Revised agency A");
    assert.deepEqual((await rateViews(page)).map(event => [event.requestId, event.offerId]), [[replacementRequestId, "offer-A"]]);
  });
});

test("Car rate observations require a visible committed dialogue and are never restored on reveal", async () => {
  await withCarRates(390, "guest", async page => {
    await change(page, "grant");
    for (const interrupter of ["hide-page", "hide-dialog"] as const) {
      await tap(page, ["A"], interrupter);
      await expect(rateDialog(page)).toHaveAttribute("open", "");
      assert.deepEqual(await rateViews(page), []);
      await page.evaluate(() => (window as unknown as Fixture).carRates.restoreVisibility());
      await expect(rateDialog(page)).toBeVisible();
      assert.deepEqual(await rateViews(page), []);
      await closeRate(page);
    }

    await tap(page, ["A"]);
    await expect(rateDialog(page)).toBeVisible();
    assert.deepEqual((await rateViews(page)).map(event => event.offerId), ["offer-A"]);
  });
});
