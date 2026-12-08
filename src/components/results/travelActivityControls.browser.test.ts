import assert from "node:assert/strict";
import test from "node:test";
import { expect } from "@playwright/test";
import { componentBundle, withComponentBrowser } from "@/test-support/componentBrowser";

test("explicit Car detail observations wait for an eligible recorder and deduplicate offer rerenders", async () => {
  const bundle = componentBundle({ observer: "src/components/privacy/useObservedResultDetails.ts" }, {
    "./JourneyEventsProvider": `
      exports.useJourneyEvents = () => ({
        interactionRequestId: (_product, destinationId) => window.eligible && destinationId !== "no-context" ? "server-reference" : null,
        workflowDecision: (type, requestId, detail) => {
          if (!requestId) return false;
          window.fixtureEvents.push({type, requestId, id:detail.offerId});
          return true;
        }
      });
    `,
  });
  await withComponentBrowser(bundle, `
    const React = require("react");
    const root = require("react-dom/client").createRoot(document.getElementById("root"));
    const {useObservedResultDetails} = require("observer");
    window.fixtureEvents = [];
    function Detail({destinationId, resultId}) {
      useObservedResultDetails("car", destinationId, resultId ? {resultId} : null, "server-reference");
      return React.createElement("output", null, resultId || "loading");
    }
    window.renderDetail = (destinationId, resultId, eligible) => {
      window.eligible = eligible;
      root.render(React.createElement(Detail, {destinationId, resultId}));
    };
    window.renderDetail("first","",false);
  `, async page => {
    type Fixture = {
      renderDetail: (destinationId: string, resultId: string, eligible: boolean) => void;
      fixtureEvents: Array<{ type: string; requestId: string; id: string }>;
    };
    const render = async (destinationId: string, resultId: string, eligible: boolean) => {
      await page.evaluate(({ destinationId, resultId, eligible }) => {
        (window as unknown as Fixture).renderDetail(destinationId, resultId, eligible);
      }, { destinationId, resultId, eligible });
      await expect(page.locator("output")).toHaveText(resultId || "loading");
    };
    const events = () => page.evaluate(() => (window as unknown as Fixture).fixtureEvents);
    await render("first", "first-result", false);
    assert.deepEqual(await events(), []);
    await render("first", "eligible-result", true);
    await render("first", "updated-fare", true);
    await render("second", "", true);
    await render("second", "second-result", true);
    await render("no-context", "unlinked-result", true);
    await expect.poll(events).toEqual([
      { type: "RESULT_DETAILS_OPENED", requestId: "server-reference", id: "eligible-result" },
      { type: "RESULT_DETAILS_OPENED", requestId: "server-reference", id: "second-result" },
    ]);
  });
});

test("desktop flight filters report applied options and commit a slider adjustment once", async () => {
  const bundle = componentBundle({ filters: "src/components/results/DesktopFlightFilters.tsx" }, {
    "@/components/layout/LocaleProvider": 'exports.useLocale=()=>({locale:"en",t:{stops:"Stops",price:"Price"}});',
    "@/components/currency/CurrencyRatesProvider": "exports.useCurrencyRates=()=>({rates:{USD:1},isFallbackRate:false});",
  });
  await withComponentBrowser(bundle, `
    const React = require("react");
    const { DesktopFlightFilters } = require("filters");
    window.fixtureEvents = [];
    function Results(){
      const [stops, setStops] = React.useState([]);
      const [price, setPrice] = React.useState(500);
      return React.createElement(DesktopFlightFilters, {
        activeFilterCount:stops.length, maxPrice:price, setMaxPrice:setPrice, priceBounds:{min:100,max:500}, priceLabelCurrency:"USD", selectedCurrency:"USD",
        originCode:"BOS",destinationCode:"LAX",timeFilterMode:"takeoff",setTimeFilterMode:()=>{},timeBounds:{takeoff:null,landing:null},
        maxTakeoffMinutes:null,setMaxTakeoffMinutes:()=>{},maxLandingMinutes:null,setMaxLandingMinutes:()=>{},durationBounds:null,maxDurationMinutes:null,setMaxDurationMinutes:()=>{},
        stopOptions:[{value:"0",label:"Nonstop",count:2}], selectedStops:stops, setSelectedStops:setStops,
        airlineOptions:[], selectedAirlines:[], setSelectedAirlines:()=>{},airportOptions:[],selectedAirports:[],setSelectedAirports:()=>{},
        flightQualityOptions:[],renderFlightQualityFilter:false,selectedFlightQuality:[],setSelectedFlightQuality:()=>{},
        baggageIncludedOnly:false,setBaggageIncludedOnly:()=>{},flexibleOnly:false,setFlexibleOnly:()=>{},
        onFilterChange:()=>{},onFilterCommit:()=>{},onClear:()=>{},onFilterDecision:(group,options)=>window.fixtureEvents.push({group,...(options?{options}:{})}),
      });
    }
    require("react-dom/client").createRoot(document.getElementById("root")).render(React.createElement(Results));
  `, async page => {
    const stop = page.getByRole("checkbox", { name: /Nonstop/ });
    await stop.focus();
    await stop.press("Space");
    await expect(stop).toBeChecked();
    await stop.press("Space");
    await expect(stop).not.toBeChecked();
    const price = page.getByRole("slider", { name: "Price", exact: true });
    await price.focus();
    await price.press("ArrowLeft");
    await expect(price).not.toHaveValue("500");
    await stop.focus();
    const report = await page.evaluate(() => (window as unknown as { fixtureEvents: unknown[] }).fixtureEvents);
    assert.deepEqual(report, [
      { group: "stops", options: [{ group: "stops", options: ["0"] }] },
      { group: "stops", options: [{ group: "stops", options: [] }] },
      { group: "price" },
    ]);
  });
});
