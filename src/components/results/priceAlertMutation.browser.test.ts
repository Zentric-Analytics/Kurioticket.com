import assert from "node:assert/strict";
import test from "node:test";
import { expect } from "@playwright/test";
import { componentBundle, withComponentBrowser } from "../../test-support/componentBrowser";

const requestId = "2964d423-47b2-4d03-9c7d-5833af162f86";
const receipt = "c9f16abf-e168-4ef1-a76a-33c094dd45c7";
const accountSession = "fixture-account-session";
const confirmation = "a".repeat(64);

const bundle = () => componentBundle({
  flight: "src/components/results/FlightPriceAlertControl.tsx",
  hotel: "src/components/results/HotelPriceAlertControl.tsx",
  car: "src/components/results/CarPriceAlertControl.tsx",
}, {
  "next-auth/react": `exports.useSession=()=>({status:'authenticated',data:{user:{id:'fixture-account',accountSessionId:${JSON.stringify(accountSession)}}}});`,
  "lucide-react": "const React=require('react');module.exports=new Proxy({}, {get:()=>props=>React.createElement('svg',{'aria-hidden':true,width:props.size||24,height:props.size||24})});",
  "@/components/layout/LocaleProvider": "const t={};exports.useLocale=()=>({t});",
  "@/components/region/RegionProvider": "const selectedOption={currency:'USD'};exports.useRegion=()=>({selectedOption});",
  "@/components/currency/CurrencyRatesProvider": "const rates={USD:1};exports.useCurrencyRates=()=>({rates,isFallback:false});",
  "@/components/privacy/JourneyEventsProvider": "exports.useJourneyEvents=()=>({interactionRequestId:(_product,id)=>id==='original-hotel-selection'?window.fixtureReference:null});",
});

type Product = "flight" | "hotel" | "car";
type Activity = { action: string; resultId: string; requestId: string; eventId: string; mutationReceipt: string; proof: string };
type Write = { method: string; body: { status?: string; journeyRequestId?: string }; search: string | null; result: string | null; session: string | null; command: string | null };
type Fixture = {
  fixtureActivity: Activity[];
  fixtureWrites: Write[];
  fixtureRevoke: () => void;
  fixtureHold: boolean;
  fixtureRelease: (() => void) | null;
  fixtureDuplicate: boolean;
};

const mount = (product: Product, eligible = true) => `
  window.fixtureReference=${eligible ? JSON.stringify(requestId) : "null"};
  window.fixtureWrites=[]; window.fixtureActivity=[]; window.fixtureHold=false;
  window.fixtureRelease=null; window.fixtureDuplicate=false;
  const analytics=require('file:src/lib/analyticsConsentClient.ts');
  analytics.setBrowserAnalyticsAccount('fixture-account');
  analytics.setBrowserAccountAnalyticsChoice('fixture-account','granted');
  analytics.setBrowserAnalyticsConfirmation('fixture-account',true,${JSON.stringify(confirmation)});
  window.fixtureRevoke=()=>analytics.setBrowserAccountAnalyticsChoice('fixture-account','declined');
  let sequence=0, alert;
  Object.defineProperty(window.crypto,'randomUUID',{configurable:true,value:()=> '00000000-0000-4000-8000-'+String(++sequence).padStart(12,'0')});
  window.fetch=async(url,init={})=>{
    const headers=new Headers(init.headers);
    if(url==='/api/activity/price-alerts'){
      window.fixtureActivity.push({...JSON.parse(init.body),proof:headers.get('x-kt-analytics-context')});
      return new Promise(()=>{});
    }
    const method=init.method||'GET';
    if(url==='/api/price-alerts'&&method==='GET')return Response.json({alerts:alert?[alert]:[]});
    if(url!=='/api/price-alerts'&&url!=='/api/price-alerts/fixture-alert')throw Error('Unexpected request '+url);
    const body=JSON.parse(init.body);
    window.fixtureWrites.push({method,body,search:headers.get('x-kurioticket-price-alert-mutation-search'),result:headers.get('x-kurioticket-price-alert-mutation-result'),session:headers.get('x-kurioticket-price-alert-mutation-session'),command:headers.get('x-kurioticket-price-alert-mutation')});
    if(method==='POST'){
      alert={mode:'TARGET',...body,id:'fixture-alert',status:window.fixtureDuplicate?'PAUSED':'ACTIVE'};
      if(window.fixtureDuplicate){window.fixtureDuplicate=false;return Response.json({alert,duplicate:true},{status:409});}
    }else alert={...alert,status:body.status};
    const acknowledge=()=>Response.json({alert,mutationReceipt:${JSON.stringify(receipt)}},{status:method==='POST'?201:200});
    if(window.fixtureHold){window.fixtureHold=false;return new Promise(resolve=>{window.fixtureRelease=()=>resolve(acknowledge());});}
    return acknowledge();
  };
  const React=require('react'),{createRoot}=require('react-dom/client');
  const {FlightPriceAlertControl}=require('flight'),{HotelPriceAlertControl}=require('hotel'),{CarPriceAlertControl}=require('car');
  const portal=document.createElement('div');document.body.append(portal);
  const flight={id:'flight-output',price:480,currency:'USD',provider:'Fixture air'};
  const hotel={id:'hotel-output',name:'Fixture Hotel',pricePerNight:160,totalPrice:480,currency:'USD'};
  const offer={id:'offer-output',bookingProviderName:'Fixture Rental',rentalCompanyName:'Fixture Rental',totalPrice:480,currency:'USD'};
  const flightSearch={origin:'BOS',destination:'LAX',departureDate:'2027-04-01',tripType:'one-way',adults:1,children:0,infants:0,cabinClass:'economy',currency:'USD'};
  const hotelSearch={destination:'Boston',checkIn:'2027-04-01',checkOut:'2027-04-04',guests:2,rooms:1};
  const carSearch={pickupLocation:'Boston',dropoffLocation:'Boston',pickupDate:'2027-04-01',dropoffDate:'2027-04-04',pickupTime:'10:00',dropoffTime:'10:00',driverAge:'30'};
  const product=${JSON.stringify(product)};
  const node=product==='flight'?React.createElement(FlightPriceAlertControl,{query:flightSearch,results:[flight],desktopPortalTarget:portal,searchRequestId:window.fixtureReference}):
    product==='hotel'?React.createElement(HotelPriceAlertControl,{search:hotelSearch,hotel,selectionId:'original-hotel-selection'}):
    React.createElement(CarPriceAlertControl,{search:carSearch,car:{id:'car-output'},offer,requestId:window.fixtureReference});
  createRoot(document.getElementById('root')).render(node);
`;

