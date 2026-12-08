import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { createJiti } from "jiti";
import { createNetworkLocationObservation } from "../../lib/networkLocationObservation";
const jiti = createJiti(import.meta.url,{jsx:{runtime:"automatic"},fsCache:false});
const {AdminCustomerActivityWorkspace}=jiti("./AdminCustomerActivityWorkspace") as typeof import("./AdminCustomerActivityWorkspace");
const {AdminActivityAccessSummary}=jiti("./AdminActivityAccessSummary") as typeof import("./AdminActivityAccessSummary");
const {AdminNetworkLocationValue}=jiti("./AdminNetworkLocationValue") as typeof import("./AdminNetworkLocationValue");
const at=new Date("2026-11-26T12:00:00Z");
const common={backHref:"/admin/users",avatar:"G",lastSeenAt:at,timeZone:"UTC",children:createElement("p",null,"Recent activity fixture")};
const summary={searches:3,resultsViewed:0,offersSelected:2,providerHandoffs:1,journeysTracked:5,pagesVisited:6};
const render=(props:ComponentProps<typeof AdminCustomerActivityWorkspace>) => new JSDOM(renderToStaticMarkup(createElement(AdminCustomerActivityWorkspace,props))).window.document;

test("recorded identities show the six retained counts and keep their existing shortcuts",()=>{
  const locationAt = new Date("2026-11-26T11:45:00Z");
  const document=render({...common,title:"QA customer",badge:"Registered account",accountStatus:"Account enabled",firstLabel:"Identity created",firstSeenAt:at,eventCount:11,
    summary:{...summary,searchProducts:{flights:1,hotels:0,cars:0,packages:2,other:0}},
    cookiePreferences:createElement("section",{"aria-label":"Cookie preferences"},"Saved choices"),
    accessContext:createElement(AdminActivityAccessSummary,{
      access:{at,platform:"Desktop web",device:"Computer",os:"Windows",browser:"Chrome"},
      location:{label:"Nigeria",observedAt:locationAt},
      timeZone:"UTC",href:"/admin/users/user/qa-account/devices",
    }),
    metricLinks:{searches:"/admin/users/user/qa-account/activity/all?range=all&tab=searches&stage=SEARCH_COMPLETED",pagesVisited:"/admin/users/user/qa-account/pages?range=all"}});
  const overview=document.querySelector('[aria-label="Activity summary"]')!;
  const metrics=Array.from(overview.querySelectorAll('[data-testid="activity-metric"]'),node=>[
    node.querySelector('[data-testid="activity-metric-label"]')?.textContent,
    node.querySelector('[data-testid="activity-metric-value"]')?.textContent,
  ]);
  assert.deepEqual(metrics,[["Recorded actions","11"],["Searches","3"],["Results viewed","0"],["Provider handoffs","1"],["Journeys tracked","5"],["Pages visited","6"]]);
  assert.deepEqual(Array.from(overview.querySelectorAll('[data-testid="activity-metric"][href]'),node=>node.getAttribute("href")),[
    "/admin/users/user/qa-account/activity/all?range=all&tab=searches&stage=SEARCH_COMPLETED",
    "/admin/users/user/qa-account/pages?range=all",
  ]);
  assert.equal(document.querySelectorAll('[aria-label="Unavailable"]').length,0);
  const identityRow=document.querySelector('[data-testid="activity-info-grid"]')!;
  assert.deepEqual(Array.from(identityRow.querySelectorAll('dt'),node=>node.textContent),["Identity created","Last seen"]);
  assert.ok(identityRow.querySelector('[aria-label="Cookie preferences"]'));
  const access=identityRow.nextElementSibling!;
  assert.equal(access.querySelector("h2")?.textContent,"Latest recorded access");
  assert.deepEqual(Array.from(access.querySelectorAll("dt, dd"),node=>node.textContent),[
    "Country","NigeriaObserved Nov 26, 2026, 11:45 AM","Platform","Desktop web","Device","Computer","Operating system","Windows","Browser","Chrome",
    "Recorded at","26 Nov 2026, 12:00",
  ]);
  assert.deepEqual(Array.from(access.querySelectorAll("time"), time => time.dateTime), [locationAt.toISOString(), at.toISOString()]);
  assert.doesNotMatch(access.textContent ?? "", /current location|last known location|last recorded location/i);
  assert.equal(access.querySelector("a")?.getAttribute("href"),"/admin/users/user/qa-account/devices");
  assert.match(document.body.textContent ?? "",/Reporting period:? Today/);
  assert.ok(overview.compareDocumentPosition(document.querySelector('[data-testid="activity-page-card"] > p')!) & 4);
  const breakdown=document.querySelector('[aria-label="Searches by product"]')!;
  assert.deepEqual(Array.from(breakdown.querySelectorAll("dt, dd"),node=>node.textContent),["Flights","1","Hotels","0","Cars","0","Packages","2"]);
});

