import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { providerHandoffSourcePage } from "@/lib/providerHandoffSourcePage";
import { createProviderHandoffStore, handoffTrackingId, providerHandoffKey } from "./providerHandoffStore";

test("handoff tracking accepts only opaque UUIDs without manufacturing missing search context", () => {
  const id = randomUUID();
  assert.equal(handoffTrackingId(id.toUpperCase()), id);
  for (const invalid of [undefined, null, "", "search-for-lagos", "/hotels?token=secret", {}, 12]) {
    assert.equal(handoffTrackingId(invalid), undefined);
  }
});

test("handoff sources preserve published client aliases and normalize reviewed product routes", () => {
  assert.equal(providerHandoffSourcePage("flight", "flight_details"), "/flight_details");
  assert.equal(providerHandoffSourcePage("flight", "native_flight_details"), "/native_flight_details");
  assert.equal(providerHandoffSourcePage("hotel", "hotel_details"), "/hotel_details");
  assert.equal(providerHandoffSourcePage("hotel", "native_hotel_details"), "/native_hotel_details");
  assert.equal(providerHandoffSourcePage("hotel", "redirect_confirmation"), "/redirect_confirmation");
  assert.equal(providerHandoffSourcePage("car", "car-results"), "/car-results");
  assert.equal(providerHandoffSourcePage("car", "car-details"), "/car-details");
  assert.equal(providerHandoffSourcePage("flight", "/flights/details/provider-result?token=private"), "/flights/details");
  assert.equal(providerHandoffSourcePage("flight", "/hotels/details"), undefined);
  assert.equal(providerHandoffSourcePage("hotel", "/account/customer-reference"), undefined);
  assert.equal(providerHandoffSourcePage("hotel", { path: "/hotels/details" }), undefined);
});

test("handoff retry keys are scoped to the verified visitor or account", () => {
  const handoffId = randomUUID();
  const guest = { handoffId, visitorId: "visitor-a", userId: null };
  assert.equal(providerHandoffKey(guest), providerHandoffKey({ ...guest, userId: "newly-linked-account" }));
  assert.notEqual(providerHandoffKey(guest), providerHandoffKey({ ...guest, visitorId: "visitor-b" }));
  assert.notEqual(providerHandoffKey(guest), providerHandoffKey({ ...guest, visitorId: null, userId: "account-a" }));
  assert.notEqual(providerHandoffKey({ ...guest, visitorId: null, userId: "account-a" }), providerHandoffKey({ ...guest, visitorId: null, userId: "account-b" }));
  assert.match(providerHandoffKey(guest)!, /^[a-f0-9]{64}$/);
  assert.equal(providerHandoffKey({ ...guest, handoffId: undefined }), null);
  assert.equal(providerHandoffKey({ ...guest, handoffId: "not-a-uuid" }), null);
});

test("missing optional storage leaves the provider action independent", async () => {
  const store = createProviderHandoffStore(() => null);
  assert.equal(await store.recordRedirect({ type: "hotel", provider: "Test provider", resultId: "offer-1",
    sourcePage: "hotel-details", destinationUrl: "https://provider.example/offer", visitorId: null, userId: null }), null);
});

test("durable result evidence links delayed history and deduplicates retries independently of the current session", async () => {
  const requestId = randomUUID();
  const bindingId = randomUUID();
  const userId = "same-account";
  const logs = new Map<string, { id: string; userId: string | null; visitorId: string | null; type: string; provider: string; metadata: Record<string, unknown> }>();
  let historyAvailable = false;
  const search = { id: "original-search", userId, visitorId: null, type: "FLIGHT", query: { handoffBindingId: bindingId, environment: "production" } };
  const db = {
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback({
      $executeRaw: async () => 1,
      searchHistory: { findUnique: async () => historyAvailable ? search : null },
      redirectLog: {
        findUnique: async ({ where }: { where: { handoffKey?: string; id?: string } }) =>
          where.id ? [...logs.values()].find(row => row.id === where.id) : logs.get(where.handoffKey!),
        create: async ({ data }: { data: Omit<(typeof logs extends Map<string, infer Row> ? Row : never), "id"> & { handoffKey: string } }) => {
          const row = { ...data, id: "handoff-" + (logs.size + 1) };
          logs.set(data.handoffKey, row);
          return row;
        },
      },
    }),
  } as unknown as NonNullable<Parameters<typeof createProviderHandoffStore>[0] extends () => infer DB ? DB : never>;
  const store = createProviderHandoffStore(() => db, async () => { historyAvailable = true; });
  const attempt = { type: "flight" as const, userId, visitorId: null, handoffId: randomUUID(), resultId: "flight-offer",
    provider: "Fixture provider", destinationUrl: "https://provider.example/verified", resultBindingId: bindingId,
    verifiedSearch: { requestId, bindingId, owner: "registered" as const } };
  assert.equal((await store.recordRedirect(attempt))?.searchHistoryId, "original-search");
  const saved = [...logs.values()][0].metadata;
  assert.equal(saved.operationalRequestId, requestId);
  assert.equal(saved.requestId, undefined);
  assert.equal(saved.correlationReason, "search_persistence_pending");
  assert.deepEqual(saved.verifiedSearchResult, { version: 1, bindingId, owner: "registered" });
  const retry = await store.recordRedirect({ ...attempt, operationalSessionId: randomUUID() });
  assert.equal(retry?.created, false);
  assert.equal(retry?.searchHistoryId, "original-search");
  assert.equal(logs.size, 1);
  assert.equal((await store.recordRedirect({ ...attempt, handoffId: randomUUID() }))?.created, true);
  assert.equal(logs.size, 2);
  const rejected = await store.recordRedirect({ ...attempt, handoffId: randomUUID(),
    verifiedSearch: { ...attempt.verifiedSearch, bindingId: randomUUID() } });
  assert.equal(rejected?.correlation, "rejected");
});

