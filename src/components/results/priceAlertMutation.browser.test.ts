import assert from "node:assert/strict";
import test from "node:test";
import { expect } from "@playwright/test";
import { componentBundle, withComponentBrowser } from "../../test-support/componentBrowser";

const requestId = "2964d423-47b2-4d03-9c7d-5833af162f86";
const receipt = "c9f16abf-e168-4ef1-a76a-33c094dd45c7";
const accountSession = "fixture-account-session";
const confirmation = "a".repeat(64);
const hotelSearch = { destination: "Boston", checkIn: "2027-04-01", checkOut: "2027-04-04", guests: 4, rooms: 2, adults: 3, children: 1,
  petFriendly: true, roomComposition: [{ adults: 1, children: 1 }, { adults: 2, children: 0 }] };

let browserBundle: string | undefined;
const bundle = () => browserBundle ??= componentBundle({
  flight: "src/components/results/FlightPriceAlertControl.tsx",
  hotel: "src/app/hotels/details/[id]/page.tsx",
  car: "src/components/results/CarPriceAlertControl.tsx",
}, {
  "next/headers": "exports.cookies=async()=>({get:()=>undefined});",
  "next/image": "module.exports={__esModule:true,default:()=>null};",
  "next/navigation": "exports.useRouter=()=>({replace:()=>undefined});exports.useSearchParams=()=>new URLSearchParams(location.search);exports.usePathname=()=>location.pathname;",
  "next-auth/react": `exports.useSession=()=>({status:'authenticated',data:{user:{id:'fixture-account',accountSessionId:${JSON.stringify(accountSession)}}}});`,
  "lucide-react": "const React=require('react');module.exports=new Proxy({}, {get:()=>props=>React.createElement('svg',{'aria-hidden':true,width:props.size||24,height:props.size||24})});",
  "@/components/layout/AppHeader": "exports.AppHeader=()=>null;",
  "@/components/layout/Footer": "exports.Footer=()=>null;",
  "@/components/layout/LocaleProvider": "const t={};exports.useLocale=()=>({t,locale:'en'});",
  "@/components/region/RegionProvider": "const selectedOption={currency:'USD'};exports.useRegion=()=>({selectedOption});",
  "@/components/currency/CurrencyRatesProvider": "const rates={USD:1};exports.useCurrencyRates=()=>({rates,isFallback:false});",
  "@/components/privacy/JourneyEventsProvider": `exports.useJourneyEvents=()=>({
    interactionRequestId:(_product,id)=>id==='hotel-output'?window.fixtureReference:null,
    captureDetailsRequest:(_product,id)=>{
      const requestId=id==='hotel-output'?window.fixtureReference:null;
      return ()=>window.fixtureReference===requestId?requestId:null;
    },
  });`,
  "@/components/privacy/useObservedResultDetails": "exports.useObservedResultDetails=()=>undefined;",
  "@/components/auth/OperationalHandoffProvider": "exports.useOperationalHandoff=()=>({});",
  "@/components/results/useSavedHotel": "exports.useSavedHotel=()=>({isSaved:false,toggleSavedHotel:()=>undefined});",
  "./HotelDetailsGallery": "exports.HotelDetailsGallery=()=>null;",
  "./DesktopHotelStayEditor": "exports.DesktopHotelStayEditor=()=>null;",
  "./MobileHotelStayEditor": "exports.MobileHotelStayEditor=()=>null;",
  "./HotelLocationSection": "exports.HotelLocationSection=()=>null;",
  "./HotelReviewsSection": "exports.HotelReviewsSection=()=>null;",
  "./RelatedHotelsSection": "exports.RelatedHotelsSection=()=>null;",
});

type Product = "flight" | "hotel" | "car";
type Activity = { action: string; resultId: string; requestId: string; eventId: string; mutationReceipt: string; proof: string };
type Write = { method: string; body: { status?: string; journeyRequestId?: string; query?: Record<string, unknown> }; search: string | null; result: string | null; session: string | null; command: string | null };
type Fixture = {
  fixtureActivity: Activity[];
  fixtureWrites: Write[];
  fixtureRevoke: () => void;
  fixtureHold: boolean;
  fixtureRelease: (() => void) | null;
  fixtureDuplicate: boolean;
};

