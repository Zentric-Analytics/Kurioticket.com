import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { operationalSessionCookieName, operationalSessionHeaderName, prepareOperationalSearchSession } from "@/lib/operationalSearchSession";
import { resultHandoffAuthorizationPattern, resultHandoffProtocol, resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import { makeLegacyResultHandoffAuthorizationFixture, makeResultHandoffAuthorizationFixture } from "@/test-support/resultHandoffAuthorizationFixture";
import { createHandoffSearchBinding, handoffSearchProof, verifyHandoffSearchBinding } from "./handoffSearchBinding";
import { verifyResultHandoffAuthorization } from "./resultHandoffAuthorization";

const start = 1_800_000_000_000;
const minute = 60_000;
const staging = "https://staging.kurioticket.com";

function configure(t: TestContext) {
  const names = ["TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET", "TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE", "AUTH_SECRET", "NEXTAUTH_SECRET",
    "TRAVEL_PROVIDER_MODE", "NEXT_PUBLIC_APP_URL", "NEXTAUTH_URL"] as const;
  const originals = Object.fromEntries(names.map(name => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (originals[name] === undefined) delete process.env[name];
      else process.env[name] = originals[name];
    }
  });
  delete process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET;
  delete process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE;
  process.env.AUTH_SECRET = "operational-session-fixture-only-key";
  process.env.NEXTAUTH_SECRET = process.env.AUTH_SECRET;
  process.env.TRAVEL_PROVIDER_MODE = "staging";
  process.env.NEXT_PUBLIC_APP_URL = staging;
  process.env.NEXTAUTH_URL = staging;
  let clock = start;
  t.mock.method(Date, "now", () => clock);
  return (next: number) => { clock = next; };
}

function fixture(
  platform: "desktop" | "mobile" | "ios" | "android", product: "flight" | "hotel" | "car", userId: string | null = null,
  originalCredential?: string,
) {
  const origin = process.env.NEXT_PUBLIC_APP_URL!;
  const web = platform === "desktop" || platform === "mobile";
  const headers = new Headers(web ? { origin, "sec-fetch-site": "same-origin", "sec-ch-ua-mobile": platform === "mobile" ? "?1" : "?0" }
    : { "x-mobile-platform": platform, "x-kt-search-protocol": "v2" });
  headers.set(resultHandoffProtocolHeader, resultHandoffProtocol);
  if (originalCredential) {
    if (web) headers.set("cookie", `${operationalSessionCookieName}=${originalCredential}`);
    else headers.set(operationalSessionHeaderName, originalCredential);
  }
  const request = new Request(`${origin}/api/results`, { headers });
  const session = prepareOperationalSearchSession(request)!;
  const binding = createHandoffSearchBinding({ requestId: randomUUID(), originProduct: product, identity: { userId }, request, session,
    packageComponent: { parentRequestId: randomUUID(), stage: product } })!;
  return { request, binding, session: session.reference, references: [binding.requestId], userId, credential: session.credential };
}

test("staging issuance requires the Admin control, negotiated protocol and a valid signing root, while rollback drains proofs", async t => {
  const setClock = configure(t);
  let enabled = false;
  const { canIssueResultHandoffAuthorization, issueResultHandoffAuthorization } = makeResultHandoffAuthorizationFixture(() => enabled);
  const context = fixture("desktop", "flight", "fixture-account");
  const expiresAt = start + 30 * minute;
  const issue = (request = context.request) => issueResultHandoffAuthorization(context.binding, "search", expiresAt, request);
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE = "issue";
  assert.equal(await canIssueResultHandoffAuthorization(context.request), false);
  assert.deepEqual(await issue(), {});
  enabled = true;
  const root = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "too-short";
  assert.equal(await canIssueResultHandoffAuthorization(context.request), false);
  assert.deepEqual(await issue(), {});
  process.env.AUTH_SECRET = root;
  const legacy = new Headers(context.request.headers);
  legacy.delete(resultHandoffProtocolHeader);
  assert.deepEqual(await issue(new Request(context.request, { headers: legacy })), {});
  const issued = await issue();
  assert.match(issued.resultHandoffAuthorization!, resultHandoffAuthorizationPattern);
  assert.equal(issued.resultHandoffAuthorizationExpiresAt, expiresAt);
  enabled = false;
  assert.equal(await canIssueResultHandoffAuthorization(context.request), false);
  assert.deepEqual(await issue(), {});
  assert.equal("verified" in verifyResultHandoffAuthorization({ ...context, proof: issued.resultHandoffAuthorization,
    scope: "search", resultExpiresAt: expiresAt }), true);
  assert.deepEqual(verifyResultHandoffAuthorization({ ...context, proof: undefined, scope: "search", resultExpiresAt: expiresAt,
    allowAccountRecovery: await canIssueResultHandoffAuthorization(context.request) }), { reason: "missing_search_reference" });

  const delayedGate = makeResultHandoffAuthorizationFixture(() => {
    setClock(expiresAt);
    return true;
  });
  assert.deepEqual(await delayedGate.issueResultHandoffAuthorization(context.binding, "search", expiresAt, context.request), {});
});

