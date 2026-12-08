import assert from "node:assert/strict";
import test from "node:test";
import { expect } from "@playwright/test";
import { componentBundle, withComponentBrowser } from "../../test-support/componentBrowser";

const requestId = "2964d423-47b2-4d03-9c7d-5833af162f86";
const saveReceipt = "c9f16abf-e168-4ef1-a76a-33c094dd45c7";
const removeReceipt = "36501f5f-254f-4ac5-96e2-e8a6d6a474df";

const bundle = () => componentBundle({
  hotel: "src/components/results/useSavedHotel.ts",
  car: "src/components/results/useSavedCar.ts",
}, {
  "next-auth/react": "exports.useSession=()=>({status:'authenticated',data:{user:{id:'fixture-account',email:'fixture@example.test',accountSessionId:'fixture-session'}}});",
});

const setup = (product: "hotel" | "car") => `
  const product=${JSON.stringify(product)};
  const requestId=${JSON.stringify(requestId)};
  window.fixtureObserved=[]; window.fixtureRequests=[]; window.fixtureCurrentSearch=requestId;
  window.fixtureHoldLookup=false; window.fixtureReleaseLookup=null;
  let sequence=0, saved=null;
  Object.defineProperty(window.crypto,'randomUUID',{configurable:true,value:()=> '00000000-0000-4000-8000-'+String(++sequence).padStart(12,'0')});
  window.fetch=async(url,init)=>{
    if(url==='/api/dashboard/saved?type='+product){
      if(window.fixtureHoldLookup){
        window.fixtureHoldLookup=false;
        return new Promise(resolve=>{window.fixtureReleaseLookup=()=>resolve(Response.json({items:saved?[saved]:[]}));});
      }
      return Response.json({items:saved?[saved]:[]});
    }
    if(url==='/api/dashboard/saved'){
      const body=JSON.parse(init.body);
      const headers=new Headers(init.headers);
      window.fixtureRequests.push({type:body.type,method:init.method,command:headers.get('x-kurioticket-saved-mutation'),session:headers.get('x-kurioticket-saved-mutation-session'),search:headers.get('x-kurioticket-saved-mutation-search')});
      if(init.method==='POST'){
        saved={...body,id:'fixture-saved'};
        return Response.json({item:saved,mutationReceipt:${JSON.stringify(saveReceipt)}},{status:201});
      }
      saved=null;
      return Response.json({success:true,mutationReceipt:${JSON.stringify(removeReceipt)}});
    }
    if(url==='/api/activity/interactions'){
      window.fixtureObserved.push(JSON.parse(init.body));
      // Hold optional activity open to check that both business operations finish independently.
      return new Promise(()=>{});
    }
    throw Error('Unexpected fixture request '+url);
  };
  const consent=require('file:src/lib/analyticsConsentClient.ts');
  consent.setBrowserAnalyticsAccount('fixture-account');
  consent.setBrowserAccountAnalyticsChoice('fixture-account','granted');
  consent.setBrowserAnalyticsConfirmation('fixture-account',true,'a'.repeat(64));
  const React=require('react'),{createRoot}=require('react-dom/client');
  const {useSavedHotel}=require('hotel'), {useSavedCar}=require('car');
  const hotel={id:'fixture-hotel',provider:'Hotel provider',hotelName:'Fixture Hotel',destination:'Boston',checkIn:'2027-04-01T00:00:00Z',checkOut:'2027-04-04T00:00:00Z',totalPrice:541,currency:'USD',href:'/hotels/details/fixture-hotel',savedAt:'2026-01-01T00:00:00Z'};
  const car={id:'fixture-car',modelName:'Fixture Car',categoryLabel:'Economy',rentalCompanyName:'Car provider',offers:[{bookingProviderName:'Car provider',totalPrice:125,currency:'USD'}]};
  const search={pickupLocation:'Boston',dropoffLocation:'Boston',pickupDate:'2027-04-01',pickupTime:'10:00',dropoffDate:'2027-04-04',dropoffTime:'10:00',driverAge:'18-70'};
  function button(saved,action){return React.createElement('button',{onClick:action},saved?'Unsave':'Save')}
  function Hotel(){const state=useSavedHotel({hotelId:hotel.id,getSnapshot:()=>hotel,searchRequestId:()=>window.fixtureCurrentSearch});return button(state.isSaved,state.toggleSavedHotel);}
  function Car(){const state=useSavedCar(car,search,window.fixtureCurrentSearch);return button(state.isSaved,state.toggleSavedCar);}
  const root=createRoot(document.getElementById('root'));
  const render=()=>root.render(React.createElement(product==='hotel'?Hotel:Car));
  window.fixtureClearSearch=()=>{window.fixtureCurrentSearch=null;require('react-dom').flushSync(render);};
  render();
`;

