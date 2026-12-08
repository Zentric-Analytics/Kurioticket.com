import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { safeSavedResultReference } from "@/lib/savedActivityMetadata";
import { hasPriceAlertPublicationEvidence } from "./priceAlertPublicationEvidence";

type Scope = Parameters<typeof hasPriceAlertPublicationEvidence>[1];
const base: Scope = {
  product: "FLIGHT", searchHistoryId: "history", requestId: "3ddcb31c-65ed-4811-9b0e-b354208e9ae0",
  environment: "staging", userId: "account", visitorId: "visitor", searchQuery: {},
  occurredAt: new Date("2026-12-08T12:00:00.000Z"), now: new Date("2026-12-08T12:01:00.000Z"),
};
const resultId = "kayak-sandbox:car:opaque+outside-normalized-id-characters";
const resultRef = safeSavedResultReference(resultId);
const bindingId = "7aedc204-de29-4eff-b423-1645660ca9e7";
const offer = { id: "rate-1", bookingProviderName: "  Rental seller  ", rentalCompanyName: "Rental company" };
const binding = {
  requestId: base.requestId, bindingId, originProduct: "car", userId: base.userId,
  sessionId: "3737a64e-786a-40ab-afa9-a0d432555ccb", transport: "android", environment: base.environment,
  expiresAt: new Date("2026-12-08T12:30:00.000Z").getTime(),
};
const carRow = {
  vertical: "car", resultId, createdAt: new Date("2026-12-08T11:59:00.000Z"), expiresAt: new Date("2026-12-08T12:30:00.000Z"),
  searchContext: { handoffSearchBinding: binding }, normalizedResult: { id: resultId, offers: [offer] },
};

function fakeDatabase({ aggregate = false, foundAt = null, car = null }: {
  aggregate?: boolean; foundAt?: number | null; car?: unknown;
} = {}) {
  const searchQueries: { text: string; args: unknown[] }[] = [];
  const carKeys: string[] = [];
  const database = {
    $queryRaw: async (pieces: TemplateStringsArray, ...args: unknown[]) => {
      const text = pieces.join("?");
      searchQueries.push({ text, args });
      return text.includes("jsonb_path_exists") ? [{ published: aggregate }] : [{ publishedAt: foundAt }];
    },
    providerResultCache: { findUnique: async ({ where }: { where: { cacheKey: string } }) => {
      carKeys.push(where.cacheKey);
      return car;
    } },
  } as unknown as Parameters<typeof hasPriceAlertPublicationEvidence>[0];
  return { database, searchQueries, carKeys };
}

test("a Flight itinerary needs exact, pre-audit search publication without a synthetic selected result", async () => {
  const fixture = fakeDatabase({ aggregate: true });
  assert.equal(await hasPriceAlertPublicationEvidence(fixture.database, base), true);
  assert.equal(fixture.searchQueries.length, 1);
  const [query] = fixture.searchQueries;
  assert.match(query.text, /jsonb_path_exists/);
  assert.ok(query.args.includes(base.occurredAt.getTime()));
  assert.ok(query.args.includes("saved-search-result-publication-v1:history"));
  assert.ok(query.args.includes(base.now));
  assert.equal(await hasPriceAlertPublicationEvidence(fakeDatabase().database, base), false);
  await hasPriceAlertPublicationEvidence(fixture.database, { ...base, visitorId: "other-visitor" });
  assert.notEqual(fixture.searchQueries[1].args.at(-1), query.args.at(-1));
  assert.deepEqual(fixture.carKeys, []);
});

test("supplied Flight result membership cannot fall back to a search-wide proof", async () => {
  const fixture = fakeDatabase({ aggregate: true, foundAt: base.occurredAt.getTime() + 1 });
  const supplied = { ...base, observedResultId: "shown-flight" };
  assert.equal(await hasPriceAlertPublicationEvidence(fixture.database, supplied), false);
  assert.equal(fixture.searchQueries.length, 1);
  assert.doesNotMatch(fixture.searchQueries[0].text, /jsonb_path_exists/);
  assert.ok(fixture.searchQueries[0].args.includes(createHash("sha256").update("shown-flight").digest("hex")));
  assert.equal(await hasPriceAlertPublicationEvidence(fakeDatabase({ foundAt: base.occurredAt.getTime() }).database, supplied), true);
});

test("a Hotel alert requires the exact selected normalized result from its mutation snapshot", async () => {
  const fixture = fakeDatabase({ foundAt: base.occurredAt.getTime() });
  const scope = { ...base, product: "HOTEL" as const, resultEvidence: { resultId }, observedResultId: resultRef };
  assert.equal(await hasPriceAlertPublicationEvidence(fixture.database, { ...scope, observedResultId: "other hotel" }), false);
  assert.equal(await hasPriceAlertPublicationEvidence(fixture.database, { ...scope, observedResultId: null }), false);
  assert.equal(await hasPriceAlertPublicationEvidence(fixture.database, { ...scope, resultEvidence: undefined }), false);
  assert.deepEqual(fixture.searchQueries, []);
  assert.equal(await hasPriceAlertPublicationEvidence(fixture.database, scope), true);
  assert.equal(fixture.searchQueries.length, 1);
  assert.deepEqual(fixture.carKeys, []);
});

test("a selected Car rate requires the exact result, pre-audit bound row and actual seller", async () => {
  const scope = { ...base, product: "CAR" as const, searchQuery: { handoffBindingId: bindingId },
    resultEvidence: { resultId, offerId: offer.id, providerName: "rental seller" }, observedResultId: resultRef };
  const hit = fakeDatabase({ foundAt: base.occurredAt.getTime() - 1, car: carRow });
  assert.equal(await hasPriceAlertPublicationEvidence(hit.database, scope), true);
  assert.deepEqual(hit.carKeys, [`car:${resultId}`]);

  for (const row of [null, { ...carRow, searchContext: {} }, { ...carRow, createdAt: new Date(base.occurredAt.getTime() + 1) },
    { ...carRow, expiresAt: base.now }, { ...carRow, searchContext: { handoffSearchBinding: { ...binding, userId: "other" } } },
    { ...carRow, normalizedResult: { id: resultId, offers: [offer, offer] } },
    { ...carRow, normalizedResult: { id: resultId, offers: [{ ...offer, id: "replacement-rate" }] } },
    { ...carRow, normalizedResult: { id: resultId, offers: [{ ...offer, bookingProviderName: "Different seller" }] } }]) {
    const miss = fakeDatabase({ foundAt: base.occurredAt.getTime(), car: row });
    assert.equal(await hasPriceAlertPublicationEvidence(miss.database, scope), false);
    assert.deepEqual(miss.carKeys, [`car:${resultId}`]);
  }
  const missingMembership = fakeDatabase({ car: carRow });
  assert.equal(await hasPriceAlertPublicationEvidence(missingMembership.database, scope), false);
  assert.deepEqual(missingMembership.carKeys, []);
});
