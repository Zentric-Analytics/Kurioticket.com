import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { getPublicEnvironment } from "../stagingSafety";
import { prepareOperationalSearchSession, readOperationalSearchSession, operationalSessionHeaderName } from "../operationalSearchSession";
import { issueNativePackageContinuity, issuePackageContinuity, readNativePackageContinuity, readPackageContinuity } from "./packageContinuity";
import { nativePackageOriginalSessionHeader, nativePackageProtocol, nativePackageProtocolHeader, packageContinuityHeader } from "@/lib/resultHandoffAuthorizationWire";

const url = "https://staging.kurioticket.com/api/packages/search";

test("a Package invitation is bound to its original browser, owner, submission and deadline", () => {
  const previous = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "test-package-continuity-auth-secret-for-browser";
  try {
    const id = randomUUID();
    const deadline = Date.now() + 60_000;
    const request = (extra: Record<string, string> = {}) => new Request(url, { method: "POST", headers: { "sec-fetch-site": "same-origin", ...extra } });
    const invitation = issuePackageContinuity(request(), id, null, deadline);
    assert.ok(invitation);
    assert.match(invitation.cookie, /Path=\/api\/packages; Max-Age=\d+; HttpOnly; SameSite=Strict; Secure/);
    assert.equal(invitation.credential.includes(id), false);
    const cookie = invitation.cookie.split(";")[0];
    const authorized = request({ cookie, [packageContinuityHeader]: invitation.credential });
    assert.deepEqual(readPackageContinuity(authorized, id, null, deadline - 1), {
      ...invitation.history, verified: true, verifiedAt: deadline - 1,
    });
    assert.equal(issuePackageContinuity(authorized, id, null, deadline), undefined, "cannot displace an existing browser cookie");
    assert.equal(readPackageContinuity(request({ [packageContinuityHeader]: invitation.credential }), id, null), undefined);
    assert.equal(readPackageContinuity(request({ cookie, [packageContinuityHeader]: `${invitation.credential}x` }), id, null), undefined);
    assert.equal(readPackageContinuity(authorized, randomUUID(), null), undefined);
    assert.equal(readPackageContinuity(authorized, id, "newly-signed-in-account"), undefined);
    assert.equal(readPackageContinuity(authorized, id, null, deadline), undefined);
    assert.equal(readPackageContinuity(request({ cookie, [packageContinuityHeader]: invitation.credential, "sec-fetch-site": "cross-site" }), id, null), undefined);
  } finally {
    if (previous === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previous;
  }
});

test("native Package continuity requires the original credential, owner, platform and parent after session expiry", () => {
  const previous = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "test-package-continuity-auth-secret-for-native";
  try {
    for (const platform of ["ios", "android"] as const) {
      const request = (extra: Record<string, string> = {}) => new Request(url, { method: "POST", headers: {
        "X-Mobile-Platform": platform, "X-Kt-Search-Protocol": "v2", [nativePackageProtocolHeader]: nativePackageProtocol, ...extra,
      } });
      const start = Date.now();
      const id = randomUUID();
      const original = prepareOperationalSearchSession(request(), start);
      assert.ok(original);
      const rollover = original.reference.expiresAt.getTime() + 1;
      const deadline = rollover + 60_000;
      const issued = issueNativePackageContinuity(request(), original, id, "account-a", deadline, start);
      assert.ok(issued);
      assert.equal("cookie" in issued, false);
      const current = prepareOperationalSearchSession(request(), rollover);
      assert.ok(current);
      assert.notEqual(current.reference.id, original.reference.id);
      const evidence = { [packageContinuityHeader]: issued.credential, [nativePackageOriginalSessionHeader]: original.credential };
      assert.deepEqual(readNativePackageContinuity(request(evidence), current, id, "account-a", rollover),
        { ...issued.history, verified: true, verifiedAt: rollover });
      assert.equal(readOperationalSearchSession(request({ [operationalSessionHeaderName]: original.credential }), rollover), null);
      for (const [candidate, owner, parent] of [
        [request({ [packageContinuityHeader]: issued.credential }), "account-a", id],
        [request({ ...evidence, [nativePackageOriginalSessionHeader]: current.credential }), "account-a", id],
        [request({ ...evidence, [nativePackageProtocolHeader]: "old" }), "account-a", id],
        [request({ ...evidence, "sec-fetch-site": "same-origin" }), "account-a", id],
        [request({ ...evidence, "X-Mobile-Platform": platform === "ios" ? "android" : "ios" }), "account-a", id],
        [request(evidence), "account-b", id],
        [request(evidence), null, id],
        [request(evidence), "account-a", randomUUID()],
      ] as const) assert.equal(readNativePackageContinuity(candidate, current, parent, owner, rollover), undefined);
      const foreign = prepareOperationalSearchSession(request(), rollover, getPublicEnvironment() === "staging" ? "production" : "staging");
      assert.ok(foreign);
      assert.equal(readNativePackageContinuity(request(evidence), foreign, id, "account-a", rollover), undefined);
      assert.equal(readNativePackageContinuity(request(evidence), current, id, "account-a", deadline), undefined);
      assert.equal(issueNativePackageContinuity(request(evidence), current, id, "account-a", deadline, rollover), undefined);
    }
  } finally {
    if (previous === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previous;
  }
});