type Fixture = {
  fixtureObserved: Array<{ action: string; product: string; resultId: string; requestId: string; mutationReceipt: string }>;
  fixtureRequests: Array<{ type: string; method: string; session: string; command: string; search: string | null }>;
  fixtureClearSearch: () => void;
  fixtureHoldLookup: boolean;
  fixtureReleaseLookup: (() => void) | null;
};

for (const [product, width] of [["hotel", 1280], ["car", 390]] as const) {
  test(`${product} Save and Unsave finish while optional delivery waits for the original receipt and search`, async () => {
    await withComponentBrowser(bundle(), setup(product), async page => {
      const save = page.getByRole("button", { name: "Save", exact: true });
      const unsave = page.getByRole("button", { name: "Unsave", exact: true });
      await save.click();
      await expect(unsave).toBeVisible();
      await unsave.click();
      await expect(save).toBeVisible();
      const reports = () => page.evaluate(() => (window as unknown as Fixture).fixtureObserved);
      await expect.poll(async () => (await reports()).length).toBe(2);
      assert.deepEqual((await reports()).map(({ action, product, resultId, requestId, mutationReceipt }) =>
        ({ action, product, resultId, requestId, mutationReceipt })), [
        { action: "saved_item_confirmed", product: product.toUpperCase(), resultId: `fixture-${product}`, requestId, mutationReceipt: saveReceipt },
        { action: "saved_item_removed", product: product.toUpperCase(), resultId: `fixture-${product}`, requestId, mutationReceipt: removeReceipt },
      ]);

      if (product === "hotel") {
        await page.evaluate(() => { (window as unknown as Fixture).fixtureHoldLookup = true; });
        await save.click();
        await expect.poll(() => page.evaluate(() => Boolean((window as unknown as Fixture).fixtureReleaseLookup))).toBe(true);
        await page.evaluate(() => {
          const fixture = window as unknown as Fixture;
          fixture.fixtureClearSearch();
          fixture.fixtureReleaseLookup!();
        });
      } else {
        await page.evaluate(() => (window as unknown as Fixture).fixtureClearSearch());
        await save.click();
      }
      await expect(unsave).toBeVisible();
      await unsave.click();
      await expect(save).toBeVisible();
      assert.equal((await reports()).length, 2);

      const requests = await page.evaluate(() => (window as unknown as Fixture).fixtureRequests);
      assert.deepEqual(requests.map(request => request.method), ["POST", "DELETE", "POST", "DELETE"]);
      assert.deepEqual(requests.map(request => request.search), [requestId, requestId, null, null]);
      assert.ok(requests.every(request => request.type === product && request.session === "fixture-session"));
      assert.equal(new Set(requests.map(request => request.command)).size, 4);
    }, width);
  });
}