const activities = (page: import("playwright").Page) => page.evaluate(() => (window as unknown as Fixture).fixtureActivity);
const writes = (page: import("playwright").Page) => page.evaluate(() => (window as unknown as Fixture).fixtureWrites);

for (const product of ["flight", "hotel", "car"] as const) for (const width of [390, 1280]) {
  test(`${product} alert reports acknowledged create, pause and resume with the exact search scope at ${width}px`, async () => {
    await withComponentBrowser(bundle(), mount(product), async page => {
      const switches = page.locator("button[role=switch]");
      const toggle = product === "flight" && width >= 1024 ? page.locator("[data-flight-price-alert-sidebar] button[role=switch]")
        : product === "hotel" && width >= 1024 ? switches.last() : switches.first();
      const activate = async () => {
        await toggle.click();
        if (product !== "car") await page.getByRole("button", { name: product === "flight" ? "Save price alert" : "Create alert" }).click();
        await expect(toggle).toHaveAttribute("aria-checked", "true");
      };
      await activate();
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-checked", "false");
      await activate();
      await expect.poll(async () => (await activities(page)).length).toBe(3);
      const events = await activities(page);
      assert.deepEqual(events.map(event => event.action), ["price_alert_created", "price_alert_paused", "price_alert_reactivated"]);
      assert.ok(events.every(event => event.requestId === requestId && event.resultId === `${product}-output`
        && event.mutationReceipt === receipt && event.proof === confirmation));
      assert.equal(new Set(events.map(event => event.eventId)).size, 3);
      const submit = await writes(page);
      assert.deepEqual(submit.map(event => event.method), ["POST", "PATCH", "PATCH"]);
      assert.deepEqual(submit.slice(1).map(event => event.body), [{ status: "PAUSED" }, { status: "ACTIVE" }]);
      assert.ok(submit.every(event => event.search === requestId && event.result === `${product}-output`
        && event.session === accountSession && event.body.journeyRequestId === undefined));
    }, width);
  });
}

test("a Car duplicate only reports its confirmed resume and revoked consent after a tap is never replayed", async () => {
  await withComponentBrowser(bundle(), mount("car"), async page => {
    const toggle = page.getByRole("switch");
    await page.evaluate(() => { (window as unknown as Fixture).fixtureDuplicate = true; });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect.poll(async () => (await activities(page)).length).toBe(1);
    assert.equal((await activities(page))[0].action, "price_alert_reactivated");
    assert.deepEqual((await writes(page)).map(event => event.method), ["POST", "PATCH"]);
    await page.evaluate(() => { (window as unknown as Fixture).fixtureHold = true; });
    await toggle.click();
    await expect.poll(() => page.evaluate(() => Boolean((window as unknown as Fixture).fixtureRelease))).toBe(true);
    await page.evaluate(() => {
      const fixture = window as unknown as Fixture;
      fixture.fixtureRevoke();
      fixture.fixtureRelease!();
    });
    await expect(toggle).toHaveAttribute("aria-busy", "false");
    assert.equal((await activities(page)).length, 1);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-busy", "false");
    const last = (await writes(page)).at(-1);
    assert.equal(last?.search, null);
    assert.equal(last?.result, null);
    assert.equal((await activities(page)).length, 1);
  });
});
