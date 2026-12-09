import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildCarDetailsHref } from "@/lib/cars/carResults";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import type { HandoffSearchBinding } from "@/services/handoffSearchBinding";
import { makeResultHandoffAuthorizationFixture } from "@/test-support/resultHandoffAuthorizationFixture";
import type { DealsProduct } from "./dealsSearchParams";
import { createPackageHandoffTransferHandler } from "./packageHandoffTransfer";

const url = "https://staging.kurioticket.com/api/packages/handoff-transfer";

test("Package opener-free transfer authorizes a selected result once without widening its expiry or destination", async () => {
  const settings = { AUTH_SECRET: "isolated-fixture-package-signing-root", TRAVEL_PROVIDER_MODE: "staging", NEXT_PUBLIC_APP_URL: new URL(url).origin };
  const before = Object.entries(settings).map(([key]) => [key, process.env[key]] as const);
  Object.assign(process.env, settings);
  try {
    const { issueResultHandoffAuthorization } = makeResultHandoffAuthorizationFixture(() => true);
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
    const grants = Object.fromEntries(await Promise.all(Object.entries(cache).map(async ([product, entry]) => {
      const { resultHandoffAuthorization } = await issueResultHandoffAuthorization(entry.binding, entry.scope, expiresAt, new Request(url, {
        headers: { "sec-fetch-site": "same-origin", [resultHandoffProtocolHeader]: "v2" },
      }));
      assert.ok(resultHandoffAuthorization);
      return [product, resultHandoffAuthorization] as const;
    })));
    const consumed = new Set<string>();
    let scheduledCleanup = 0;
    let exchangeUnavailable = false;
    let currentUser: { userId: string } | null = null;
    const post = createPackageHandoffTransferHandler({
      selectedResult: async (product, id) => id === `selected-${product}` ? cache[product] : undefined,
      identity: async () => currentUser,
      consume: async (digest, expiry) => {
        assert.match(digest, /^[0-9a-f]{64}$/);
        assert.equal(expiry, expiresAt, "retain replay protection through the signed grant even when inventory expires sooner");
        if (exchangeUnavailable) return null;
        if (consumed.has(digest)) return false;
        consumed.add(digest);
        return true;
      },
    }, () => { scheduledCleanup++; });
    const request = (product: DealsProduct, href: string, options: { attempt?: string; site?: string | null; origin?: string; authorization?: string; id?: string } = {}) => new Request(url, {
      method: "POST", headers: { origin: options.origin ?? "null", ...(options.site === null ? {} : { "sec-fetch-site": options.site ?? "same-origin" }),
        "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ product, id: options.id ?? `selected-${product}`, href, authorization: options.authorization ?? grants[product], attempt: options.attempt ?? randomUUID() }),
    });
    const assertRejected = async (candidate: Request, expectedStatus: number) => {
      const response = await post(candidate);
      assert.equal(response.status, expectedStatus);
      assert.equal(response.headers.get("location"), null, "a failed V2 exchange cannot start a fallback provider action");
    };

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

    await assertRejected(request("car", carHref), 409);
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
    await assertRejected(request("flight", "", { site: "cross-site" }), 403);
    await assertRejected(request("flight", "", { site: null }), 403);
    await assertRejected(request("flight", "", { site: null, origin: "https://other.example" }), 403);
    assert.equal((await post(request("flight", "", { site: null, origin: new URL(url).origin }))).status, 200,
      "same-origin browsers without Fetch Metadata can still exchange an exact grant");
    await assertRejected(request("flight", "", { authorization: grants.hotel }), 409);
    await assertRejected(request("flight", "", { authorization: "malformed" }), 400);
    await assertRejected(request("flight", "", { id: "unrelated-flight" }), 409);
    exchangeUnavailable = true;
    await assertRejected(request("flight", ""), 503);
    exchangeUnavailable = false;
    currentUser = { userId: "other-account" };
    await assertRejected(request("flight", ""), 409);
    assert.equal(consumed.size, 4);
    assert.equal(scheduledCleanup, 4, "schedule cleanup only for successful first exchanges");
  } finally {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