test("essential guests retain measurable actions and clearly mark unsupported metrics",()=>{
  const document=render({...common,title:"Guest session",badge:"Essential guest session",coverage:"operational",firstLabel:"First recorded",firstSeenAt:at,eventCount:4,summary,
    metricLinks:{searches:"/searches",resultsViewed:"/unsupported",providerHandoffs:"/handoffs",journeysTracked:"/unsupported",pagesVisited:"/unsupported"},
    unavailableMetrics:{resultsViewed:"Not collected",journeysTracked:"Not collected",pagesVisited:"Not collected"}});
  assert.equal(document.querySelectorAll('[data-testid="activity-metric"] [aria-label="Unavailable"]').length,3);
  assert.equal(document.querySelectorAll('[data-testid="activity-metric"][href]').length,2);
  assert.equal(document.querySelectorAll('a[href="/unsupported"]').length,0);
  assert.equal(document.querySelectorAll('[data-testid="activity-metric-value"]').length,6);
  assert.equal(document.querySelector('[aria-label="Searches by product"]'),null);
  assert.match(document.body.textContent ?? "",/Search totals by product are unavailable/);
});

test("temporary live sessions show available context without empty metrics or invented history",()=>{
  const observedAt = new Date("2026-11-26T11:59:30Z");
  const document=render({...common,title:"Guest session",badge:"Live session",coverage:"live",firstLabel:"First observed",firstSeenAt:null,eventCount:null,summary:null,
    accessContext:createElement(AdminActivityAccessSummary,{
      access:{at,label:"Latest live observation",detail:"Mobile web"},
      location:{label:"Nigeria",observedAt},
      timeZone:"UTC",
    })});
  assert.equal(document.querySelectorAll('[data-testid="activity-metric-value"]').length,0);
  assert.equal(document.querySelectorAll('[aria-label="Unavailable"]').length,1);
  assert.equal(document.querySelectorAll('[data-testid="activity-metric"][href]').length,0);
  assert.ok(document.querySelector('[data-testid="activity-info-grid"]'));
  assert.equal(document.querySelector('[aria-label="Searches by product"]'),null);
  assert.match(document.querySelector('[role="status"]')?.textContent ?? "",/Recorded activity history is unavailable for this temporary guest session/);
  assert.doesNotMatch(document.body.textContent ?? "",/Copy guest ID|Manage account|Manage guest/);
  const location = document.querySelector('[data-testid="live-guest-location"]')!;
  assert.match(location.textContent ?? "", /^Country: NigeriaObserved/);
  assert.equal(location.querySelector("time")?.dateTime, observedAt.toISOString());
  assert.doesNotMatch(location.textContent ?? "", /current location|last known location|last recorded location/i);
});

test("a separate historical access remains dated inside the same Country field", () => {
  const observedAt = new Date("2026-11-25T12:00:00Z");
  const html = renderToStaticMarkup(createElement(AdminActivityAccessSummary, {
    access: { at, platform: "Android" },
    location: { label: "Nigeria", observedAt, independentAccess: true },
    timeZone: "UTC",
  }));
  const document = new JSDOM(html).window.document;
  const locationFields = [...document.querySelectorAll("dt")].filter(field => field.textContent === "Country");
  assert.equal(locationFields.length, 1);
  const location = locationFields[0].nextElementSibling!;
  assert.match(location.textContent ?? "", /^NigeriaObserved.*Separate access$/);
  assert.equal(location.querySelector("time")?.dateTime, observedAt.toISOString());
  assert.equal(document.querySelector('dt:last-of-type + dd time[datetime="2026-11-26T12:00:00.000Z"]')?.getAttribute("datetime"), at.toISOString());
});

test("exact travel location dates only the observation that supplied the displayed geography", () => {
  const observation = createNetworkLocationObservation({
    countryCode: "NG", city: "Ikeja", subdivisionName: "Lagos State", observedAt: at.toISOString(), source: "edge",
  });
  assert.ok(observation);
  const renderLocation = (props: Omit<ComponentProps<typeof AdminNetworkLocationValue>, "timeZone">) =>
    new JSDOM(renderToStaticMarkup(createElement(AdminNetworkLocationValue, { ...props, timeZone: "UTC" }))).window.document;

  const structured = renderLocation({ observation });
  assert.match(structured.body.textContent ?? "", /^NigeriaObserved/);
  assert.doesNotMatch(structured.body.textContent ?? "", /Ikeja|Lagos/);
  assert.equal(structured.querySelector("time")?.dateTime, at.toISOString());

  const legacy = renderLocation({ countryCode: "NG" });
  assert.equal(legacy.body.textContent, "NigeriaObservation time unavailable");
  assert.equal(legacy.querySelector("time"), null);
  const ipOnly = renderLocation({ observation: { version: 2, countryCode: null, observedAt: at.toISOString(),
    resolvedAt: null, ingress: "verified-render", source: null }, countryCode: "US" });
  assert.match(ipOnly.body.textContent ?? "", /^UnavailableObserved/);
  assert.doesNotMatch(ipOnly.body.textContent ?? "", /United States/);
  assert.equal(ipOnly.querySelector("time")?.dateTime, at.toISOString());
  assert.equal(renderLocation({ countryCode: "ZZ" }).body.textContent, "Unavailable");
});
