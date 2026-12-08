import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { dealsPackageModes, parseDealsSearchParams } from "./dealsSearchParams";
import { getGuidedDealsProductOrder } from "./dealsGuidedJourneyOrder";
import { guidedPackageDetailsScope, guidedPackageStage, loadPackageSearch } from "./guidedPackageSearchClient";

test("guided Flight, Hotel and Car activity receives only a distinct proof-bearing component request", async (t) => {
  const results = [{ id: "fixture-result", price: 42 }];
  const parentRequestId = randomUUID();
  const componentRequestId = randomUUID();
  const expiresAt = 1_999_999_999_999;
  const proofCases = [
    {},
    { correlationProof: "a".repeat(43), correlationProofExpiresAt: expiresAt },
    { resultHandoffAuthorization: `v2.${expiresAt}.${"b".repeat(43)}`, resultHandoffAuthorizationExpiresAt: expiresAt },
  ];
  let reply: unknown;
  t.mock.method(globalThis, "fetch", async () => Response.json(reply));

  for (const mode of dealsPackageModes) {
    for (const product of getGuidedDealsProductOrder(mode)) {
      for (const proof of proofCases) {
        const search = { ...parseDealsSearchParams(new URLSearchParams({ mode })), submissionId: randomUUID() };
        reply = {
          requestId: parentRequestId,
          components: { [product]: { requestId: componentRequestId, status: "success", results, ...proof } },
        };
        const response = await guidedPackageStage(search, product);
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), {
          requestId: Object.keys(proof).length ? componentRequestId : null,
          status: "success",
          results,
          ...proof,
        }, `${mode} ${product}`);
      }
    }
  }
});

test("a guided stage cannot expose the parent or a legacy compound ID as a component request", async (t) => {
  const parentRequestId = randomUUID();
  let reply: unknown;
  t.mock.method(globalThis, "fetch", async () => Response.json(reply));

  for (const requestId of [parentRequestId, `${parentRequestId}:hotel`]) {
    const search = { ...parseDealsSearchParams(new URLSearchParams({ mode: "hotel-car" })), submissionId: randomUUID() };
    reply = {
      requestId: parentRequestId,
      components: { hotel: { requestId, status: "success", results: [{ id: "fixture-hotel" }], correlationProof: "a".repeat(43) } },
    };
    const data = await (await guidedPackageStage(search, "hotel")).json();
    assert.equal(data.requestId, null);
    assert.equal(data.results.length, 1);
  }
});

test("guided Details scope follows the exact submitted Package and keeps legacy direct links in Package scope", () => {
  const search = parseDealsSearchParams(new URLSearchParams({ mode: "hotel-car" }));
  const first = randomUUID();
  const second = randomUUID();
  assert.equal(guidedPackageDetailsScope({ ...search, submissionId: first.toUpperCase() }), `package:${first}`);
  assert.notEqual(guidedPackageDetailsScope({ ...search, submissionId: second }), `package:${first}`);
  assert.equal(guidedPackageDetailsScope(search), "package:direct");
});

test("the complete Package response still carries the counted parent reference", async (t) => {
  const search = { ...parseDealsSearchParams(new URLSearchParams({ mode: "flight-car" })), submissionId: randomUUID() };
  const parent = { requestId: search.submissionId, status: "success", components: {}, packageOffers: [] };
  t.mock.method(globalThis, "fetch", async () => Response.json(parent));
  assert.deepEqual(await loadPackageSearch(search), parent);
});
