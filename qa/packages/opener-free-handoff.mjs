import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import test from "node:test";
import { compileFunction } from "node:vm";
import { createJiti } from "jiti";
import { chromium, devices } from "playwright";
import { expect } from "@playwright/test";
import ts from "typescript";

// A loopback browser mounts the normal Package review, handoff and product
// clients. Requests hit the transfer and provider POST handlers with isolated
// inventory, supplier and write boundaries. PostgreSQL coverage is separate.
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { componentBundle } = jiti("../../src/test-support/componentBrowser.ts");
const { buildCarDetailsHref } = jiti("@/lib/cars/carResults");
const { parseCarLocationTarget } = jiti("@/lib/cars/carSearchLocationTarget");
const { createDefaultDealsSearch, parseDealsSearchParams } = jiti("@/lib/deals/dealsSearchParams");
const { buildDealsJourneyUrl } = jiti("@/lib/deals/dealsJourneyRoutes");
const { buildDealsCarInternalDetailsPath } = jiti("@/lib/deals/dealsCarDetails");
const { buildDealsSearchFingerprint, createDealsTripPlan, updateDealsTripPlan } = jiti("@/lib/deals/dealsTripPlan");
const { buildStaticCarResults } = jiti("@/services/travel/staticCarResults");
const { makeResultHandoffAuthorizationFixture } = jiti("@/test-support/resultHandoffAuthorizationFixture");
const { resolveFlightHandoff } = jiti("@/services/travel/flightHandoff");
const { resolveObservedActivityIdentity } = jiti("@/services/requestActivityIdentity");
const { prepareProviderHandoffEvidence, recordProviderHandoffActivity } = jiti("@/services/providerHandoffActivity");
const { readOperationalSearchSession, prepareOperationalSearchSession, attachOperationalSearchSession } = jiti("@/lib/operationalSearchSession");

function routeModule(file, boundaries) {
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  const exports = {};
  const load = createJiti(resolve(file), { tsconfigPaths: true });
  compileFunction(outputText, ["exports", "require"], { filename: file })(exports,
    name => boundaries[name] ?? (name.startsWith(".") ? load(name) : jiti(name)));
  return exports;
}

