import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";

const base = "https://staging.kurioticket.com";
const token = "A".repeat(43);
const replacement = "B".repeat(43);

function fixture(platform: "android" | "ios", enabled = true) {
  let now = Date.parse("2026-12-05T00:00:00Z");
  let raw: string | null = JSON.stringify({ credential: token, expiresAt: new Date(now + 3600_000).toISOString() });
  let session: { user: { id: string } } | null = null, revision = 0;
  let fail = false, reads = 0;
  let respond: ((request: RequestInit) => Promise<Response>) | null = null;
  const calls: Array<string | null> = [];
  class Clock extends Date { static now() { return now; } }
  const exports: {
    ensureNativeCanonicalGuest: (base: string) => Promise<string | null>;
    readNativeCanonicalGuest: (base: string) => Promise<string | null>;
    nativeCanonicalGuestEnabled: (base: string) => boolean;
  } = {} as never;
  const modules: Record<string, unknown> = {
    "react-native": { Platform: { OS: platform } },
    "expo-secure-store": { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
      getItemAsync: async () => { reads++; return raw; },
      setItemAsync: async (_key: string, value: string) => { raw = value; } },
    "./sessionStorage": { readStoredSession: async () => session },
    "./sessionEvents": { getSessionRevision: () => revision },
  };
  runInNewContext(ts.transpileModule(readFileSync(new URL("./canonicalGuestIdentity.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; },
    process: { env: { EXPO_PUBLIC_KT_CANONICAL_GUEST_IDENTITY: String(enabled) } }, Date: Clock,
    AbortController, setTimeout, clearTimeout,
    fetch: async (url: string, init: RequestInit) => {
      assert.equal(url, base + "/api/mobile/v1/identity/guest-identity");
      assert.equal(init.credentials, "omit");
      const headers = new Headers(init.headers);
      assert.equal(headers.get("x-mobile-platform"), platform);
      calls.push(headers.get("x-kt-guest-identity"));
      if (respond) return respond(init);
      if (fail) return Response.json({}, { status: 503 });
      return Response.json({ credential: token, expiresAt: new Date(now + 3600_000).toISOString() });
    },
  });
  return { ...exports, calls, reads: () => reads, stored: () => raw ? JSON.parse(raw) as { credential: string; expiresAt: string } : null,
    now: () => now, advance: (ms: number) => { now += ms; }, clear: () => { raw = null; },
    fail: () => { fail = true; }, respond: (fn: (request: RequestInit) => Promise<Response>) => { respond = fn; },
    login: () => { session = { user: { id: "registered" } }; revision++; },
  };
}

for (const platform of ["android", "ios"] as const) {
  test(platform + ": an eligible return renews the held token and persists server expiry", async () => {
    const f = fixture(platform);
    const original = f.stored()!.expiresAt;
    assert.equal(await f.readNativeCanonicalGuest(base), token);
    assert.equal(f.calls.length, 0, "optional consent reader never renews");
    f.advance(1800_000);
    assert.equal(await f.ensureNativeCanonicalGuest(base), token);
    assert.deepEqual(f.calls, [token]);
    assert.ok(Date.parse(f.stored()!.expiresAt) > Date.parse(original));
    assert.equal(await f.ensureNativeCanonicalGuest(base), token);
    assert.equal(f.calls.length, 1, "deduplicate immediate operations");
    f.advance(1800_000);
    assert.equal(await f.ensureNativeCanonicalGuest(base), token);
    assert.deepEqual(f.calls, [token, token]);
    f.fail(); f.advance(1800_000);
    assert.equal(await f.ensureNativeCanonicalGuest(base), token, "temporary failure does not discard an active credential");
    assert.equal(f.calls.length, 3);
  });
}

test("a locally expired token is still presented for server-side expiry determination; clearing sends no token", async () => {
  const f = fixture("ios");
  f.advance(3600_001);
  assert.equal(await f.readNativeCanonicalGuest(base), null);
  f.respond(async () => Response.json({ credential: replacement, expiresAt: new Date(f.now() + 3600_000).toISOString() }));
  assert.equal(await f.ensureNativeCanonicalGuest(base), replacement);
  assert.deepEqual(f.calls, [token]);
  f.clear(); f.advance(1800_000);
  assert.equal(await f.ensureNativeCanonicalGuest(base), replacement);
  assert.deepEqual(f.calls, [token, null]);
});

test("disabled, production and authenticated native contexts do not issue or renew", async () => {
  const disabled = fixture("android", false);
  assert.equal(await disabled.ensureNativeCanonicalGuest(base), null);
  assert.equal(disabled.reads(), 0);
  const f = fixture("ios");
  assert.equal(await f.ensureNativeCanonicalGuest("https://kurioticket.com"), null);
  assert.equal(f.reads(), 0);
  f.login();
  assert.equal(await f.ensureNativeCanonicalGuest(base), null);
  assert.equal(f.calls.length, 0);
});

test("a renewal response crossing an account transition is not stored or attached", async () => {
  const f = fixture("ios");
  const previous = f.stored()!.expiresAt;
  let complete!: (value: Response) => void;
  let begin!: () => void;
  const started = new Promise<void>(resolve => { begin = resolve; });
  f.respond(() => new Promise(resolve => { complete = resolve; begin(); }));
  const pending = f.ensureNativeCanonicalGuest(base);
  await started;
  f.login();
  complete(Response.json({ credential: token, expiresAt: new Date(f.now() + 7200_000).toISOString() }));
  assert.equal(await pending, null);
  assert.equal(f.stored()!.expiresAt, previous);
});
