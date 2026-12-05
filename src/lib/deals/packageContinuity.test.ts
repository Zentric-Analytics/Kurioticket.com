import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { issuePackageContinuity, readPackageContinuity } from "./packageContinuity";
import { packageContinuityHeader } from "./packageContinuityWire";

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
