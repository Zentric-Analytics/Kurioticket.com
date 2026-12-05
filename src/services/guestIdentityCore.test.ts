import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalGuestIdPattern, createGuestIdentityCore, guestCredentialHash,
  type GuestIdentityActor, type GuestIdentityRecord, type GuestIdentityScope,
} from "./guestIdentityCore";

const now = new Date("2026-12-05T00:00:00.000Z");
// Synthetic test intervals only; not a proposed or deployed retention policy.
const policy = { credentialLifetimeSeconds: 7200, profileRetentionSeconds: 10800 };
const scope: GuestIdentityScope = { environment: "staging", transport: "web" };
const guest: GuestIdentityActor = { kind: "guest", scope };
const at = (seconds: number) => new Date(+now + seconds * 1000);
function fixture() {
  const records = new Map<string, Omit<GuestIdentityRecord, "credentialHash"> & { credentialHash: string | null }>();
  let unavailable = false;
  const core = createGuestIdentityCore({
    async findActive(scope, hash, now) {
      if (unavailable) throw new Error("database unavailable");
      const row = [...records.values()].find(row =>
        row.credentialHash === hash && row.environment === scope.environment && row.transport === scope.transport
        && +row.credentialExpiresAt > +now && +row.retainUntil > +now);
      return row ? { id: row.id, credentialExpiresAt: row.credentialExpiresAt } : null;
    },
    async renewActive(scope, hash, now, deadlines) {
      if (unavailable) throw new Error("database unavailable");
      const row = [...records.values()].find(row =>
        row.credentialHash === hash && row.environment === scope.environment && row.transport === scope.transport
        && +row.credentialExpiresAt > +now && +row.retainUntil > +now);
      if (!row) return null;
      row.credentialExpiresAt = new Date(Math.max(+row.credentialExpiresAt, +deadlines.credentialExpiresAt));
      row.retainUntil = new Date(Math.max(+row.retainUntil, +deadlines.retainUntil));
      return { id: row.id, credentialExpiresAt: row.credentialExpiresAt };
    },
    async insert(record) { records.set(record.id, record); },
    async retire(scope, hash) {
      for (const row of records.values()) {
        if (row.credentialHash === hash && row.environment === scope.environment && row.transport === scope.transport) row.credentialHash = null;
      }
    },
  });
  return { core, records, failReads() { unavailable = true; } };
}

test("no approved retention or verified anonymous actor means no identity is issued", async () => {
  const { core, records } = fixture();
  for (const invalid of [null, { credentialLifetimeSeconds: 0, profileRetentionSeconds: 1 }, { credentialLifetimeSeconds: 100, profileRetentionSeconds: 50 }]) {
    assert.equal(await core.issueOrReuse(guest, null, invalid, now), null);
  }
  for (const actor of [{ kind: "account" }, { kind: "unverified" }] as const) {
    assert.equal(await core.issueOrReuse(actor, null, policy, now), null);
  }
  assert.equal(records.size, 0);
});

test("the same proved guest survives multiple 30-minute session rotations with sliding credential and profile retention", async () => {
  const { core, records } = fixture();
  const first = await core.issueOrReuse(guest, null, policy, now);
  assert.ok(first?.created);
  assert.match(first.id, canonicalGuestIdPattern);
  assert.notEqual(first.credential, first.id);
  assert.equal(records.get(first.id)?.credentialHash, guestCredentialHash(first.credential));
  assert.notEqual(records.get(first.id)?.credentialHash, first.credential);
  for (const seconds of [1, 1799, 1800, 3600, 7199]) {
    const existing = await core.issueOrReuse(guest, first.credential, policy, at(seconds));
    assert.equal(existing?.id, first.id);
    assert.equal(existing?.created, false);
    assert.equal(existing?.credential, first.credential);
    assert.equal(+existing!.credentialExpiresAt, +at(seconds + policy.credentialLifetimeSeconds));
    assert.equal(+records.get(first.id)!.retainUntil, +at(seconds + policy.profileRetentionSeconds));
  }
  assert.equal(records.size, 1);
});

test("eligible returns preserve the same ID beyond the original profile retention date", async () => {
  const { core, records } = fixture();
  const first = (await core.issueOrReuse(guest, null, policy, now))!;
  for (const seconds of [3600, 8000, 12000, 18000, 24000]) {
    const returned = await core.issueOrReuse(guest, first.credential, policy, at(seconds));
    assert.equal(returned?.id, first.id);
    assert.equal(returned?.credential, first.credential);
    assert.equal(+returned!.credentialExpiresAt, +at(seconds + policy.credentialLifetimeSeconds));
    assert.equal(+records.get(first.id)!.retainUntil, +at(seconds + policy.profileRetentionSeconds));
  }
  const credentialEnd = 24000 + policy.credentialLifetimeSeconds;
  assert.equal((await core.resolve(guest, first.credential, policy, at(credentialEnd - 1)))?.id, first.id);
  assert.equal(await core.resolve(guest, first.credential, policy, at(credentialEnd)), null);
  const retainedUntil = +records.get(first.id)!.retainUntil;
  const replacement = (await core.issueOrReuse(guest, first.credential, policy, at(credentialEnd)))!;
  assert.notEqual(replacement.id, first.id);
  assert.equal(+records.get(first.id)!.retainUntil, retainedUntil, "expired credentials cannot extend a retained profile");
  assert.equal(records.size, 2);
});

