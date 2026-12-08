import assert from "node:assert/strict";
import test from "node:test";
import { expect } from "@playwright/test";
import type { Page } from "playwright";
import { componentBundle, withComponentBrowser } from "@/test-support/componentBrowser";

const searchId = "ac4323ce-d396-4b70-a545-9dcb7ba2a5cb";
const otherSearchId = "31d323d2-733b-48c1-b8bf-98f0b5e7dc26";
const receipt = "3d68eb62-e43a-48ed-af68-c3fee6affc88";
const session = "test-account-session";
const provider = "file:src/components/privacy/JourneyEventsProvider.tsx";
const consent = "file:src/lib/analyticsConsentClient.ts";

type Product = "flight" | "hotel";
type Action = "saved_item_confirmed" | "saved_item_removed";
type Recorded = { type: string; action: string; requestId: string; offerId: string };
type BrowserFixture = {
  results(product: Product): void;
  route(product: Product, requestId: string | null, loaded?: boolean): string;
  push(url: string, loaded?: boolean): void;
  load(): void;
  save(action: Action): string | null;
  holdSave(): void;
  finishSave(): void;
  alert(status?: "PAUSED" | "ACTIVE", hold?: boolean): Promise<number>;
  releaseAlert(): void;
  handoff(): { requestId?: string; operationalRequestId?: string };
  holdHandoff(): void;
  heldHandoff(): { requestId?: string };
  refuse(): void;
  confirm(proof?: string): void;
  changeSession(account: string, sessionId?: string): void;
  advance(): void;
  events: { details: Recorded[]; saved: Recorded[]; alerts: Recorded[]; mutations: { search: string | null }[] };
};
type FixtureWindow = Window & { opening: BrowserFixture };

let cachedBundle: string | undefined;
function bundle() {
  return cachedBundle ??= componentBundle({
    observer: "src/components/privacy/useObservedResultDetails.ts",
    saved: "src/components/results/useSavedResultActivity.ts",
    alert: "src/components/results/usePriceAlertSearchIntent.ts",
    alertClient: "src/lib/price-alerts/priceAlertMutationClient.ts",
    [provider]: provider.slice(5),
    operational: "src/components/auth/OperationalHandoffProvider.tsx",
    [consent]: consent.slice(5),
  }, {
    "next-auth/react": "exports.useSession=()=>window.fixtureSession;",
    "next/navigation": "exports.usePathname=()=>location.pathname;",
    "@/lib/deals/packageContinuityClient": "exports.setPackageContinuityActor=()=>{};",
  });
}

