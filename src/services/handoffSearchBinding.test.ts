import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prepareOperationalSearchSession, readOperationalSearchSession } from "@/lib/operationalSearchSession";
import { createHandoffSearchBinding, handoffSearchHistoryMetadata, handoffSearchProof, verifyHandoffSearchBinding } from "./handoffSearchBinding";

const start = 1_800_000_000_000;
const webOrigin = "https://kurioticket.com";

test("only the exact published result evidence outlives the operational session", t => {
  t.mock.method(Date, "now", () => start);
  const originalEnv = { ...process.env };
  process.env.AUTH_SECRET = "local-search-result-proof-test-key".repeat(2);
  process.env.NEXT_PUBLIC_APP_URL = webOrigin;
  process.env.NEXTAUTH_URL = webOrigin;
  process.env.TRAVEL_PROVIDER_MODE = "production";
  t.after(() => {
    for (const key of ["AUTH_SECRET", "NEXT_PUBLIC_APP_URL", "NEXTAUTH_URL", "TRAVEL_PROVIDER_MODE"]) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
  });

  for (const platform of ["web", "ios", "android"] as const) {
    for (const product of ["flight", "hotel", "car"] as const) {
      const headers: Record<string, string> = platform === "web"
        ? { origin: webOrigin, "sec-fetch-site": "same-origin" }
        : { "x-mobile-platform": platform, "x-kt-search-protocol": "v2" };
      const request = new Request(webOrigin, { method: "POST", headers });
      const session = prepareOperationalSearchSession(request, start)!;
      assert.ok(session);
      const requestId = randomUUID();
      const expiry = session.reference.expiresAt.getTime();
      const guest = createHandoffSearchBinding({ requestId, originProduct: product,
        identity: { userId: null }, session, request, now: expiry - 12_295 })!;
      const account = createHandoffSearchBinding({ requestId, originProduct: product,
        identity: { userId: "account-a" }, session, request, now: expiry - 12_295 })!;
      const secondSearch = createHandoffSearchBinding({ requestId: randomUUID(), originProduct: product,
        identity: { userId: null }, session, request, now: expiry - 12_295 })!;
      const guestProof = handoffSearchProof(guest);
      const accountProof = handoffSearchProof(account);
      assert.ok(guestProof.correlationProof);
      assert.ok(accountProof.correlationProof);
      assert.notEqual(guestProof.correlationProof, accountProof.correlationProof);
      assert.deepEqual(handoffSearchHistoryMetadata(guest), { handoffBindingId: guest.bindingId });

      const expiredCredential = new Request(request, { headers: { ...headers,
        ...(platform === "web" ? { cookie: "kt_search_session=" + session.credential }
          : { "x-kt-search-session": session.credential }),
      } });
      const clickAt = expiry + 4696;
      assert.equal(readOperationalSearchSession(expiredCredential, clickAt), null);
      const renewed = prepareOperationalSearchSession(request, clickAt)!;
      assert.notEqual(renewed.reference.id, session.reference.id);
      const verify = { request, binding: guest, proof: guestProof.correlationProof,
        product, userId: null, session: renewed.reference, references: [], now: clickAt };
      assert.deepEqual(verifyHandoffSearchBinding(verify), {
        verified: { requestId, bindingId: guest.bindingId, owner: "guest" },
      });
      assert.deepEqual(verifyHandoffSearchBinding({ ...verify, proof: undefined }), { reason: "identity_mismatch" });
      assert.deepEqual(verifyHandoffSearchBinding({ ...verify, binding: secondSearch }), { reason: "invalid_result_reference" });
      assert.deepEqual(verifyHandoffSearchBinding({ ...verify, proof: "invalid" }), { reason: "invalid_result_reference" });
      assert.deepEqual(verifyHandoffSearchBinding({ ...verify, references: [secondSearch.requestId] }), { reason: "conflicting_evidence" });
      assert.deepEqual(verifyHandoffSearchBinding({ ...verify, references: [{ id: requestId }] }), { reason: "conflicting_evidence" });
      assert.deepEqual(verifyHandoffSearchBinding({ ...verify, product: product === "flight" ? "hotel" : "flight" }), { reason: "conflicting_evidence" });
      assert.deepEqual(verifyHandoffSearchBinding({ ...verify, binding: { ...guest, environment: "staging" } }), { reason: "conflicting_evidence" });
      assert.deepEqual(verifyHandoffSearchBinding({ ...verify, now: guest.expiresAt }), { reason: "expired_result_reference" });
      assert.deepEqual(verifyHandoffSearchBinding({ ...verify, userId: "account-a" }), { reason: "identity_mismatch" });
      assert.deepEqual(verifyHandoffSearchBinding({ ...verify, userId: "account-a",
        proof: undefined, session: session.reference, now: expiry - 1 }), { reason: "identity_mismatch" });
      assert.deepEqual(verifyHandoffSearchBinding({ ...verify, userId: "account-a",
        session: session.reference, now: expiry - 1 }), {
        verified: { requestId, bindingId: guest.bindingId, owner: "guest-to-registered" },
      });
      const accountClick = { ...verify, binding: account, proof: undefined, userId: "account-a", session: null };
      assert.deepEqual(verifyHandoffSearchBinding(accountClick), {
        verified: { requestId, bindingId: account.bindingId, owner: "registered" },
      });
      for (const userId of [null, "account-b"]) {
        assert.deepEqual(verifyHandoffSearchBinding({ ...accountClick, userId, proof: accountProof.correlationProof }),
          { reason: "identity_mismatch" });
      }
      assert.deepEqual(verifyHandoffSearchBinding({ ...verify, request: new Request(request, {
        headers: { ...headers, origin: "https://unrelated.example" },
      }) }), { reason: "conflicting_evidence" });
    }
  }
});
