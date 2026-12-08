import assert from "node:assert/strict";
import test from "node:test";
import { componentBundle, withComponentBrowser } from "../../test-support/componentBrowser";

test("product records preserve today's applied range and react to an exact bookmark without losing product scope", async () => {
  const bundle = componentBundle({ records: "src/components/admin/ProductSearchRecordsPanel.tsx" });
  await withComponentBrowser(bundle, `const React=require('react'),{createRoot}=require('react-dom/client'),{ProductSearchRecordsPanel}=require('records');
    window.requests=[];
    window.fetch=async(url,options)=>{window.requests.push({url,method:options.method,credentials:options.credentials});return {json:async()=>({status:'ok',data:{items:[],nextCursor:null,product:'CAR',filter:'EXCEPTIONS',window:'today',timeZone:'UTC'}})}};
    createRoot(document.getElementById('root')).render(React.createElement(ProductSearchRecordsPanel,{product:'CAR'}));`, async page => {
    const apply = page.getByRole("button", { name: "Apply filters", exact: true });
    await apply.waitFor();
    assert.equal(await page.getByRole("button", { name: "Date range: Today · UTC", exact: true }).count(), 1);
    await apply.click();
    assert.equal(await page.getByRole("button", { name: "Date range: Today · UTC", exact: true }).count(), 1);
    const initial = await page.evaluate<Array<{ url: string; method: string; credentials: string }>>("window.requests");
    assert.ok(initial.length >= 2);
    for (const request of initial) {
      const url = new URL(request.url, "http://fixture.local");
      assert.equal(url.searchParams.get("window"), "today");
      assert.equal(url.searchParams.get("product"), "CAR");
      assert.equal(request.method, "GET");
      assert.equal(request.credentials, "include");
    }
    await page.evaluate("window.location.hash='car-search-records'");
    await page.getByRole("button", { name: "Outcome: All searches", exact: true }).waitFor();
    const final = await page.evaluate<string>("window.requests.at(-1).url");
    assert.equal(new URL(final, "http://fixture.local").searchParams.get("filter"), "ALL");
    assert.equal(new URL(final, "http://fixture.local").searchParams.get("product"), "CAR");
  });
});

test("product detail links to the exact record and keeps travel destinations distinct from network country", async () => {
  const bundle = componentBundle({ records: "src/components/admin/ProductSearchRecordsPanel.tsx" });
  await withComponentBrowser(bundle, `const React=require('react'),{createRoot}=require('react-dom/client'),{ProductSearchRecordsPanel}=require('records');
    const record={id:'car-qa-search',requestId:null,product:'CAR',origin:'Local airport',destination:'City station',
      checkIn:null,checkOut:null,status:'SUCCESS',outcome:'SUCCESS',resultCount:1,latencyMs:15,createdAt:'2026-12-08T18:40:05.000Z'};
    window.fetch=async url=>({json:async()=>({status:'ok',data:url.includes('/car-qa-search?')
      ? {search:record,location:{countryCode:'NG',observation:{version:1,countryCode:'NG',city:'Lagos',subdivisionName:'Lagos State',subdivisionCode:'NG-LA',observedAt:'2026-12-08T18:40:01.000Z',resolvedAt:null,source:'edge',precision:'city',accuracy:'approximate-ip'}},providers:[],providerEvidence:'unavailable'}
      : {items:[record],nextCursor:null,product:'CAR',filter:'EXCEPTIONS',window:'today',timeZone:'UTC'}})});
    createRoot(document.getElementById('root')).render(React.createElement(ProductSearchRecordsPanel,{product:'CAR',environment:'staging'}));`,
  async page => {
    await page.getByRole("button", { name: "Details", exact: true }).click();
    const detail = page.getByRole("region", { name: "Selected product search details" });
    const link = detail.getByRole("link", { name: "View search record", exact: true });
    await link.waitFor();
    assert.equal(await link.getAttribute("href"), "/admin/searches/car-qa-search?environment=staging");
    assert.match(await detail.innerText(), /Pick-up\s+Local airport/);
    assert.match(await detail.innerText(), /Drop-off\s+City station/);
    assert.match(await detail.innerText(), /Country\s+Nigeria/);
    assert.doesNotMatch(await detail.innerText(), /Lagos|Reveal/);
    assert.equal(await detail.locator('time[datetime="2026-12-08T18:40:01.000Z"]').count(), 1);
  });
});
