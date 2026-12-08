import assert from "node:assert/strict";
import test from "node:test";
import { hasSavedFlightDetailsPublication } from "./savedFlightResultPublication";

const base = Date.parse("2026-12-08T15:00:00.000Z");
const binding = {
  requestId: "7d395e12-9e9b-4e14-bfe5-58aafcca06dd",
  bindingId: "065105ac-27da-49c2-b616-9052840fcc4d",
  sessionId: "54711d38-0894-4a8f-be96-a2ed298b0eb8",
  userId: "account", environment: "staging", originProduct: "flight", transport: "web", expiresAt: base + 60_000,
} as const;
const observation = {
  requestId: binding.requestId, handoffBindingId: binding.bindingId, userId: binding.userId,
  environment: binding.environment, resultId: "duffel-result-child", occurredAt: new Date(base + 4_000), now: new Date(base + 5_000),
};

function fixture() {
  const parent = {
    publicResultId: "duffel-result-parent", createdAt: new Date(base), expiresAt: new Date(base + 10_000),
    normalizedResult: { id: "duffel-result-parent", provider: "Duffel" },
    searchContext: { handoffSearchBinding: { ...binding },
      flightPublication: { version: 1, bindingId: binding.bindingId, resultId: "duffel-result-parent",
        id: "flight-generation-parent", authorizationScope: "search" } },
  };
  const child = {
    publicResultId: observation.resultId, createdAt: new Date(base + 2_000), expiresAt: new Date(base + 20_000),
    normalizedResult: { id: observation.resultId, provider: "Duffel" },
    searchContext: { handoffSearchBinding: { ...binding },
      flightPublication: { version: 1, bindingId: binding.bindingId, resultId: observation.resultId,
        id: "flight-generation-child", savedDetailsPublished: true,
        refreshedFrom: { resultId: parent.publicResultId, generationId: parent.searchContext.flightPublication.id } } },
  };
  const rows = [parent, child];
  const tx = { flightResultCache: { async findUnique({ where }: { where: { publicResultId: string } }) {
    return rows.find(row => row.publicResultId === where.publicResultId) ?? null;
  } } } as unknown as Parameters<typeof hasSavedFlightDetailsPublication>[0];
  return { tx, rows, parent, child };
}

test("a returned Flight fare accepts its exact registered parent even while V2 issuance is off", async () => {
  const { tx, parent } = fixture();
  assert.equal(await hasSavedFlightDetailsPublication(tx, observation), true);
  assert.equal(await hasSavedFlightDetailsPublication(tx, { ...observation, resultId: parent.publicResultId }), false);
  assert.equal(await hasSavedFlightDetailsPublication(tx, { ...observation, resultId: "different-fare" }), false);
  assert.equal(await hasSavedFlightDetailsPublication(tx, { ...observation, requestId: "other-search" }), false);
  assert.equal(await hasSavedFlightDetailsPublication(tx, { ...observation, handoffBindingId: "other-binding" }), false);
  assert.equal(await hasSavedFlightDetailsPublication(tx, { ...observation, userId: "other-account" }), false);
  assert.equal(await hasSavedFlightDetailsPublication(tx, { ...observation, environment: "production" }), false);
  assert.equal(await hasSavedFlightDetailsPublication(tx, { ...observation, now: new Date(base + 12_000) }), true);
});

test("Flight detail provenance rejects absent publication, foreign lineage and time-reversed or expired evidence", async () => {
  const invalid: Array<(data: ReturnType<typeof fixture>) => void> = [
    data => { data.rows.shift(); },
    data => { data.child.searchContext.flightPublication.savedDetailsPublished = false; },
    data => { data.child.searchContext.flightPublication.refreshedFrom.generationId = "wrong-generation"; },
    data => { Object.assign(data.parent.searchContext.handoffSearchBinding, { transport: "ios" }); },
    data => { data.child.normalizedResult.id = "other-child"; },
    data => { data.child.createdAt = new Date(base + 4_001); },
    data => { data.parent.expiresAt = data.child.createdAt; },
    data => { data.parent.createdAt = new Date(base + 3_000); },
    data => { data.child.expiresAt = observation.now; },
  ];
  for (const alter of invalid) {
    const data = fixture();
    alter(data);
    assert.equal(await hasSavedFlightDetailsPublication(data.tx, observation), false);
  }
});