test("live siblings and exact refreshed generations can outlive the original session and v1 proof", async t => {
  const setClock = configure(t);
  const { issueResultHandoffAuthorization } = makeResultHandoffAuthorizationFixture(() => true);
  for (const [transport, product] of [["desktop", "flight"], ["ios", "hotel"], ["mobile", "car"]] as const) {
    setClock(start);
    const context = fixture(transport, product);
    let scope = "search";
    let expiresAt = start + 30 * minute;
    const initialProof = (await issueResultHandoffAuthorization(context.binding, scope, expiresAt, context.request)).resultHandoffAuthorization;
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
      const renewedProof = (await issueResultHandoffAuthorization(context.binding, scope, expiresAt, context.request)).resultHandoffAuthorization;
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

test("guest transfer requires original live session and proof while account recovery stays exact", async t => {
  configure(t);
  const { issueResultHandoffAuthorization } = makeResultHandoffAuthorizationFixture(() => true);
  const guest = fixture("mobile", "car");
  const expiresAt = start + 30 * minute;
  const { resultHandoffAuthorization: proof } = await issueResultHandoffAuthorization(guest.binding, "search", expiresAt, guest.request);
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
  assert.deepEqual(verifyResultHandoffAuthorization({ ...common, binding: { ...guest.binding, environment: "production" } }), { reason: "conflicting_evidence" });

  const registered = fixture("ios", "hotel", "original-account");
  const restored = { ...registered, scope: "search", resultExpiresAt: expiresAt, proof: undefined, session: null, allowAccountRecovery: true };
  assert.equal("verified" in verifyResultHandoffAuthorization(restored), true);
  assert.deepEqual(verifyResultHandoffAuthorization({ ...restored, userId: "other-account" }), { reason: "identity_mismatch" });
  assert.deepEqual(verifyResultHandoffAuthorization({ ...restored, proof: "invalid" }), { reason: "invalid_result_reference" });
  assert.deepEqual(verifyResultHandoffAuthorization({ ...restored, proof: null }), { reason: "invalid_result_reference" });
});

test("searches near session expiry keep their own result deadline across desktop web, mobile web and iOS", async t => {
  const setClock = configure(t);
  const { issueResultHandoffAuthorization } = makeResultHandoffAuthorizationFixture(() => true);
  for (const platform of ["desktop", "mobile", "ios"] as const) {
    for (const product of ["flight", "hotel", "car"] as const) {
      for (const actor of [null, "fixture-account"]) {
        const context = `${platform}/${product}/${actor ?? "guest"}`;
        setClock(start);
        const initial = fixture(platform, product, actor);
        assert.equal(initial.session.expiresAt.getTime(), start + 30 * minute, context);
        setClock(start + 29 * minute);
        const searched = fixture(platform, product, actor, initial.credential);
        assert.equal(searched.session.id, initial.session.id, context);
        const expiresAt = start + 59 * minute;
        const { resultHandoffAuthorization: proof } = await issueResultHandoffAuthorization(searched.binding, "search", expiresAt, searched.request);
        assert.ok(proof, context);
        const verify = (resultExpiresAt: number, userId = actor) => verifyResultHandoffAuthorization({
          ...searched, scope: "search", proof, resultExpiresAt, userId, session: null,
        });
        setClock(start + 31 * minute);
        const accepted = verify(expiresAt);
        assert.equal("verified" in accepted && accepted.verified.owner, actor ? "registered" : "guest", context);
        assert.deepEqual(verify(start + 30 * minute), { reason: "expired_result_reference" }, context);
        assert.deepEqual(verify(expiresAt, "another-account"), { reason: "identity_mismatch" }, context);
        setClock(expiresAt);
        assert.deepEqual(verify(expiresAt), { reason: "expired_result_reference" }, context);
      }
    }
  }
});

test("Android and production receive no new grants, while older dedicated-key grants remain readable", async t => {
  configure(t);
  const { canIssueResultHandoffAuthorization, issueResultHandoffAuthorization } = makeResultHandoffAuthorizationFixture(() => assert.fail("unapproved scope reached Feature Controls"));
  const legacyKey = "synthetic-prior-v2-signing-key-for-compatibility";
  const expiresAt = start + 30 * minute;
  for (const [environment, platform] of [["staging", "android"], ["production", "ios"]] as const) {
    if (environment === "production") {
      process.env.TRAVEL_PROVIDER_MODE = "production";
      process.env.NEXT_PUBLIC_APP_URL = "https://kurioticket.com";
      process.env.NEXTAUTH_URL = process.env.NEXT_PUBLIC_APP_URL;
    }
    const context = fixture(platform, "car", "fixture-account");
    assert.equal(await canIssueResultHandoffAuthorization(context.request), false);
    assert.deepEqual(await issueResultHandoffAuthorization(context.binding, "search", expiresAt, context.request), {});
    const proof = makeLegacyResultHandoffAuthorizationFixture(context.binding, "search", expiresAt, legacyKey);
    process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = legacyKey;
    const evidence = { ...context, proof, scope: "search", resultExpiresAt: expiresAt };
    assert.equal("verified" in verifyResultHandoffAuthorization(evidence), true);
    assert.deepEqual(verifyResultHandoffAuthorization({ ...evidence, proof: undefined, allowAccountRecovery: true }), { reason: "missing_search_reference" });
    delete process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET;
    assert.deepEqual(verifyResultHandoffAuthorization(evidence), { reason: "invalid_result_reference" });
  }
});
