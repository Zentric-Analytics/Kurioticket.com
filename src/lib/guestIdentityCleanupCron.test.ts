import assert from "node:assert/strict";
import test from "node:test";
import { createGuestCleanupCronHandler, guestCleanupStagingEnabled } from "./guestIdentityCleanupCron";
const secret = "a".repeat(40);
const now = new Date("2026-12-05T00:00:00Z");
function request(token = secret) {
  return new Request("https://staging.kurioticket.com/api/internal/cron/guest-identity-cleanup?now=2099-01-01", {
    method: "POST", headers: { authorization: "Bearer " + token }, body: JSON.stringify({ environment: "production" }),
  });
}
test("cleanup requires explicit enable and both exact staging origins", () => {
  const staging = { NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com", NEXTAUTH_URL: "https://staging.kurioticket.com",
    KT_CANONICAL_GUEST_CLEANUP_ENABLED: "true" };
  assert.equal(guestCleanupStagingEnabled(staging), true);
  assert.equal(guestCleanupStagingEnabled({ ...staging, KT_CANONICAL_GUEST_CLEANUP_ENABLED: "false" }), false);
  assert.equal(guestCleanupStagingEnabled({ ...staging, NEXTAUTH_URL: "https://kurioticket.com" }), false);
  assert.equal(guestCleanupStagingEnabled({ ...staging, NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com.example.invalid" }), false);
  assert.equal(guestCleanupStagingEnabled({ KT_CANONICAL_GUEST_CLEANUP_ENABLED: "true" }), false);
});
test("disabled, unconfigured and unauthorized cleanup do not touch the database", async () => {
  let touched = false;
  const cleanup = async () => { touched = true; return { deleted: 0, batchLimitReached: false }; };
  const base = { enabled: () => true, secret: () => secret, cleanup };
  assert.equal((await createGuestCleanupCronHandler({ ...base, enabled: () => false })(request())).status, 404);
  assert.equal((await createGuestCleanupCronHandler({ ...base, secret: () => "short" })(request())).status, 503);
  assert.equal((await createGuestCleanupCronHandler(base)(request("b".repeat(40)))).status, 401);
  assert.equal(touched, false);
});
test("authorized cleanup uses the server clock and returns aggregate results only", async () => {
  const handler = createGuestCleanupCronHandler({
    enabled: () => true, secret: () => secret, now: () => now,
    cleanup: async at => { assert.equal(at, now); return { deleted: 1000, batchLimitReached: true }; },
  });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { deleted: 1000, batchLimitReached: true });
});