test("all web Package Saved Searches and an account removal use keyed mutations and never report result activity", async () => {
  const accountBundle = componentBundle({
    packages: "src/components/results/PackageAccountActions.tsx",
    saved: "src/components/saved/SavedRecentContent.tsx",
    deals: "src/lib/deals/dealsSearchParams.ts",
  }, {
    "next-auth/react": "exports.useSession=()=>({status:'authenticated',data:{user:{id:'fixture-account',accountSessionId:'fixture-session'}}});",
    "@/components/layout/LocaleProvider": "const dictionary={'travel.account.package.save':'Save package','travel.account.package.saved':'Package saved',savedTripsRemoveSavedTrip:'Remove saved trip'}; exports.useLocale=()=>({t:dictionary});",
  });
  await withComponentBrowser(accountBundle, `
    const React=require('react'),{createRoot}=require('react-dom/client');
    const {PackageAccountActions}=require('packages'), {SavedRecentContent}=require('saved');
    const {createDefaultDealsSearch,dealsPackageModes}=require('deals');
    let sequence=0;
    Object.defineProperty(window.crypto,'randomUUID',{configurable:true,value:()=> '00000000-0000-4000-8000-'+String(++sequence).padStart(12,'0')});
    const consent=require('file:src/lib/analyticsConsentClient.ts');
    consent.setBrowserAnalyticsAccount('fixture-account');
    consent.setBrowserAccountAnalyticsChoice('fixture-account','granted');
    consent.setBrowserAnalyticsConfirmation('fixture-account',true,'a'.repeat(64));
    window.fixtureRequests=[];
    window.fetch=async(url,init)=>{
      if(url==='/api/account/recent-searches') return Response.json({items:[]});
      if(url!=='/api/dashboard/saved')throw Error('Unexpected fixture request '+url);
      if(!init.method) return Response.json({items:[{id:'fixture-saved',type:'search',label:'Existing package'}]});
      const headers=new Headers(init.headers);
      window.fixtureRequests.push({method:init.method,body:JSON.parse(init.body),session:headers.get('x-kurioticket-saved-mutation-session'),command:headers.get('x-kurioticket-saved-mutation'),search:headers.get('x-kurioticket-saved-mutation-search')});
      return Response.json({success:true,mutationReceipt:${JSON.stringify(saveReceipt)}},{status:init.method==='POST'?201:200});
    };
    const root=createRoot(document.getElementById('root'));
    root.render(React.createElement('main',null,
      dealsPackageModes.map(mode=>React.createElement('div',{key:mode,'data-testid':mode},React.createElement(PackageAccountActions,{
        search:{...createDefaultDealsSearch(),mode,sharedDestination:'Boston',sharedTravelStartDate:'2027-04-01',sharedTravelEndDate:'2027-04-03'},ready:true,
      }))),React.createElement(SavedRecentContent)));
  `, async page => {
    const modes = ["hotel-flight", "hotel-flight-car", "flight-car", "hotel-car"] as const;
    for (const mode of modes) {
      const control = page.getByTestId(mode);
      await control.getByRole("button", { name: "Save package" }).click();
      await expect(control.getByRole("status")).toHaveText("Package saved");
    }
    const remove = page.getByRole("button", { name: "Remove saved trip: Existing package" });
    await remove.click();
    await expect(remove).toHaveCount(0);
    const results = await page.evaluate(() => (window as unknown as {
      fixtureRequests: Array<{ method: string; body: { type: string; searchType?: string; query?: { mode: string } }; command: string; session: string; search: string | null }>;
    }).fixtureRequests);
    assert.deepEqual(results.slice(0, 4).map(result => result.body.query?.mode), modes);
    assert.ok(results.slice(0, 4).every(result => result.method === "POST" && result.body.type === "search" && result.body.searchType === "package"));
    assert.equal(results[4]?.method, "DELETE");
    assert.deepEqual(results[4]?.body, { type: "search", id: "fixture-saved" });
    assert.ok(results.every(result => result.session === "fixture-session"));
    assert.ok(results.every(result => result.search === null));
    assert.equal(new Set(results.map(result => result.command)).size, 5);
  });
});
