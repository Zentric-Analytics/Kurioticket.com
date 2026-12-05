import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildCarDetailsHref } from "@/lib/cars/carResults";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import type { HandoffSearchBinding } from "@/services/handoffSearchBinding";
import { issueResultHandoffAuthorization } from "@/services/resultHandoffAuthorization";
import type { DealsProduct } from "./dealsSearchParams";
import { createPackageHandoffTransferHandler } from "./packageHandoffTransfer";

const url = "https://staging.kurioticket.com/api/packages/handoff-transfer";

test("Package opener-free transfer authorizes a selected result once without widening its expiry or destination", async () => {
  const before = { mode: process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE, key: process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET };
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE = "issue";
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = "independent-fixture-package-result-handoff-secret";
  try {
    const expiresAt = Date.now() + 60_000;
    const carSearch = {
      pickupLocation: "CDG", dropoffLocation: "Paris Gare de Lyon", pickupDate: "2027-01-01", pickupTime: "10:00",
      dropoffDate: "2027-01-02", dropoffTime: "11:30", driverAge: "35",
      pickupLocationTarget: {
        id: "airport:CDG", kind: "airport" as const, primaryLabel: "Charles de Gaulle Airport", supportingLabel: "Paris, France",
        submittedValue: "CDG", codes: { iata: "CDG" }, providerBindings: [], verification: "verified" as const, selectionToken: "fixture-airport-selection-token",
      },
      dropoffLocationTarget: {
        id: "rental-area:gare-de-lyon", kind: "rental-area" as const, primaryLabel: "Gare de Lyon", supportingLabel: "Paris, France",
        submittedValue: "Paris Gare de Lyon", providerBindings: [], verification: "verified" as const, selectionToken: "fixture-rental-area-selection-token",
      },
    };
    const carHref = buildCarDetailsHref("selected-car", carSearch);
    const makeBinding = (product: DealsProduct): HandoffSearchBinding => ({
      requestId: randomUUID(), bindingId: randomUUID(), originProduct: product, userId: null, sessionId: randomUUID(),
      transport: "web", environment: getPublicEnvironment(), expiresAt: Date.now() - 1,
      packageComponent: { parentRequestId: randomUUID(), stage: product },
    });
    const cache = {
      flight: { binding: makeBinding("flight"), expiresAt, scope: "search" },
      hotel: { binding: makeBinding("hotel"), expiresAt: expiresAt - 3000, scope: "search" },
      car: { binding: makeBinding("car"), expiresAt: Date.now() - 1, scope: "search", carDetailsPath: carHref },
    };
    const grants = Object.fromEntries(Object.entries(cache).map(([product, entry]) => [product, issueResultHandoffAuthorization(entry.binding, entry.scope, expiresAt, new Request(url, {
      headers: { "sec-fetch-site": "same-origin", [resultHandoffProtocolHeader]: "v2" },
    })).resultHandoffAuthorization!]));
    assert.ok(Object.values(grants).every(Boolean));
    delete process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE;
    const consumed = new Set<string>();
    let scheduledCleanup = 0;
    let currentUser: { userId: string } | null = null;
    const post = createPackageHandoffTransferHandler({
      selectedResult: async (product, id) => id === `selected-${product}` ? cache[product] : undefined,
      identity: async () => currentUser,
      consume: async (digest, expiry) => {
        assert.match(digest, /^[0-9a-f]{64}$/);
        assert.equal(expiry, expiresAt, "retain replay protection through the signed grant even when inventory expires sooner");
        if (consumed.has(digest)) return false;
        consumed.add(digest);
        return true;
      },
    }, () => { scheduledCleanup++; });
    const request = (product: DealsProduct, href: string, options: { attempt?: string; site?: string | null; authorization?: string; id?: string } = {}) => new Request(url, {
      method: "POST", headers: { origin: "null", ...(options.site === null ? {} : { "sec-fetch-site": options.site ?? "same-origin" }),
        "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ product, id: options.id ?? `selected-${product}`, href, authorization: options.authorization ?? grants[product], attempt: options.attempt ?? randomUUID() }),
    });

    const attempt = randomUUID();
    const first = await post(request("flight", "https://untrusted.example/", { attempt }));
    assert.equal(first.status, 200);
    assert.match(first.headers.get("cache-control") ?? "", /no-store/);
    assert.match(first.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
    const html = await first.text();
    assert.match(html, /kt:handoff-transfer:v2/);
    assert.match(html, /location\.replace\("\/redirect\?id=selected-flight&type=flight"\)/);
    assert.doesNotMatch(html, /untrusted\.example/);
    assert.equal((await post(request("flight", "", { attempt }))).status, 409);

    const hotel = await post(request("hotel", "/hotels/details/selected-hotel?guests=1&correlationProof=never-forward"));
    assert.equal(hotel.status, 200);
    assert.doesNotMatch(await hotel.text(), /never-forward/);
    assert.equal((await post(request("hotel", "/hotels/details/%E0%A4%A"))).status, 400);
    assert.equal((await post(request("hotel", "/hotels/details/other-hotel"))).status, 400);

    const expiredCar = await post(request("car", carHref));
    assert.equal(expiredCar.status, 303, "expired recording evidence does not block the existing details action");
    assert.equal(expiredCar.headers.get("location"), carHref);
    cache.car.expiresAt = expiresAt;
    const carAttempt = randomUUID();
    for (const href of [
      `${carHref}&authorization=never-forward`,
      `${carHref}&offerId=other-rate`,
      `${carHref}&driverAge=35`,
      `https://external.example${carHref}`,
      carHref.replace("/selected-car?", "/another-car?"),
      carHref.replace("/selected-car?", "/extra/../selected-car?"),
      carHref.replace("driverAge=35", "driverAge=36"),
      carHref.replace("fixture-rental-area-selection-token", "spoofed-rental-area-selection-token"),
      carHref.replace("pickupLocation=CDG", "pickupLocation=ORY"),
      carHref.replace(/&dropoffLocationTarget=[^&]+/, ""),
      buildCarDetailsHref("selected-car", { ...carSearch, pickupTime: "10:30" }),
    ]) assert.equal((await post(request("car", href, { attempt: carAttempt }))).status, 400, href);
    const car = await post(request("car", carHref, { attempt: carAttempt }));
    assert.equal(car.status, 200, "refused paths must not consume the exact valid attempt");
    assert.ok((await car.text()).includes(`location.replace(${JSON.stringify(carHref)})`));
    assert.equal((await post(request("car", carHref, { attempt: carAttempt }))).status, 409);
    assert.equal((await post(request("flight", "", { site: "cross-site" }))).status, 403);
    const olderBrowser = await post(request("flight", "", { site: null }));
    assert.equal(olderBrowser.status, 303);
    assert.equal(olderBrowser.headers.get("location"), "/redirect?id=selected-flight&type=flight");
    assert.equal(await olderBrowser.text(), "");
    assert.equal((await post(request("flight", "", { authorization: grants.hotel }))).status, 303);
    assert.equal((await post(request("flight", "", { id: "unrelated-flight" }))).status, 303);
    currentUser = { userId: "other-account" };
    assert.equal((await post(request("flight", ""))).status, 303, "post-expiry sign-in does not inherit the guest authorization");
    assert.equal(consumed.size, 3);
    assert.equal(scheduledCleanup, 3, "schedule cleanup only for successful first exchanges");
  } finally {
    if (before.mode === undefined) delete process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE;
    else process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE = before.mode;
    if (before.key === undefined) delete process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET;
    else process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = before.key;
  }
});