const setup = `
  const React=require('react'), {createRoot}=require('react-dom/client'), {flushSync}=require('react-dom');
  const {JourneyEventsProvider,useJourneyEvents}=require(${JSON.stringify(provider)});
  const {OperationalHandoffProvider,useOperationalHandoff}=require('operational');
  const {useObservedResultDetails}=require('observer'), {useSavedResultActivity}=require('saved');
  const {usePriceAlertSearchIntent}=require('alert'), {requestPriceAlertMutation}=require('alertClient');
  const consent=require(${JSON.stringify(consent)});
  let account='account-a', session=${JSON.stringify(session)}, id=0, now=1_800_000_000_000;
  let loaded=false, recorder, operational, actions, heldSave, heldHandoff, releaseAlert;
  const events={details:[],saved:[],alerts:[],mutations:[]};
  Date.now=()=>now;
  crypto.randomUUID=()=> '237c3a3d-7fac-4a58-9221-'+String(++id).padStart(12,'0');
  window.fixtureSession={status:'authenticated',data:{user:{id:account,status:'ACTIVE',emailVerified:true,accountSessionId:session}}};
  fetch=async(url,init)=>{
    const body=JSON.parse(init.body);
    if(url==='/api/journey/events' && body.type==='RESULT_DETAILS_OPENED') events.details.push(body);
    if(url==='/api/activity/interactions') events.saved.push(body);
    if(url==='/api/activity/price-alerts') events.alerts.push(body);
    if(url.startsWith('/api/price-alerts')){
      events.mutations.push({search:new Headers(init.headers).get('x-kurioticket-price-alert-mutation-search')});
      if(body.hold) await new Promise(resolve=>{releaseAlert=resolve;});
      return Response.json({mutationReceipt:${JSON.stringify(receipt)}},{status:init.method==='POST'?201:200});
    }
    return Response.json({accepted:true});
  };
  const root=createRoot(document.getElementById('root'));
  const path=product=>'/'+product+'s/details/fixture?criteria=original';
  function redraw(){flushSync(()=>root.render(React.createElement(OperationalHandoffProvider,null,
    React.createElement(JourneyEventsProvider,null,React.createElement(CurrentRoute)))));}
  function CurrentRoute(){
    recorder=useJourneyEvents(); operational=useOperationalHandoff();
    const match=/^\\/(flight|hotel)s\\/details\\/fixture$/.exec(location.pathname);
    return match ? React.createElement(Details,{product:match[1]}) : React.createElement('p',null,'Results');
  }
  function Details({product}){
    const resultId='fixture';
    const getRequest=()=>recorder.interactionRequestId(product,resultId);
    const captureRequest=()=>recorder.captureDetailsRequest(product,resultId);
    useObservedResultDetails(product,resultId,loaded?{resultId}:null);
    const beginSaved=useSavedResultActivity(product+resultId,getRequest,session,captureRequest);
    const beginAlert=usePriceAlertSearchIntent({product:product.toUpperCase(),contextKey:product+resultId,resultId,
      accountSessionId:session,searchReference:getRequest,captureSearchReference:captureRequest});
    function prepareSaved(){
      const pending=beginSaved().prepare();
      return {search:pending.searchRequestId,report:action=>pending.record({action,product:product.toUpperCase(),resultId,mutationReceipt:${JSON.stringify(receipt)}})};
    }
    actions={prepareSaved, beginAlert, handoff:()=>recorder.prepareHandoff(product,resultId), operational:()=>operational.prepare(product,resultId)()};
    return React.createElement('output',null,loaded?product+' detail':'Loading');
  }
  function push(url,ready=true){history.pushState(null,'',url);loaded=ready;redraw();}
  window.addEventListener('popstate',()=>{loaded=true;redraw();});
  window.opening={events,
    results(product){push('/'+product+'s/results');},
    route(product,requestId,ready){
      const destination=recorder.detailsOpeningHref(product,'fixture',requestId,path(product));
      operational.remember(product,'fixture',requestId);
      push(destination,ready);
      return destination;
    },
    push,load(){loaded=true;redraw();},
    save(action){const mutation=actions.prepareSaved();mutation.report(action);return mutation.search;},
    holdSave(){heldSave=actions.prepareSaved();},
    finishSave(){heldSave.report('saved_item_confirmed');},
    async alert(status,hold){
      const mutation=status ? {method:'PATCH',alertId:'alert',status} : {method:'POST',alert:{hold}};
      return (await requestPriceAlertMutation(mutation,session,actions.beginAlert())).status;
    },
    releaseAlert(){releaseAlert();},
    handoff(){return {...actions.handoff()(),...actions.operational()};},
    holdHandoff(){heldHandoff=actions.handoff();},
    heldHandoff(){return heldHandoff();},
    refuse(){consent.setBrowserAccountAnalyticsChoice(account,'declined');window.dispatchEvent(new Event(consent.analyticsConsentChangedEvent));},
    confirm(proof='a'.repeat(64)){
      consent.setBrowserAccountAnalyticsChoice(account,'granted');
      window.dispatchEvent(new CustomEvent(consent.analyticsConsentChangedEvent,{detail:{confirmed:true,accountKey:account,proof}}));
    },
    changeSession(nextAccount,nextSession){
      account=nextAccount;session=nextSession||'';
      window.fixtureSession=session ? {status:'authenticated',data:{user:{id:account,status:'ACTIVE',emailVerified:true,accountSessionId:session}}} : {status:'unauthenticated',data:null};
      redraw();
    },
    advance(){now+=30*60_000;},
  };
  history.replaceState(null,'','/flights/results');
  redraw();
  window.opening.confirm();
`;

const log = (page: Page) => page.evaluate(() => (window as unknown as FixtureWindow).opening.events);
const visit = (page: Page, product: Product, requestId: string | null, loaded = true) => page.evaluate(({ product, requestId, loaded }) => {
  const fixture = (window as unknown as FixtureWindow).opening;
  fixture.results(product);
  return fixture.route(product, requestId, loaded);
}, { product, requestId, loaded });