test("selected 30-day credential and 60-day retention windows roll from last eligible activity", async () => {
  const { core, records } = fixture();
  const day = 86400;
  const selected = { credentialLifetimeSeconds: 30 * day, profileRetentionSeconds: 60 * day };
  const first = (await core.issueOrReuse(guest, null, selected, now))!;
  assert.equal(+first.credentialExpiresAt, +at(30 * day));
  assert.equal(+records.get(first.id)!.retainUntil, +at(60 * day));
  for (const days of [20, 40, 60, 80]) {
    const renewed = await core.issueOrReuse(guest, first.credential, selected, at(days * day));
    assert.equal(renewed?.id, first.id);
    assert.equal(renewed?.credential, first.credential);
    assert.equal(+renewed!.credentialExpiresAt, +at((days + 30) * day));
    assert.equal(+records.get(first.id)!.retainUntil, +at((days + 60) * day));
  }
  assert.equal(await core.resolve(guest, first.credential, selected, at(110 * day)), null);
  assert.ok(+records.get(first.id)!.retainUntil > +at(139 * day));
  assert.equal(+records.get(first.id)!.retainUntil, +at(140 * day));
  const next = (await core.issueOrReuse(guest, first.credential, selected, at(110 * day)))!;
  assert.notEqual(next.id, first.id);
  assert.equal(+records.get(first.id)!.retainUntil, +at(140 * day));
});

test("read-only recognition and optional association cannot renew either deadline", async () => {
  const { core, records } = fixture();
  const first = (await core.issueOrReuse(guest, null, policy, now))!;
  assert.equal((await core.resolve(guest, first.credential, policy, at(3600)))?.id, first.id);
  assert.equal(+records.get(first.id)!.credentialExpiresAt, +at(7200));
  assert.equal(+records.get(first.id)!.retainUntil, +at(10800));
  const replacement = (await core.issueOrReuse(guest, first.credential, policy, at(7200)))!;
  assert.notEqual(replacement.id, first.id, "inactivity expiry cannot be renewed");
});

test("out-of-order returns cannot shorten either deadline", async () => {
  const { core, records } = fixture();
  const first = (await core.issueOrReuse(guest, null, policy, now))!;
  await core.issueOrReuse(guest, first.credential, policy, at(3600));
  const older = await core.issueOrReuse(guest, first.credential, policy, at(1800));
  assert.equal(older?.id, first.id);
  assert.equal(+older!.credentialExpiresAt, +at(10800));
  assert.equal(+records.get(first.id)!.retainUntil, +at(14400));
});

test("recognition cannot use a bare Guest ID or a credential belonging to another deployment or transport", async () => {
  const { core } = fixture();
  const issued = (await core.issueOrReuse(guest, null, policy, now))!;
  assert.equal(await core.resolve(guest, issued.id, policy, now), null);
  for (const different of [{ environment: "production", transport: "web" }, { environment: "staging", transport: "android" }, { environment: "staging", transport: "ios" }] as const) {
    assert.equal(await core.resolve({ kind: "guest", scope: different }, issued.credential, policy, now), null);
  }
  assert.equal(await core.resolve({ kind: "account" }, issued.credential, policy, now), null);
});

test("reset and approved expiry end recognition without deleting independently retained profiles", async () => {
  const { core, records } = fixture();
  const first = (await core.issueOrReuse(guest, null, policy, now))!;
  await core.retire(guest, first.credential);
  assert.equal(await core.resolve(guest, first.credential, policy, at(1)), null);
  const oldRetention = +records.get(first.id)!.retainUntil;
  assert.ok(records.has(first.id));
  const second = (await core.issueOrReuse(guest, first.credential, policy, at(1)))!;
  assert.equal(+records.get(first.id)!.retainUntil, oldRetention);
  assert.notEqual(second.id, first.id);
  assert.equal(await core.resolve(guest, second.credential, policy, at(7201)), null);
  assert.ok(records.has(second.id));
});

test("clearing the client credential never guesses a former profile", async () => {
  const { core, records } = fixture();
  const first = (await core.issueOrReuse(guest, null, policy, now))!;
  const second = (await core.issueOrReuse(guest, null, policy, at(5)))!;
  assert.notEqual(second.id, first.id);
  assert.equal(records.size, 2);
});

test("an unavailable lookup does not manufacture another guest profile", async () => {
  const { core, records, failReads } = fixture();
  const issued = (await core.issueOrReuse(guest, null, policy, now))!;
  failReads();
  await assert.rejects(core.issueOrReuse(guest, issued.credential, policy, at(5)), /database unavailable/);
  assert.equal(records.size, 1);
});