const bundle = componentBundle({
  "@/components/auth/OperationalHandoffProvider": "src/components/auth/OperationalHandoffProvider.tsx",
  "@/components/privacy/JourneyEventsProvider": "src/components/privacy/JourneyEventsProvider.tsx",
  Review: "src/components/results/deals/DealsReviewStage.tsx",
  Handoff: "src/components/results/deals/DealsGuidedHandoffClient.tsx",
  Redirect: "src/components/results/RedirectClient.tsx",
  Hotel: "src/components/results/HotelDetailsClient.tsx",
  Car: "src/components/results/CarDetailsClient.tsx",
  plans: "src/lib/deals/dealsTripPlanStorage.ts",
}, {
  "next-auth/react": 'exports.useSession = () => ({status:"unauthenticated", data:null});',
  "next/navigation": 'exports.useRouter=()=>({push:url=>location.assign(url),replace:url=>location.replace(url),prefetch:()=>{}});exports.usePathname=()=>location.pathname;exports.useSearchParams=()=>params ||= new URLSearchParams(location.search);let params;',
  "next/image": 'module.exports={__esModule:true,default:({unoptimized,priority,fill,...props})=>require("react").createElement("img",props)};',
  "next/dynamic": 'module.exports={__esModule:true,default:()=>()=>null};',
  "@/components/layout/LocaleProvider": 'const t={};exports.useLocale=()=>({t,locale:"en-US"});',
  "@/components/layout/RouteProgress": 'const start=()=>{};exports.useRouteProgress=()=>({start});',
  "@/components/region/RegionProvider": 'exports.useRegion=()=>({selectedCurrency:"USD",selectedOption:{currency:"USD",locale:"en-US"}});',
  "@/components/currency/CurrencyRatesProvider": 'exports.useCurrencyRates=()=>({isFallback:false,rates:{USD:1}});',
});
const bootstrap = `
  const React = require("react");
  const { OperationalHandoffProvider, useOperationalHandoff } = require("@/components/auth/OperationalHandoffProvider");
  const { JourneyEventsProvider } = require("@/components/privacy/JourneyEventsProvider");
  const { writeDealsStagedJourneyPlan } = require("plans");
  function Review() {
    const handoff = useOperationalHandoff();
    React.useEffect(() => {
      if (!writeDealsStagedJourneyPlan(fixture.plan)) throw new Error("Could not store the confirmed Package plan");
      for (const [product, authorization] of Object.entries(fixture.authorizations)) {
        handoff.captureProof()(product, [{ id: fixture.plan[product].id }], authorization);
      }
      sessionStorage.setItem("source-private-fixture", "stay in source tab");
      document.body.dataset.reviewSeeded = "true";
    }, [handoff]);
    return React.createElement(require("Review").DealsReviewStage,
      { plan: fixture.plan, search: fixture.search, now: Date.now() });
  }
  const routes = {
    review: () => React.createElement(Review),
    handoff: () => React.createElement(require("Handoff").DealsGuidedHandoffClient, { search: fixture.search }),
    redirect: () => React.createElement(require("Redirect").RedirectClient),
    hotel: () => React.createElement(require("Hotel").HotelDetailsClient, fixture),
    car: () => React.createElement(require("Car").CarDetailsClient, fixture),
  };
  require("react-dom/client").createRoot(document.getElementById("root")).render(
    React.createElement(OperationalHandoffProvider, null, React.createElement(JourneyEventsProvider, null, routes[page]())));
`;
const providerUrl = product => `https://sandbox-en-us.kayakaffiliates.com/in?fixture=${product}`;
const transferPath = "/api/packages/handoff-transfer";
const transferKey = "kt:handoff-transfer:v2";
const proofKey = "kt:handoff-proof:v2";
const operationalCookie = "kt_search_session";
const hour = 60 * 60_000;
const minute = 60_000;
const modes = {
  "hotel-flight-car": ["hotel", "flight", "car"],
  "hotel-flight": ["hotel", "flight"],
  "flight-car": ["flight", "car"],
  "hotel-car": ["hotel", "car"],
};
const contexts = [
  ["Desktop web", { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 820 } }],
  ["Mobile web", { ...devices["Pixel 7"], defaultBrowserType: undefined }],
];

