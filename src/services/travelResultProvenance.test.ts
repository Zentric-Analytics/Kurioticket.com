import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import type { HandoffSearchBinding } from "./handoffSearchBinding";
import { acceptTravelResult, captureTravelResultProvenance, matchesAcceptedTravelHandoff, readTravelResultGeneration } from "./travelResultProvenance";

const now = 1_800_000_000_000;
const binding: HandoffSearchBinding = {
  requestId: randomUUID(), bindingId: randomUUID(), originProduct: "flight", userId: "registered-account",
  sessionId: randomUUID(), transport: "web", environment: getPublicEnvironment(), expiresAt: now + 60 * 60_000,
};
const verified = { requestId: binding.requestId, bindingId: binding.bindingId, owner: "registered" as const };

test("sibling offers must pass their own exact cache deadlines even with a common search proof", () => {
  assert.equal(captureTravelResultProvenance(binding, { resultId: "earlier", expiresAt: now }, "flight", "earlier", now), undefined);
  const later = { resultId: "later", expiresAt: now + 1000 };
  assert.equal(captureTravelResultProvenance(binding, later, "flight", "earlier", now), undefined);
  const provenance = captureTravelResultProvenance(binding, later, "flight", "later", now);
  assert.ok(provenance);
  assert.deepEqual(provenance.selection, later);
  assert.equal(acceptTravelResult(provenance, verified, now - 1, now)?.acceptedAtMs, now);
  assert.equal(acceptTravelResult(provenance, verified, now - 1, later.expiresAt), undefined);
});

test("refresh lineage survives capture while unrelated authorization and malformed lineage fail closed", () => {
  const generation = { id: "generation-2", refreshedFrom: { resultId: "original", generationId: "generation-1" } };
  const provenance = captureTravelResultProvenance(binding, { resultId: "refreshed", expiresAt: now + 1000, generation }, "flight", "refreshed", now);
  assert.ok(provenance);
  generation.refreshedFrom.resultId = "changed-after-capture";
  assert.equal(provenance.selection.generation?.refreshedFrom?.resultId, "original");
  assert.equal(acceptTravelResult(provenance, { ...verified, bindingId: randomUUID() }, now, now), undefined);
  assert.equal(acceptTravelResult(provenance, verified, now + 1, now), undefined);
  assert.equal(readTravelResultGeneration({ id: "same", refreshedFrom: { resultId: "a", generationId: "same" } }), undefined);
  assert.equal(readTravelResultGeneration({ id: "bad\nvalue" }), undefined);
  const accepted = acceptTravelResult(provenance, verified, now, now);
  assert.ok(accepted);
  assert.equal(matchesAcceptedTravelHandoff(accepted, verified, "flight", "refreshed", now), true);
  assert.equal(matchesAcceptedTravelHandoff(accepted, verified, "flight", "unrelated", now), false);
  assert.equal(matchesAcceptedTravelHandoff(accepted, { ...verified, owner: "guest" }, "flight", "refreshed", now), false);
  assert.equal(JSON.stringify(accepted).includes(binding.sessionId), false);
  assert.equal(JSON.stringify(accepted).includes(binding.userId!), false);
});

test("Car acceptance requires its selected rate and foreign product or environment cannot supply evidence", () => {
  const selected = { resultId: "car", expiresAt: now + 1000 };
  const car = { ...binding, originProduct: "car" as const };
  assert.equal(captureTravelResultProvenance(car, selected, "car", "car", now), undefined);
  const rate = { ...selected, rateId: "car-rate" };
  assert.equal(captureTravelResultProvenance(binding, rate, "car", "car", now), undefined);
  const otherEnvironment = getPublicEnvironment() === "staging" ? "production" : "staging";
  assert.equal(captureTravelResultProvenance({ ...car, environment: otherEnvironment }, rate, "car", "car", now), undefined);
  assert.equal(captureTravelResultProvenance(car, rate, "car", "car", now)?.selection.rateId, "car-rate");
});
