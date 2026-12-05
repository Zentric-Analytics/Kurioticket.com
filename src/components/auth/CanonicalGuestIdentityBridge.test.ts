import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";

function fixture() {
  let now = Date.parse("2026-12-05T00:00:00Z");
  let status = "unauthenticated", pathname = "/";
  let calls = 0;
  const listeners = new Map<string, () => void>();
  const browser = { visibilityState: "visible",
    addEventListener: (name: string, fn: () => void) => { listeners.set(name, fn); },
    removeEventListener: (name: string) => { listeners.delete(name); } };
  let cleanup: (() => void) | void;
  const modules: Record<string, unknown> = {
    react: { useEffect: (fn: () => (() => void) | void) => { cleanup?.(); cleanup = fn(); } },
    "next-auth/react": { useSession: () => ({ status }) },
    "next/navigation": { usePathname: () => pathname },
  };
  class Clock extends Date { static now() { return now; } }
  const exports: { ensureCanonicalWebGuest: () => Promise<void>; CanonicalGuestIdentityBridge: () => null } = {} as never;
  runInNewContext(ts.transpileModule(readFileSync(new URL("./CanonicalGuestIdentityBridge.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; },
    process: { env: { NEXT_PUBLIC_KT_CANONICAL_GUEST_IDENTITY: "true" } }, Date: Clock, AbortSignal,
    document: browser, window: { ...browser, location: { origin: "https://staging.kurioticket.com" } },
    navigator: { locks: { request: async (_name: string, fn: () => Promise<void>) => fn() } },
    fetch: async (url: string, init: RequestInit) => {
      calls++; assert.equal(url, "/api/identity/guest-identity"); assert.equal(init.method, "POST");
      assert.equal(init.credentials, "same-origin");
      return Response.json({ available: true, expiresAt: new Date(now + 3600_000).toISOString() });
    },
  });
  return {
    ...exports, calls: () => calls, advance: (ms: number) => { now += ms; },
    render: (path: string, auth = "unauthenticated") => {
      pathname = path; status = auth; exports.CanonicalGuestIdentityBridge();
    },
    visible: (value: boolean) => { browser.visibilityState = value ? "visible" : "hidden"; listeners.get("visibilitychange")?.(); },
    event: (name: string) => listeners.get(name)?.(), listeners,
  };
}

test("foreground web returns renew before expiry, but duplicate events and hidden pages do not", async () => {
  const f = fixture();
  f.render("/");
  await f.ensureCanonicalWebGuest();
  assert.equal(f.calls(), 1);
  f.event("focus"); f.event("pageshow");
  await f.ensureCanonicalWebGuest();
  assert.equal(f.calls(), 1);
  f.advance(1800_000);
  f.visible(false);
  f.event("focus");
  await f.ensureCanonicalWebGuest();
  assert.equal(f.calls(), 1);
  f.visible(true);
  await f.ensureCanonicalWebGuest();
  assert.equal(f.calls(), 2, "renew on return even before original expiry");
  f.advance(1800_000);
  f.render("/hotels");
  await f.ensureCanonicalWebGuest();
  assert.equal(f.calls(), 3);
  f.render("/account", "authenticated");
  assert.equal(f.listeners.size, 0);
  f.advance(1800_000);
  f.event("focus"); f.event("visibilitychange");
  assert.equal(f.calls(), 3);
});
