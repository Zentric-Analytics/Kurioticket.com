import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { prepareOperationalSearchSession } from "@/lib/operationalSearchSession";
import { resultHandoffAuthorizationPattern, resultHandoffProtocol, resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import { createHandoffSearchBinding, handoffSearchProof, verifyHandoffSearchBinding } from "./handoffSearchBinding";
import { canIssueResultHandoffAuthorization, issueResultHandoffAuthorization, verifyResultHandoffAuthorization } from "./resultHandoffAuthorization";

const start = 1_800_000_000_000;
const minute = 60_000;

function configure(t: TestContext) {
  const names = ["TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET", "TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE", "AUTH_SECRET",
    "TRAVEL_PROVIDER_MODE", "NEXT_PUBLIC_APP_URL", "NEXTAUTH_URL"] as const;
  const originals = Object.fromEntries(names.map(name => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (originals[name] === undefined) delete process.env[name];
      else process.env[name] = originals[name];
    }
  });
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = "result-authorization-v2-fixture-only-key";
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE = "issue";
  process.env.AUTH_SECRET = "operational-session-fixture-only-key";
  process.env.TRAVEL_PROVIDER_MODE = "production";
  process.env.NEXT_PUBLIC_APP_URL = "https://kurioticket.com";
  process.env.NEXTAUTH_URL = "https://kurioticket.com";
  let clock = start;
  t.mock.method(Date, "now", () => clock);
  return (next: number) => { clock = next; };
}

function fixture(transport: "web" | "ios" | "android", product: "flight" | "hotel" | "car", userId: string | null = null) {
  const headers = new Headers(transport === "web" ? { origin: "https://kurioticket.com", "sec-fetch-site": "same-origin" }
    : { "x-mobile-platform": transport, "x-kt-search-protocol": "v2" });
  headers.set(resultHandoffProtocolHeader, resultHandoffProtocol);
  const request = new Request("https://kurioticket.com/api/results", { headers });
  const session = prepareOperationalSearchSession(request, start)!;
  const binding = createHandoffSearchBinding({ requestId: randomUUID(), originProduct: product, identity: { userId }, request, session,
    packageComponent: { parentRequestId: randomUUID(), stage: product }, now: start })!;
  return { request, binding, session: session.reference, references: [binding.requestId], userId };
}

test("issuing a replacement requires an explicit mode, negotiated protocol and a separate key, while rollback preserves in-flight proofs", t => {
  configure(t);
  const context = fixture("web", "flight");
  const expiresAt = start + 30 * minute;
  delete process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE;
  assert.deepEqual(issueResultHandoffAuthorization(context.binding, "search", expiresAt, context.request), {});
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE = "true";
  assert.equal(canIssueResultHandoffAuthorization(context.request), false);
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE = "issue";
  const secret = process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET;
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = process.env.AUTH_SECRET;
  assert.equal(canIssueResultHandoffAuthorization(context.request), false);
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = secret;
  const legacy = new Headers(context.request.headers);
  legacy.delete(resultHandoffProtocolHeader);
  assert.deepEqual(issueResultHandoffAuthorization(context.binding, "search", expiresAt, new Request(context.request, { headers: legacy })), {});
  const issued = issueResultHandoffAuthorization(context.binding, "search", expiresAt, context.request);
  assert.match(issued.resultHandoffAuthorization!, resultHandoffAuthorizationPattern);
  assert.equal(issued.resultHandoffAuthorizationExpiresAt, expiresAt);
  delete process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE;
  assert.equal(canIssueResultHandoffAuthorization(context.request), false);
  assert.equal("verified" in verifyResultHandoffAuthorization({ ...context, proof: issued.resultHandoffAuthorization,
    scope: "search", resultExpiresAt: expiresAt }), true);
});