const mount = (product: Product, malformedHotelCriteria = false) => `
  window.fixtureReference=${JSON.stringify(requestId)};
  window.fixtureWrites=[]; window.fixtureActivity=[]; window.fixtureHold=false;
  window.fixtureRelease=null; window.fixtureDuplicate=false;
  const analytics=require('file:src/lib/analyticsConsentClient.ts');
  analytics.setBrowserAnalyticsAccount('fixture-account');
  analytics.setBrowserAccountAnalyticsChoice('fixture-account','granted');
  analytics.setBrowserAnalyticsConfirmation('fixture-account',true,${JSON.stringify(confirmation)});
  window.fixtureRevoke=()=>analytics.setBrowserAccountAnalyticsChoice('fixture-account','declined');
  let sequence=0, alert;
  const hotel={id:'hotel-output',name:'Fixture Hotel',location:'Boston',provider:'Fixture Booking',roomType:'Standard',cancellationInfo:'Free cancellation',rating:4,pricePerNight:160,totalPrice:480,currency:'USD',amenities:[],recommendationReasons:[],badges:[]};
  Object.defineProperty(window.crypto,'randomUUID',{configurable:true,value:()=> '00000000-0000-4000-8000-'+String(++sequence).padStart(12,'0')});
  window.fetch=async(url,init={})=>{
    if(url.startsWith('/api/hotels/details?'))return Response.json({hotel});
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
  const portal=document.createElement('div');document.body.append(portal);
  const flight={id:'flight-output',price:480,currency:'USD',provider:'Fixture air'};
  const offer={id:'offer-output',bookingProviderName:'Fixture Rental',rentalCompanyName:'Fixture Rental',totalPrice:480,currency:'USD'};
  const flightSearch={origin:'BOS',destination:'LAX',departureDate:'2027-04-01',tripType:'one-way',adults:1,children:0,infants:0,cabinClass:'economy',currency:'USD'};
  const carSearch={pickupLocation:'Boston',dropoffLocation:'Boston',pickupDate:'2027-04-01',dropoffDate:'2027-04-04',pickupTime:'10:00',dropoffTime:'10:00',driverAge:'30'};
  const product=${JSON.stringify(product)};
  const root=createRoot(document.getElementById('root'));
  if(product==='hotel'){
    const criteria=${JSON.stringify(hotelSearch)};
    const query=Object.fromEntries(Object.entries(criteria).map(([field,value])=>[field,typeof value==='object'?JSON.stringify(value):String(value)]));
    if(${malformedHotelCriteria})query.roomComposition='malformed';
    history.replaceState(null,'','/hotels/details/'+hotel.id+'?'+new URLSearchParams(query));
    require('hotel').default({params:Promise.resolve({id:hotel.id}),searchParams:Promise.resolve(query)}).then(node=>root.render(node));
  } else if(product==='flight'){
    root.render(React.createElement(require('flight').FlightPriceAlertControl,{query:flightSearch,results:[flight],desktopPortalTarget:portal,searchRequestId:window.fixtureReference}));
  } else {
    root.render(React.createElement(require('car').CarPriceAlertControl,{search:carSearch,car:{id:'car-output'},offer,requestId:window.fixtureReference}));
  }
`;

const activities = (page: import("playwright").Page) => page.evaluate(() => (window as unknown as Fixture).fixtureActivity);
const writes = (page: import("playwright").Page) => page.evaluate(() => (window as unknown as Fixture).fixtureWrites);

for (const product of ["flight", "hotel", "car"] as const) for (const width of [390, 1280]) {
  test(`${product} alert reports acknowledged create, pause and resume with the exact search scope at ${width}px`, async () => {
    await withComponentBrowser(bundle(), mount(product), async page => {
      if (product === "hotel" && width < 1024) await page.getByRole("tab", { name: "Overview" }).click();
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
      if (product === "hotel") assert.deepEqual(submit[0].body.query, { ...hotelSearch, hotelId: "hotel-output", hotelName: "Fixture Hotel" });
      assert.deepEqual(submit.slice(1).map(event => event.body), [{ status: "PAUSED" }, { status: "ACTIVE" }]);
      assert.ok(submit.every(event => event.search === requestId && event.result === `${product}-output`
        && event.session === accountSession && event.body.journeyRequestId === undefined));
    }, width);
  });
}

test("a malformed Hotel route selection never claims the remembered search", async () => {
  await withComponentBrowser(bundle(), mount("hotel", true), async page => {
    const toggle = page.locator("button[role=switch]").last();
    await toggle.click();
    await page.getByRole("button", { name: "Create alert" }).click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    const [created] = await writes(page);
    assert.equal(created.search, null);
    assert.equal(created.result, null);
    assert.equal(created.body.query?.roomComposition, undefined);
    assert.deepEqual(await activities(page), []);
  });
});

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