for (const [product, width] of [["flight", 1280], ["hotel", 390]] as const) {
  test(`${product} details link only a committed results opening at ${width}px`, async () => {
    await withComponentBrowser(bundle(), setup, async page => {
      const marked = await visit(page, product, searchId, false);
      assert.match(marked, /#kt-opening-/);
      assert.equal(new URL(page.url()).hash, "");
      assert.equal((await log(page)).details.length, 0);
      await page.evaluate(() => (window as unknown as FixtureWindow).opening.load());
      await expect.poll(async () => (await log(page)).details.map(event => event.requestId)).toEqual([searchId]);
      await page.goBack();
      await expect(page.getByText("Results")).toBeVisible();
      await page.goForward();
      await expect(page.locator("output")).toHaveText(`${product} detail`);
      assert.equal((await log(page)).details.length, 1, "restoring the original entry does not replay the opening");
      const verified = await page.evaluate(() => (window as unknown as FixtureWindow).opening.handoff());
      assert.equal(verified.requestId, searchId);
      assert.equal(verified.operationalRequestId, searchId);
      await page.evaluate(({ product, oldRef }) => {
        const fixture = (window as unknown as FixtureWindow).opening;
        sessionStorage.setItem(`kurioticket:journey-selection:${product}:fixture`, JSON.stringify({ requestId: oldRef, actor: 'account-a', expiresAt: Date.now() + 100_000 }));
        fixture.push('/account');
        fixture.push('/' + product + 's/details/fixture?criteria=original');
      }, { product, oldRef: searchId });
      const unlinked = await page.evaluate(() => {
        const fixture = (window as unknown as FixtureWindow).opening;
        return { save: fixture.save('saved_item_confirmed'), remove: fixture.save('saved_item_removed'), handoff: fixture.handoff() };
      });
      assert.equal(unlinked.save, null);
      assert.equal(unlinked.remove, null);
      assert.equal(unlinked.handoff.requestId, undefined);
      assert.equal(unlinked.handoff.operationalRequestId, searchId, "optional detail context does not control operational continuity");
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).opening.alert()), 201);
      assert.deepEqual((await log(page)).mutations, [{ search: null }]);
      assert.deepEqual((await log(page)).saved, []);
      assert.deepEqual((await log(page)).alerts, []);
      assert.equal((await log(page)).details.length, 1);

      await visit(page, product, null);
      assert.equal((await log(page)).details.length, 1, "a new result click without an eligible search does not adopt the old reference");
      assert.notEqual(await visit(page, product, otherSearchId), marked);
      await expect.poll(async () => (await log(page)).details.map(event => event.requestId)).toEqual([searchId, otherSearchId]);
      const linked = await page.evaluate(() => {
        const fixture = (window as unknown as FixtureWindow).opening;
        return [fixture.save('saved_item_confirmed'), fixture.save('saved_item_removed')];
      });
      assert.deepEqual(linked, [otherSearchId, otherSearchId]);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).opening.alert('PAUSED')), 200);
      await expect.poll(async () => (await log(page)).saved.map(event => event.action)).toEqual(['saved_item_confirmed', 'saved_item_removed']);
      await expect.poll(async () => (await log(page)).alerts.map(event => event.requestId)).toEqual([otherSearchId]);
    }, width);
  });
}

test("pending saved, alert and handoff actions cannot adopt a later opening of the same result and search", async () => {
  await withComponentBrowser(bundle(), setup, async page => {
    await visit(page, "hotel", searchId);
    const acknowledge = page.evaluate(async () => (window as unknown as FixtureWindow).opening.alert(undefined, true));
    await expect.poll(async () => (await log(page)).mutations).toEqual([{ search: searchId }]);
    await page.evaluate(() => { const fixture = (window as unknown as FixtureWindow).opening; fixture.holdSave(); fixture.holdHandoff(); });
    await visit(page, "hotel", searchId);
    const late = await page.evaluate(() => {
      const fixture = (window as unknown as FixtureWindow).opening;
      fixture.finishSave(); fixture.releaseAlert();
      return fixture.heldHandoff();
    });
    assert.equal(late.requestId, undefined);
    assert.equal(await acknowledge, 201, "the account action still receives its acknowledgement");
    assert.deepEqual((await log(page)).saved, []);
    assert.deepEqual((await log(page)).alerts, []);
    await expect.poll(async () => (await log(page)).details.map(event => event.requestId)).toEqual([searchId, searchId]);
  });
});

test("withdrawal, session replacement and expiry prevent reuse and operational proof remains independent", async () => {
  await withComponentBrowser(bundle(), setup, async page => {
    await visit(page, "flight", searchId);
    const renewed = await page.evaluate(() => {
      const f = (window as unknown as FixtureWindow).opening;
      f.refuse();
      const duringRefusal = f.handoff();
      f.confirm('b'.repeat(64));
      return { duringRefusal, save: f.save('saved_item_confirmed') };
    });
    assert.equal(renewed.duringRefusal.requestId, undefined);
    assert.equal(renewed.duringRefusal.operationalRequestId, searchId);
    assert.equal(renewed.save, null);
    await visit(page, "flight", otherSearchId);
    const reauthenticated = await page.evaluate(() => {
      const f = (window as unknown as FixtureWindow).opening;
      f.changeSession('account-a', 'new-same-account-session');
      return f.handoff();
    });
    assert.equal(reauthenticated.requestId, undefined);
    await visit(page, "flight", searchId);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).opening.handoff().requestId), searchId);
    await page.evaluate(() => (window as unknown as FixtureWindow).opening.advance());
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).opening.handoff().requestId), undefined);
  });
});