async function createFixture(origin, mode) {
  const { issueResultHandoffAuthorization } = makeResultHandoffAuthorizationFixture(() => true);
  const minuteZero = Date.now() - 31 * minute;
  const searchedAt = minuteZero + 29 * minute;
  const requestHeaders = { origin, "sec-fetch-site": "same-origin", "x-kt-result-handoff-protocol": "v2" };
  const browserSearch = new Request(origin + "/api/packages/search", { method: "POST", headers: requestHeaders });
  const original = prepareOperationalSearchSession(browserSearch, minuteZero);
  assert.ok(original);
  const packageSearch = new Request(browserSearch, { headers: { ...requestHeaders, cookie: operationalCookie + "=" + original.credential } });
  assert.equal(prepareOperationalSearchSession(packageSearch, searchedAt).newCredential, false);
  const parentRequestId = randomUUID();
  const dates = { begin: "2030-11-18", end: "2030-11-21" };
  const search = {
    ...createDefaultDealsSearch(),
    submissionId: parentRequestId, mode,
    sharedDestination: "London", sharedTravelStartDate: dates.begin, sharedTravelEndDate: dates.end,
    flightOriginCode: "LOS", flightDestinationCode: "LHR", flightDepartureDate: dates.begin, flightReturnDate: dates.end, flightAdults: 2,
    hotelDestination: "London", hotelCheckIn: dates.begin, hotelCheckOut: dates.end, hotelAdults: 2, hotelRooms: 1,
    carPickupLocation: "LHR", carReturnLocation: "Victoria Station", carReturnToDifferentLocation: true,
    carPickupDate: dates.begin, carReturnDate: dates.end, carPickupTime: "09:30", carReturnTime: "16:30", carDriverAge: "30",
  };
  const pickup = { id: "lhr", kind: "airport", primaryLabel: "Heathrow Airport", supportingLabel: "London",
    submittedValue: "LHR", codes: { iata: "LHR" }, providerBindings: [], verification: "catalogue-only",
    selectionToken: "isolated-package-fixture-pickup-token" };
  const dropoff = { id: "london-victoria", kind: "rental-area", primaryLabel: "Victoria Station", supportingLabel: "London",
    submittedValue: "Victoria Station", providerBindings: [], verification: "catalogue-only",
    selectionToken: "isolated-package-fixture-dropoff-token" };
  const carSearch = { pickupLocation: "LHR", dropoffLocation: "Victoria Station", pickupDate: dates.begin, pickupTime: "09:30",
    dropoffDate: dates.end, dropoffTime: "16:30", driverAge: "30", pickupLocationTarget: pickup, dropoffLocationTarget: dropoff };
  Object.assign(search, { carPickupLinked: false, carDatesLinked: false, carPickupSelection: JSON.stringify(pickup), carReturnSelection: JSON.stringify(dropoff) });
  const entries = Object.fromEntries(await Promise.all(modes[mode].map(async product => {
    const generation = { id: randomUUID() };
    const id = `kayak-sandbox:${generation.id}:${product}-fixture`;
    const binding = { requestId: randomUUID(), bindingId: randomUUID(), originProduct: product, userId: null,
      sessionId: original.reference.id, transport: "web", environment: "staging", expiresAt: searchedAt + hour,
      packageComponent: { parentRequestId, stage: product } };
    const expiresAt = searchedAt + ({ hotel: 30, flight: 18, car: 12 })[product] * minute;
    const authorization = await issueResultHandoffAuthorization(binding, "search", expiresAt, packageSearch);
    assert.ok(authorization.resultHandoffAuthorization);
    return [product, { id, binding, generation, expiresAt, authorization }];
  })));
  const plan = updateDealsTripPlan(createDealsTripPlan({ mode, searchFingerprint: buildDealsSearchFingerprint(search),
    resultsPath: "/packages/results" }, searchedAt), Object.fromEntries(modes[mode].map(product => {
    const common = { id: entries[product].id, provider: "KAYAK sandbox", sourcePrice: 180, sourceCurrency: "USD", resultReceivedAt: searchedAt };
    const selection = product === "hotel" ? {
      ...common, name: "Package Hotel Fixture", location: "London", checkIn: dates.begin, checkOut: dates.end,
      detailsPath: `/hotels/details/${encodeURIComponent(common.id)}?${new URLSearchParams({ destination: "London", checkIn: dates.begin, checkOut: dates.end, guests: "2", rooms: "1" })}`,
    } : product === "flight" ? {
      ...common, airline: "Package Air Fixture", origin: "LOS", destination: "LHR",
      departure: dates.begin + "T10:00:00Z", arrival: dates.begin + "T16:30:00Z", duration: "6h 30m",
    } : {
      ...common, rentalCompany: "Package Rentals Fixture", modelName: "Fixture Compact", categoryLabel: "Compact",
      pickupLocation: pickup.primaryLabel, returnLocation: dropoff.primaryLabel, pickupDate: carSearch.pickupDate,
      pickupTime: carSearch.pickupTime, dropoffDate: carSearch.dropoffDate, dropoffTime: carSearch.dropoffTime,
      detailsPath: buildCarDetailsHref(common.id, carSearch),
    };
    return [product, selection];
  })), searchedAt);
  if (plan.car) assert.equal(buildDealsCarInternalDetailsPath(plan.car.id, search), plan.car.detailsPath);
  const hotel = entries.hotel && { id: entries.hotel.id, provider: "KAYAK sandbox", name: plan.hotel.name, location: "London",
    inventoryKind: "bookable", currency: "USD", pricePerNight: 60, totalPrice: 180, rating: 4, amenities: [],
    partnerRedirectUrl: providerUrl("hotel"), bookingUrl: providerUrl("hotel"), recommendationReasons: [], badges: [] };
  const flight = entries.flight && { id: entries.flight.id, provider: "KAYAK sandbox", partnerRedirectUrl: providerUrl("flight"),
    bookingUrl: providerUrl("flight"), price: 180, currency: "USD", originAirport: "LOS", destinationAirport: "LHR" };
  const carBase = entries.car && buildStaticCarResults({ ...carSearch, dropoffLocation: "LHR" })[0];
  assert.ok(!entries.car || carBase, "static display fixture is missing");
  const car = carBase && { ...carBase, id: entries.car.id, inventorySource: "kayak-sandbox",
    rentalCompanyName: plan.car.rentalCompany, modelName: plan.car.modelName, returnLocation: dropoff.primaryLabel,
    offers: [{ ...carBase.offers[0], id: `${entries.car.id}:exact-rate`, bookingUrl: providerUrl("car") }] };
  const authorizationResponses = Object.fromEntries(modes[mode].map(product => [product, entries[product].authorization]));
  return { parentRequestId, original, entries, search, plan, carSearch, hotel, flight, car, authorizationResponses };
}

