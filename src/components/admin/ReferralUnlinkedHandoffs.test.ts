import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { componentBundle, withComponentBrowser } from "../../test-support/componentBrowser";
import { referralHandoffRecordsState } from "../../lib/adminReferralHandoffNavigation";
import { ReferralUnlinkedHandoffs } from "./ReferralUnlinkedHandoffs";

test("Dedicated Unlinked Handoffs renders protected records immediately", () => {
  const html = renderToStaticMarkup(createElement(ReferralUnlinkedHandoffs, {
    window: { start: "2026-11-01T00:00:00.000Z", end: "2026-11-17T00:00:00.000Z", days: 16 },
    period: "rolling",
    dataAvailable: true,
    totalCount: 20,
    linkedCount: 8,
    initial: referralHandoffRecordsState({}),
    environment: "staging",
    unlinkedCount: 12,
    providers: ["Duffel", "KAYAK sandbox"],
  }));
  assert.match(html, /12 recorded in this reporting window/);
  assert.match(html, /aria-label="Unlinked provider handoff records"/);
  assert.match(html, /aria-label="Filter unlinked handoff records"/);
  assert.match(html, /without a verified search link in the selected reporting window/);
  assert.match(html, /Loading provider handoffs/);
  assert.match(html, /Refreshing…/);
  assert.doesNotMatch(html, /View 12 handoffs without a linked search|Hide unlinked handoff records/);
  assert.doesNotMatch(html, /hidden=""/);
  assert.doesNotMatch(source, /setExpanded|aria-controls=\{panelId\}/);
  assert.doesNotMatch(html, /href="\/admin\/(?:redirects|searches)/);
});

const source = readFileSync("src/components/admin/ReferralUnlinkedHandoffs.tsx", "utf8");

test("Date, Provider and Product filters use a GET form without stale cursor state", () => {
  assert.match(source, /<form action="\/admin\/redirects" method="get"/);
  assert.match(source, /name="view" value="unlinked"/);
  assert.match(source, /<SearchMonitorSelect label="Date range" name="days" appearance="fare"/);
  assert.match(source, /<SearchMonitorSelect label="Provider" name="recordProvider" appearance="fare"/);
  assert.match(source, /<SearchMonitorSelect label="Product" name="recordProduct" appearance="fare"/);
  assert.match(source, /Apply filters/);
  assert.doesNotMatch(source, /name="recordCursor"|autoSubmit|router\.push|router\.replace|\/admin\/searches/);
  assert.match(source, /referralUnlinkedRecordsParams/);
});

test("unlinked handoff product select includes Cars", () => {
  assert.match(source, /\{ value: "CAR", label: "Cars" \}/);
});

test("Refresh control preserves selected filters, existing rows, and current cursor while loading", () => {
  assert.match(source, /<RefreshCw size=\{15\}/);
  assert.match(source, /loadState === "loading" \? "Refreshing…" : "Refresh records"/);
  assert.match(source, /disabled=\{loadState === "loading"\}/);
  assert.match(source, /setReload\(value => value \+ 1\)/);
  assert.match(source, /cache: "no-store"/);
  assert.match(source, /credentials: "include"/);
  assert.match(source, /loadState === "loading" && list/);
  assert.doesNotMatch(source, /onClick=\{\(\) => \{\s*setPageIndex\(0\);\s*setReload/);
});

test("Open on a mounted filtered second page links to the authorized dedicated detail", async () => {
  const bundle = componentBundle({ referral: "src/components/admin/ReferralUnlinkedHandoffs.tsx" });
  await withComponentBrowser(bundle, `
    const {createElement}=require("react"),{createRoot}=require("react-dom/client");
    const {ReferralUnlinkedHandoffs}=require("referral");
    window.reads=[];
    window.fetch=async url=>{
      const cursor=new URL(url,"http://fixture.local").searchParams.get("cursor");
      window.reads.push(url);
      return {json:async()=>({status:"ok",data:{nextCursor:cursor?null:"nextCursor",items:[{
        id:cursor?"qa-handoff-next":"qa-handoff-first",
        createdAt:"2026-11-30T20:00:00.000Z",product:"HOTEL",provider:"KAYAK sandbox",
        route:"10 Canal Park, Cambridge",price:"302",currency:"USD",sourcePage:"/hotel_details",
        destinationDomain:"provider.example",environment:"staging",
        searchCorrelation:{kind:"unavailable",searchHistoryId:null,reason:cursor?"identity_mismatch":"missing_search_reference"},
        identity:{kind:"registered",userId:"qa-customer",visitorId:null,activity:{kind:"user",id:"qa-customer"}}
      }]}})};
    };
    createRoot(document.getElementById("root")).render(createElement(ReferralUnlinkedHandoffs,{
      dataAvailable:true,totalCount:3,linkedCount:1,period:"today",environment:"staging",unlinkedCount:2,providers:["KAYAK sandbox"],
      window:{start:"2026-11-30T08:00:00.000Z",end:"2026-11-30T22:00:00.000Z",days:1},
      initial:{provider:"KAYAK sandbox",product:"HOTEL",cursor:null,previousCursors:[],page:1}
    }));
  `, async page => {
    const open = page.getByRole("link", { name: "Open KAYAK sandbox hotel handoff" });
    await open.waitFor();
    await page.getByText("Missing search reference", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByText("Page 2", { exact: true }).waitFor();
    await open.waitFor();
    await page.getByText("Identity mismatch", { exact: true }).waitFor();
    const detail = new URL((await open.getAttribute("href"))!, "http://fixture.local");
    assert.equal(detail.pathname, "/admin/redirects/qa-handoff-next");
    assert.equal(detail.searchParams.get("origin"), "unlinked-handoffs");
    assert.equal(detail.searchParams.get("asOf"), "2026-11-30T22:00:00.000Z");
    assert.equal(detail.searchParams.get("recordProvider"), "KAYAK sandbox");
    assert.equal(detail.searchParams.get("recordProduct"), "HOTEL");
    assert.equal(detail.searchParams.get("recordCursor"), "nextCursor");
    assert.equal(detail.searchParams.get("recordTrail"), ".");
    assert.equal(await page.getByRole("link", { name: "User ID: qa-customer" }).getAttribute("href"), "/admin/users/user/qa-customer/activity");
    assert.equal(await page.getByRole("region", { name: "Provider handoff record details" }).count(), 0);
  });
});

test("Unlinked handoffs begin an automatic protected read and retain scope, errors and pagination", () => {
  assert.doesNotMatch(source, /if \(!expanded\) return|\[expanded, window\.start/);
  assert.match(source, /useEffect\(\(\) => \{/);
  assert.match(source, /\[window\.start, window\.end, environment, provider, product, cursor, reload, dataAvailable\]/);
  assert.match(source, /setLoadState\("loading"\)/);
  assert.match(source, /referralUnlinkedRecordsParams/);
  assert.match(source, /limit: PAGE_SIZE/);
  assert.match(source, /aria-label="Unlinked handoff pagination"/);
  assert.match(source, /role="alert"/);
});


test("Unavailable summaries show no invented zero totals and do not read records", () => {
  const html = renderToStaticMarkup(createElement(ReferralUnlinkedHandoffs, {
    window: { start: "2026-11-01T00:00:00.000Z", end: "2026-11-17T00:00:00.000Z", days: 16 },
    period: "rolling", initial: referralHandoffRecordsState({}), environment: "staging",
    dataAvailable: false, totalCount: 0, linkedCount: 0, unlinkedCount: 0, providers: [],
  }));
  assert.match(html, /Attribution data is unavailable/);
  assert.doesNotMatch(html, /Loading provider handoffs|>0<|0 recorded/);
  assert.match(html, /Apply filters/);
  assert.match(source, /if \(!dataAvailable\) return;/);
});
