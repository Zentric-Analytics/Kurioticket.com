import assert from "node:assert/strict";
import test from "node:test";
import { safeAuthCallback, signInCompletionUrl } from "./auth-callback";

test("sign-in completion preserves a same-origin destination and its parameters", () => {
  const callback = "/hotels/results?destination=New%20York&rooms=2#offers";
  assert.equal(safeAuthCallback(callback), callback);
  assert.equal(safeAuthCallback(`https://example.test${callback}`, "/", "https://example.test/app"), callback);
  const completion = new URL(signInCompletionUrl(callback), "https://example.test");
  assert.equal(completion.pathname, "/auth/complete-signin");
  assert.equal(completion.searchParams.get("callbackUrl"), callback);
});

test("sign-in and challenge callbacks reject cross-origin destinations and redirect loops", () => {
  for (const callback of [
    "https://other.test/path",
    "javascript:alert(1)",
    "//other.test",
    "/\\other.test",
    "/\t/other.test",
    "/path/..//other.test",
    "https://example.test//other.test",
    "/auth/complete-signin?callbackUrl=/",
    "/auth/two-factor/",
  ]) {
    assert.equal(safeAuthCallback(callback, "/", "https://example.test"), "/", callback);
    assert.equal(safeAuthCallback(callback, "/dashboard"), "/dashboard", callback);
  }
});