test("anonymous receipt keeps verified origin apart from observed continuity and checks delayed history", async t => {
  const mode = process.env.TRAVEL_PROVIDER_MODE;
  process.env.TRAVEL_PROVIDER_MODE = "staging";
  t.after(() => {
    if (mode === undefined) delete process.env.TRAVEL_PROVIDER_MODE; else process.env.TRAVEL_PROVIDER_MODE = mode;
  });
  const requestId = randomUUID();
  const bindingId = randomUUID();
  const originalId = randomUUID();
  const replacementId = randomUUID();
  const logs: Record<string, unknown>[] = [];
  let storedSearch: Record<string, unknown> | null = null;
  let searchSessionId = originalId;
  const db = {
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback({
      $executeRaw: async () => 1, $queryRaw: async () => [{ conflicts: false }],
      handoffSearchOwnerClaim: { findUnique: async () => null },
      searchHistory: { findUnique: async ({ where }: { where: { requestId: string } }) => {
        assert.equal(where.requestId, requestId);
        return storedSearch;
      } },
      redirectLog: { findUnique: async () => ({ userId: null, visitorId: null }),
        create: async ({ data }: { data: { metadata: Record<string, unknown> } }) => {
          logs.push(data.metadata);
          return { id: `redirect-${logs.length}` };
        },
      },
    }),
  } as unknown as NonNullable<ReturnType<Parameters<typeof createProviderHandoffStore>[0]>>;
  const store = createProviderHandoffStore(() => db, async () => {
    storedSearch = { id: "original-search", userId: null, visitorId: null, type: "CAR",
      query: { handoffBindingId: bindingId, environment: "staging", operationalSessionId: searchSessionId } };
  });
  const attempt = { type: "car" as const, userId: null, visitorId: null, resultId: "exact-selected-car",
    provider: "Fixture provider", destinationUrl: "https://provider.example/exact", resultBindingId: bindingId,
    verifiedSearch: { requestId, bindingId, owner: "guest" as const }, originatingGuestSessionId: originalId,
    applicationSource: "WEB" as const, handoffDevice: { version: 1 as const, platform: "mobile" as const },
    requestedAt: 1_800_000_000_000 };
  const linked = await store.recordRedirect(attempt);
  assert.equal(linked?.correlation, "linked");
  assert.equal(linked?.searchHistoryId, "original-search");
  assert.equal(logs[0].originatingGuestSessionId, originalId);
  assert.equal(logs[0].operationalSessionId, undefined);
  assert.equal(logs[0].correlationReason, "search_persistence_pending");
  assert.deepEqual(logs[0].handoffDevice, { version: 1, platform: "mobile" });
  const replacement = { ...attempt, operationalSessionId: replacementId, operationalSessionExpiresAtMs: 1_800_000_003_000 };
  assert.equal((await store.recordRedirect(replacement))?.correlation, "linked");
  assert.equal(logs[1].originatingGuestSessionId, originalId);
  assert.equal(logs[1].operationalSessionId, replacementId);
  assert.equal(logs[1].operationalSessionExpiresAtMs, replacement.operationalSessionExpiresAtMs);
  searchSessionId = replacementId;
  storedSearch = null;
  assert.equal((await store.recordRedirect(replacement))?.correlation, "rejected");
  assert.equal(logs[2].originatingGuestSessionId, originalId);
  assert.equal(logs[2].correlationReason, "search_persistence_pending");
  assert.equal((await store.recordRedirect(replacement))?.correlation, "rejected");
  assert.equal(logs[3].originatingGuestSessionId, undefined);
  assert.equal(logs[3].operationalRequestId, undefined);
  assert.equal(logs[3].verifiedSearchResult, undefined);
  assert.equal(logs[3].handoffDevice, undefined);
  assert.equal(logs[3].correlationReason, "conflicting_evidence");
});
