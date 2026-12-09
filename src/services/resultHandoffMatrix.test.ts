import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  operationalSessionCookieName, operationalSessionHeaderName, prepareOperationalSearchSession, readOperationalSearchSession,
} from "@/lib/operationalSearchSession";
import { resultHandoffProtocol, resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import { makeResultHandoffAuthorizationFixture } from "@/test-support/resultHandoffAuthorizationFixture";
import { createHandoffSearchBinding, handoffSearchProof } from "./handoffSearchBinding";
import { recordProviderHandoffActivity } from "./providerHandoffActivity";
import type { AttributedHandoff } from "./providerHandoffStore";

const origin = "https://staging.kurioticket.com";
const minute = 60_000;
const clients = [
  { label: "Desktop web", source: "WEB", fields: { origin, "sec-fetch-site": "same-origin", "sec-ch-ua-mobile": "?0" } },
  { label: "Mobile web", source: "WEB", fields: { origin, "sec-fetch-site": "same-origin", "sec-ch-ua-mobile": "?1" } },
  { label: "iOS", source: "IOS", fields: { "x-mobile-platform": "ios", "x-kt-search-protocol": "v2" } },
] as const;

test("standalone staging handoffs verify exact Guest and Registered results after operational expiry", async t => {
  const settings = { NEXT_PUBLIC_APP_URL: origin, TRAVEL_PROVIDER_MODE: "staging", AUTH_SECRET: "isolated-staging-result-matrix-signing-root" };
  const previous = Object.entries(settings).map(([key]) => [key, process.env[key]] as const);
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const startedAt = 1_800_000_000_000;
  const searchedAt = startedAt + 29 * minute;
  const acceptedAt = startedAt + 31 * minute;
  t.mock.method(Date, "now", () => searchedAt);
  const { issueResultHandoffAuthorization } = makeResultHandoffAuthorizationFixture(() => true);

  for (const client of clients) {
    for (const product of ["flight", "hotel", "car"] as const) {
      for (const actor of ["guest", "registered"] as const) {
        await t.test(`${client.label} ${product} ${actor}`, async () => {
          const userId = actor === "registered" ? randomUUID() : null;
          const headers: Record<string, string> = { ...client.fields, [resultHandoffProtocolHeader]: resultHandoffProtocol };
          const original = prepareOperationalSearchSession(new Request(`${origin}/search`, { headers }), startedAt);
          assert.ok(original);
          assert.equal(original.reference.expiresAt.getTime(), startedAt + 30 * minute);
          const context: Record<string, string> = client.source === "IOS"
            ? { [operationalSessionHeaderName]: original.credential, ...(userId ? { authorization: "Bearer registered-fixture" } : {}) }
            : { cookie: `${operationalSessionCookieName}=${original.credential}` };
          const incoming = new Request(`${origin}/api/provider`, { headers: { ...headers, ...context } });
          assert.ok(readOperationalSearchSession(incoming, searchedAt));
          assert.equal(readOperationalSearchSession(incoming, acceptedAt), null);
          const binding = createHandoffSearchBinding({ requestId: randomUUID(), originProduct: product,
            identity: { userId }, session: original, request: incoming, now: searchedAt });
          assert.ok(binding);
          const cacheExpiresAt = searchedAt + 30 * minute;
          const expiresAt = product === "flight" ? searchedAt + 9 * minute : cacheExpiresAt;
          const { resultHandoffAuthorization } = await issueResultHandoffAuthorization(binding, "search", cacheExpiresAt, incoming);
          assert.ok(resultHandoffAuthorization);

          const resultId = randomUUID();
          const input = { type: product, provider: "Fixture", resultId, destinationUrl: "https://provider.example/selected" };
          const evidence = { binding, references: [binding.requestId], requestedAt: acceptedAt - 1, acceptedAt, requireVerified: true,
            authorizationScope: "search", resultHandoffAuthorization, selection: { resultId, expiresAt, generation: { id: randomUUID() },
              ...(product === "car" ? { rateId: "exact-rate" } : {}) } };
          let observedAccount = userId;
          const writes: AttributedHandoff[] = [];
          const deps = { identity: async () => ({ userId: observedAccount, visitorId: null, applicationSource: client.source }),
            redirect: async (value: AttributedHandoff) => { writes.push(value); },
            event: async () => assert.fail("Essential handoff must not use Analytics") };
          await recordProviderHandoffActivity(incoming, input, deps, evidence);
          assert.equal(writes[0]?.verifiedSearch?.requestId, binding.requestId);
          assert.equal(writes[0]?.verifiedSearch?.owner, actor);
          assert.equal(writes[0]?.originatingGuestSessionId, userId ? undefined : original.reference.id);
          assert.equal(writes[0]?.operationalSessionId, undefined);
          assert.equal(writes[0]?.applicationSource, client.source);
          assert.deepEqual(writes[0]?.acceptedSearchResult?.selection, evidence.selection);
          assert.equal(writes[0]?.visitorId, null);

          const { correlationProof } = handoffSearchProof(binding);
          assert.ok(correlationProof);
          assert.equal(await recordProviderHandoffActivity(incoming, input, deps,
            { ...evidence, resultHandoffAuthorization: "invalid", proof: correlationProof }), false);
          assert.equal(await recordProviderHandoffActivity(incoming, input, deps,
            { ...evidence, requestedAt: expiresAt, acceptedAt: expiresAt }), false);
          observedAccount = randomUUID();
          assert.equal(await recordProviderHandoffActivity(incoming, input, deps, evidence), false,
            "a different account cannot claim an expired Guest session or a Registered search");
          assert.equal(writes.length, 1);
        });
      }
    }
  }
});