test("live siblings and exact refreshed generations can outlive the original session and v1 proof", t => {
  const setClock = configure(t);
  for (const [transport, product] of [["web", "flight"], ["ios", "hotel"], ["android", "car"]] as const) {
    setClock(start);
    const context = fixture(transport, product);
    let scope = "search";
    let expiresAt = start + 30 * minute;
    const initialProof = issueResultHandoffAuthorization(context.binding, scope, expiresAt, context.request).resultHandoffAuthorization;
    assert.ok(initialProof);
    let proof: string = initialProof;
    const check = (resultExpiresAt: number, override = {}) => verifyResultHandoffAuthorization({
      ...context, scope, proof, resultExpiresAt, ...override,
    });
    setClock(start + 25 * minute);
    assert.deepEqual(check(start + 20 * minute), { reason: "expired_result_reference" });
    assert.equal("verified" in check(expiresAt), true);
    for (const renewedAt of [start + 25 * minute, start + 50 * minute]) {
      setClock(renewedAt);
      assert.equal("verified" in check(expiresAt), true);
      const parentProof = proof;
      scope = randomUUID();
      expiresAt = renewedAt + 30 * minute;
      const renewedProof = issueResultHandoffAuthorization(context.binding, scope, expiresAt, context.request).resultHandoffAuthorization;
      assert.ok(renewedProof);
      proof = renewedProof;
      assert.deepEqual(check(expiresAt, { proof: parentProof }), { reason: "invalid_result_reference" });
    }
    setClock(start + 65 * minute);
    assert.deepEqual(verifyHandoffSearchBinding({ ...context, product, proof: handoffSearchProof(context.binding).correlationProof }),
      { reason: "expired_result_reference" });
    assert.equal("verified" in check(expiresAt), true);
    assert.deepEqual(check(expiresAt, { binding: { ...context.binding, packageComponent: {
      ...context.binding.packageComponent!, parentRequestId: randomUUID(),
    } } }), { reason: "invalid_result_reference" });
    setClock(expiresAt);
    assert.deepEqual(check(expiresAt + minute), { reason: "expired_result_reference" });
  }
});

test("guest transfer requires original live session and proof while account recovery stays exact", t => {
  configure(t);
  const guest = fixture("android", "car");
  const expiresAt = start + 30 * minute;
  const proof = issueResultHandoffAuthorization(guest.binding, "search", expiresAt, guest.request).resultHandoffAuthorization;
  const common = { ...guest, scope: "search", resultExpiresAt: expiresAt, proof };
  const transfer = verifyResultHandoffAuthorization({ ...common, userId: "first-account" });
  assert.equal("verified" in transfer && transfer.verified.owner, "guest-to-registered");
  assert.deepEqual(verifyResultHandoffAuthorization({ ...common, userId: "first-account", session: { ...guest.session, id: randomUUID() } }),
    { reason: "identity_mismatch" });
  assert.deepEqual(verifyResultHandoffAuthorization({ ...common, userId: "first-account", session: null }), { reason: "identity_mismatch" });
  assert.deepEqual(verifyResultHandoffAuthorization({ ...common, proof: undefined }), { reason: "missing_search_reference" });
  assert.deepEqual(verifyResultHandoffAuthorization({ ...common, trustedTransport: "ios" }), { reason: "conflicting_evidence" });
  assert.deepEqual(verifyResultHandoffAuthorization({ ...common, references: [randomUUID()] }), { reason: "conflicting_evidence" });
  assert.deepEqual(verifyResultHandoffAuthorization({ ...common, product: "flight" }), { reason: "conflicting_evidence" });
  assert.deepEqual(verifyResultHandoffAuthorization({ ...common, binding: { ...guest.binding, environment: "staging" } }), { reason: "conflicting_evidence" });

  const registered = fixture("ios", "hotel", "original-account");
  const restored = { ...registered, scope: "search", resultExpiresAt: expiresAt, proof: undefined, session: null };
  assert.equal("verified" in verifyResultHandoffAuthorization(restored), true);
  assert.deepEqual(verifyResultHandoffAuthorization({ ...restored, userId: "other-account" }), { reason: "identity_mismatch" });
  assert.deepEqual(verifyResultHandoffAuthorization({ ...restored, proof: "invalid" }), { reason: "invalid_result_reference" });
  assert.deepEqual(verifyResultHandoffAuthorization({ ...restored, proof: null }), { reason: "invalid_result_reference" });
});