function pageHtml(page, fixture) {
  const json = value => JSON.stringify(value).replaceAll("<", "\\u003c");
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><main id="root"></main>
  <script>const page=${json(page)},fixture=${json(fixture)};</script><script src="/fixture.js" defer></script>`;
}

test("December 5 Package continuation", async t => {
  process.env.AUTH_SECRET = "local-package-browser-only-operational-signing-key";
  process.env.TRAVEL_PROVIDER_MODE = "staging";
  const consumed = new Set();
  const accepted = [];
  const transfers = [];
  const optionalEvents = [];
  let optionalLookups = 0;
  const unexpected = [];
  let fixture;
  let origin;
  const liveExact = (product, id, at = Date.now()) => {
    const entry = fixture.entries[product];
    if (entry?.id === id && entry.expiresAt > at) return entry;
  };
  const identity = (request, _resolve, beforeVisitor) => resolveObservedActivityIdentity(request, {
    web: async () => null,
    mobile: async () => null,
    visitor: async () => { optionalLookups += 1; return null; },
  }, beforeVisitor);
  const recorder = (request, activity, _deps, evidence) => recordProviderHandoffActivity(request, activity, {
    identity,
    redirect: async input => {
      accepted.push({ input, session: readOperationalSearchSession(request, evidence.acceptedAt),
        protocol: request.headers.get("x-kt-result-handoff-protocol") });
      return { id: randomUUID(), visitorId: null, userId: null, created: true };
    },
    event: async event => { optionalEvents.push(event); },
    journey: async event => { optionalEvents.push(event); },
  }, evidence);
  const inventory = {
    getHotelHandoffResult: async id => {
      const entry = liveExact("hotel", id);
      return entry && { ...entry, hotel: fixture.hotel, authorization: { binding: entry.binding, legacyExpiresAt: +fixture.original.reference.expiresAt } };
    },
    getProviderResultWithContext: async (product, id) => {
      const entry = liveExact(product, id);
      return product === "car" && entry ? { result: fixture.car, expiresAt: new Date(entry.expiresAt),
        searchContext: { ...fixture.carSearch, handoffSearchBinding: entry.binding } } : null;
    },
    getProviderResult: async () => null,
  };
  const deferred = [];
  const routeBoundaries = {
    "next/server": { NextResponse: class extends Response {}, after: callback => deferred.push(callback) },
    "@/services/travel/providerResultCache": inventory,
    "@/services/providerHandoffActivity": {
      prepareProviderHandoffEvidence: (request, activity, evidence) => prepareProviderHandoffEvidence(request, activity, evidence, identity),
      recordProviderHandoffActivity: recorder,
    },
  };
  const cache = {
    getHotelHandoffFromCache: () => null,
    getFlightHandoffFromCache: async id => {
      const entry = liveExact("flight", id);
      return entry && { ...entry, flight: fixture.flight, authorizationScope: "search" };
    },
  };
  const { POST: redirect } = routeModule("src/app/api/redirect/route.ts", {
    ...routeBoundaries,
    "@/lib/searchCache": cache,
    "@/services/travel/flightRedirectHandoff": { revalidateFlightRedirectHandoff: async ({ cachedOffer }) =>
      ({ status: "ready", offer: cachedOffer, handoff: resolveFlightHandoff(cachedOffer) }) },
  });
  const { POST: carHandoff } = routeModule("src/app/api/cars/handoff/route.ts", routeBoundaries);
  const { createPackageHandoffTransferHandler } = routeModule("src/lib/deals/packageHandoffTransfer.ts", {
    "@/lib/searchCache": cache,
    "@/services/travel/providerResultCache": inventory,
    "@/lib/web-api-auth": { resolveOptionalWebApiSession: async () => null },
    "@/lib/prisma": { getOptionalPrisma: () => ({ $transaction: async run => run({
      $executeRaw: async () => undefined,
      providerResultCache: { createMany: async ({ data: [{ cacheKey }] }) => {
        if (consumed.has(cacheKey)) return { count: 0 };
        consumed.add(cacheKey);
        return { count: 1 };
      } },
    }) }) },
  });
  const transfer = createPackageHandoffTransferHandler();
  const local = createServer(async (incoming, outgoing) => {
    try {
      const url = new URL(incoming.url, origin);
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const req = new Request(url, { method: incoming.method, headers: incoming.headers,
        ...(body.length ? { body } : {}) });
      let response;
      if (url.pathname === "/fixture.js") {
        response = new Response(`${bundle}\n${bootstrap}`, { headers: {
          "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "private, max-age=300",
        } });
      } else if (url.pathname === transferPath) {
        response = await transfer(req);
        transfers.push({ body: body.toString(), status: response.status, origin: incoming.headers.origin,
          site: incoming.headers["sec-fetch-site"], referer: incoming.headers.referer, csp: response.headers.get("content-security-policy"),
          cookie: response.headers.get("set-cookie") });
      } else if (url.pathname === "/api/redirect") {
        response = await redirect(req);
        for (const run of deferred.splice(0)) await run();
      } else if (url.pathname === "/api/cars/handoff") {
        response = await carHandoff(req);
      } else if (url.pathname === "/api/fixture/replacement") {
        response = attachOperationalSearchSession(new Response(null, { status: 204 }), prepareOperationalSearchSession(req));
      } else if (url.pathname === "/api/hotels/details" && url.searchParams.get("id") === fixture.hotel?.id) {
        response = Response.json({ hotel: fixture.hotel });
      } else if (url.pathname === "/api/price-alerts" && incoming.method === "GET") {
        response = Response.json({ error: "Login is required to view price alerts." }, { status: 401 });
      } else if (url.pathname === "/packages/journey/review") {
        response = new Response(pageHtml("review", { plan: fixture.plan, search: parseDealsSearchParams(url.searchParams), authorizations: fixture.authorizationResponses }));
      } else if (url.pathname === "/packages/handoff" && url.searchParams.get("journey") === "guided") {
        response = new Response(pageHtml("handoff", { search: parseDealsSearchParams(url.searchParams) }));
      } else if (url.pathname === "/redirect") {
        response = new Response(pageHtml("redirect", {}));
      } else if (decodeURIComponent(url.pathname) === `/hotels/details/${fixture.hotel?.id}`) {
        response = new Response(pageHtml("hotel", { id: fixture.hotel.id, searchContext: Object.fromEntries(url.searchParams) }));
      } else if (decodeURIComponent(url.pathname) === `/cars/details/${fixture.car?.id}`) {
        const query = Object.fromEntries(url.searchParams);
        const search = { ...query, pickupLocationTarget: parseCarLocationTarget(query.pickupLocationTarget),
          dropoffLocationTarget: parseCarLocationTarget(query.dropoffLocationTarget) };
        assert.deepEqual(search, fixture.carSearch);
        response = new Response(pageHtml("car", { car: fixture.car, search, resultsHref: "/cars/results" }));
      } else if (url.pathname === "/favicon.ico" || /\.(?:svg|png|jpeg|jpg|webp)$/.test(url.pathname)) {
        response = new Response(null, { status: 204 });
      } else {
        unexpected.push(url.pathname);
        response = new Response(null, { status: 404 });
      }
      const headers = Object.fromEntries(response.headers);
      if (!url.pathname.startsWith("/api/") && url.pathname !== "/fixture.js") headers["content-type"] = "text/html; charset=utf-8";
      outgoing.writeHead(response.status, headers);
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      unexpected.push(String(error));
      outgoing.writeHead(500).end();
    }
  });
  await new Promise(resolve => local.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${local.address().port}`;
  process.env.NEXT_PUBLIC_APP_URL = origin;
  const browser = await chromium.launch({ executablePath: process.env.PACKAGE_QA_CHROMIUM, headless: true });
  try {
    for (const [platform, options] of contexts) {
      for (const [mode, products] of Object.entries(modes)) {
        for (const replacement of mode === "hotel-flight-car" ? [false, true] : [false]) {
          await t.test(`${platform}, ${mode}, ${replacement ? "live replacement cookie" : "no operational cookie"}`, async scenario => {
            fixture = await createFixture(origin, mode);
            const context = await browser.newContext({ ...options, serviceWorkers: "block" });
            context.setDefaultTimeout(12000);
            const beforeUnexpected = unexpected.length;
            const errors = [];
            context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
            await context.route(/^(?:https?:\/\/)(?!127\.0\.0\.1:)/, route => {
              const isProvider = products.some(product => route.request().url() === providerUrl(product));
              return isProvider ? route.fulfill({ contentType: "text/html", body: "<h1>Isolated provider destination</h1>" }) : route.abort();
            });
            try {
              const before = accepted.length;
              await context.addCookies([{ name: "kt_analytics_denied", value: "1", url: origin }]);
              const source = await context.newPage();
              await source.goto(origin + buildDealsJourneyUrl("review", fixture.search));
              await expect(source.locator("body")).toHaveAttribute("data-review-seeded", "true");
              let currentCookie;
              if (replacement) {
                assert.equal(await source.evaluate(async () => (await fetch("/api/fixture/replacement", { method: "POST" })).status), 204);
                currentCookie = (await context.cookies()).find(cookie => cookie.name === operationalCookie);
                assert.ok(currentCookie);
                assert.notEqual(currentCookie.value, fixture.original.credential);
              }
              await source.getByRole("link", { name: "Continue", exact: true }).click();
              await expect(source).toHaveURL(/\/packages\/handoff\?.*journey=guided/);
              await expect(source.locator("[data-deals-guided-handoff-ready]")).toBeVisible();
              assert.equal(await source.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? "[]").length, proofKey), products.length);
              for (const [index, product] of products.entries()) {
                const entry = fixture.entries[product];
                const transferCount = transfers.length;
                const [destination] = await Promise.all([context.waitForEvent("page"), source.locator(`#provider-step-${product}-action`).click()]);
                if (product === "flight") {
                  await expect(destination).toHaveURL(/\/redirect\?id=/);
                } else {
                  await expect(destination).toHaveURL(product === "hotel" ? /\/hotels\/details\// : /\/cars\/details\//);
                }
                assert.equal(transfers.length, transferCount + 1, "the Package action must make a real transfer POST");
                const exchanged = transfers.at(-1);
                assert.equal(exchanged.status, 200);
                await destination.waitForFunction(key => Boolean(sessionStorage.getItem(key)), proofKey);
                assert.equal(await destination.evaluate(key => sessionStorage.getItem(key), transferKey), null);
                const state = await destination.evaluate(key => ({
                  opener: window.opener, source: sessionStorage.getItem("source-private-fixture"),
                  entries: JSON.parse(sessionStorage.getItem(key) ?? "null"),
                }), proofKey);
                assert.equal(state.opener, null);
                assert.equal(state.source, null);
                assert.deepEqual(state.entries, [{ product, ids: [entry.id], proof: entry.authorization.resultHandoffAuthorization,
                  expiresAt: entry.expiresAt, owner: "guest" }]);
                assert.ok(!destination.url().includes(entry.authorization.resultHandoffAuthorization));
                if (product === "hotel") {
                  const offer = destination.locator("[data-provider-offer] button").filter({ hasText: /view deal/i }).first();
                  const [provider] = await Promise.all([context.waitForEvent("page"), offer.click()]);
                  await expect(provider).toHaveURL(providerUrl("hotel"));
                  await provider.close();
                } else if (product === "car") {
                  const continueDeal = destination.locator(platform === "Mobile web" ? "[data-mobile-car-dock-action] a" : "a[data-car-details-desktop-deal-cta]").first();
                  const [provider] = await Promise.all([context.waitForEvent("page"), continueDeal.click()]);
                  await expect(provider).toHaveURL(providerUrl("car"));
                  await provider.close();
                } else {
                  await expect(destination).toHaveURL(providerUrl("flight"));
                }
                await expect.poll(() => accepted.length).toBe(before + index + 1);
                const { input, session, protocol } = accepted[before + index];
                assert.equal(protocol, "v2");
                assert.equal(input.operationalRequestId, entry.binding.requestId);
                assert.equal(input.resultId, entry.id);
                assert.equal(input.verifiedSearch.bindingId, entry.binding.bindingId);
                assert.deepEqual(input.acceptedSearchResult.selection.generation, entry.generation);
                assert.equal(input.acceptedSearchResult.version, 2);
                assert.equal(input.acceptedSearchResult.authorization.expiresAtMs, entry.expiresAt);
                assert.ok(input.acceptedSearchResult.acceptedAtMs > +fixture.original.reference.expiresAt);
                assert.ok(input.acceptedSearchResult.acceptedAtMs < entry.expiresAt);
                if (product === "car") assert.equal(input.acceptedSearchResult.selection.rateId, fixture.car.offers[0].id);
                assert.equal(input.handoffDevice.platform, platform === "Desktop web" ? "desktop" : "mobile");
                assert.equal(input.originatingGuestSessionId, fixture.original.reference.id);
                assert.equal(input.visitorId, null);
                assert.equal(session?.id, replacement ? currentCookie.value.split(".")[1] : undefined);
                assert.equal(input.operationalSessionId, session?.id);
                assert.equal(exchanged.origin, "null");
                assert.equal(exchanged.site, "same-origin");
                assert.equal(exchanged.referer, undefined);
                assert.equal(exchanged.cookie, null);
                assert.match(exchanged.csp, /script-src 'nonce-/);
                if (product === "car" && mode === "hotel-flight-car") {
                  const replayStatus = await source.evaluate(async ({ path, body }) => (await fetch(path, {
                    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body,
                  })).status, { path: transferPath, body: exchanged.body });
                  assert.equal(replayStatus, 409);
                }
                await destination.close();
              }
              const afterCookie = (await context.cookies()).find(cookie => cookie.name === operationalCookie);
              assert.deepEqual(afterCookie, currentCookie);
              assert.deepEqual(optionalEvents, []);
              assert.equal(optionalLookups, 0);
              assert.deepEqual(errors, []);
              assert.deepEqual(unexpected.slice(beforeUnexpected), []);
            } catch (error) {
              if (errors.length || unexpected.length > beforeUnexpected) scenario.diagnostic(JSON.stringify({ errors, unexpected: unexpected.slice(beforeUnexpected) }));
              throw error;
            } finally {
              await context.close();
            }
          });
        }
      }
    }
    assert.equal(consumed.size, accepted.length);
    await t.test("unavailable transfer storage stops provider navigation", async () => {
      fixture = await createFixture(origin, "hotel-flight");
      const context = await browser.newContext({ serviceWorkers: "block" });
      try {
        await context.route(/^(?:https?:\/\/)(?!127\.0\.0\.1:)/, route => route.abort());
        await context.addInitScript(key => {
          const set = Storage.prototype.setItem;
          Storage.prototype.setItem = function (name, value) {
            if (name === key) throw new DOMException("Fixture blocks transfer storage", "QuotaExceededError");
            return set.call(this, name, value);
          };
        }, transferKey);
        const previousAccepted = accepted.length;
        const source = await context.newPage();
        await source.goto(origin + buildDealsJourneyUrl("review", fixture.search));
        await expect(source.locator("body")).toHaveAttribute("data-review-seeded", "true");
        await source.getByRole("link", { name: "Continue", exact: true }).click();
        const [destination] = await Promise.all([context.waitForEvent("page"), source.locator("#provider-step-flight-action").click()]);
        await expect(destination.locator("#transfer-error")).toBeVisible();
        await expect(destination).toHaveURL(origin + transferPath);
        assert.equal(accepted.length, previousAccepted);
      } finally {
        await context.close();
      }
    });
  } finally {
    await browser.close();
    await new Promise(resolve => local.close(resolve));
  }
});
