import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { createJiti } from "jiti";

// Run against a migrated, disposable loopback PostgreSQL database. Set
// ADMIN_GUEST_NAVIGATION_SOURCE and ADMIN_GUEST_NAVIGATION_BASELINE=1 to
// reproduce the old behavior using an exact separate source checkout.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const selected = path.resolve(process.env.ADMIN_GUEST_NAVIGATION_SOURCE || repo);
const source = path.join(selected, "src");
const databaseUrl = new URL(process.env.ADMIN_GUEST_NAVIGATION_DATABASE_URL || "postgresql://invalid.invalid/");
assert.ok(
  databaseUrl.protocol === "postgresql:" && ["127.0.0.1", "localhost", "[::1]"].includes(databaseUrl.hostname)
  && databaseUrl.pathname === "/kurioticket_phase4a_admin_browser_test" && !databaseUrl.search && !databaseUrl.hash,
  "Use the isolated loopback Admin browser test database",
);
const baseline = process.env.ADMIN_GUEST_NAVIGATION_BASELINE === "1";
const port = Number(process.env.ADMIN_GUEST_NAVIGATION_PORT || "3294");
assert.ok(Number.isInteger(port) && port > 1024 && port <= 65535);
const origin = `http://127.0.0.1:${port}`;
Object.assign(process.env, { DATABASE_URL: databaseUrl.href, TRAVEL_PROVIDER_MODE: "staging", NEXT_PUBLIC_APP_URL: origin });

const dependencies = path.join(repo, "node_modules");
const jiti = createJiti(import.meta.url, { alias: { "@": source,
  "server-only": path.join(dependencies, "next/dist/compiled/server-only/empty.js") } });
const { getPrisma } = await jiti.import(path.join(source, "lib/prisma.ts"));
const { recordProviderRedirect } = await jiti.import(path.join(source, "services/providerHandoffStore.ts"));
const db = getPrisma();
const seeded = { visitors: [], searches: [], redirects: [] };
const now = Date.now();
const minute = 60_000;

async function seed({ version, retained = false }) {
  const sessionId = randomUUID();
  const visitorId = "qa-visitor-" + randomUUID();
  const expiry = now + (retained ? 10 : -10) * minute;
  await db.visitor.create({ data: { id: visitorId, tokenHash: randomUUID(), consentStatus: "GRANTED",
    firstSeenAt: new Date(now - 30 * minute), lastSeenAt: new Date(now - 12 * minute) } });
  seeded.visitors.push(visitorId);
  const product = version === 1 ? "flight" : "hotel";
  const bindingId = randomUUID();
  const requestId = randomUUID();
  const sessionQuery = { applicationSource: "WEB", environment: "staging", operationalSessionId: sessionId,
    operationalSessionExpiresAtMs: expiry };
  const search = await db.searchHistory.create({ data: { type: product.toUpperCase(), requestId,
    visitorId, destination: "Navigation fixture search", resultCount: 2, createdAt: new Date(now - 12 * minute),
    query: { ...sessionQuery, handoffBindingId: bindingId } } });
  seeded.searches.push(search.id);
  const earlier = await db.searchHistory.create({ data: { type: "CAR", requestId: randomUUID(),
    destination: "Earlier session-only search", resultCount: 1, createdAt: new Date(now - 19 * minute), query: sessionQuery } });
  seeded.searches.push(earlier.id);
  const replacementId = !retained && version === 2 ? randomUUID() : null;
  if (replacementId) {
    const replacement = await db.searchHistory.create({ data: { type: "CAR", requestId: randomUUID(),
      destination: "Unrelated replacement search", resultCount: 1, createdAt: new Date(now - minute),
      query: { ...sessionQuery, operationalSessionId: replacementId, operationalSessionExpiresAtMs: now + 20 * minute } } });
    seeded.searches.push(replacement.id);
  }
  const requestedAt = now - 1_000;
  const resultId = randomUUID();
  const verifiedSearch = { requestId, bindingId, owner: "guest" };
  const receipt = await recordProviderRedirect({
    type: product, provider: "Synthetic navigation provider", destinationUrl: "https://provider.example.invalid/fixture",
    applicationSource: "WEB", userId: null, visitorId: retained ? visitorId : null, resultId,
    verifiedSearch, requestedAt, resultBindingId: bindingId, handoffId: randomUUID(), originatingGuestSessionId: sessionId,
    ...(retained ? { operationalSessionId: sessionId, operationalSessionExpiresAtMs: expiry, requestId } : {}),
    ...(replacementId ? { operationalSessionId: replacementId, operationalSessionExpiresAtMs: now + 20 * minute } : {}),
    ...(version === 2 ? { acceptedSearchResult: { version: 2, product, ...verifiedSearch, environment: "staging",
      transport: "web", requestedAtMs: requestedAt, acceptedAtMs: requestedAt + 1,
      authorization: { scope: "search", expiresAtMs: now + 10 * minute },
      selection: { resultId, expiresAt: now + 10 * minute, generation: { id: randomUUID() } } } } : {}),
  });
  if (receipt?.id) seeded.redirects.push(receipt.id);
  assert.equal(receipt?.searchHistoryId, search.id, "Fixture writer must accept the exact search");
  assert.equal(receipt.correlation, "linked");
  const durable = await db.redirectLog.findUniqueOrThrow({ where: { id: receipt.id } });
  assert.equal(durable.visitorId, retained ? visitorId : null);
  assert.equal(durable.metadata.verifiedSearchResult.version, version);
  assert.equal(durable.metadata.originatingGuestSessionId, sessionId);
  return { version, product, sessionId, visitorId, replacementId, earlierId: earlier.id, receiptId: receipt.id, searchId: search.id };
}

const scratch = await mkdtemp(path.join(process.env.ADMIN_GUEST_NAVIGATION_WORK || os.tmpdir(), "kt-guest-navigation-"));
const put = async (file, contents) => {
  const target = path.join(scratch, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, contents);
};
let server, browser;

try {
  const cases = [await seed({ version: 1 }), await seed({ version: 2 })];
  const control = await seed({ version: 1, retained: true });
  await symlink(dependencies, path.join(scratch, "node_modules"));
  await put("package.json", JSON.stringify({ private: true }));
  await put("tsconfig.json", JSON.stringify({ compilerOptions: { jsx: "react-jsx",
    paths: { "@/*": [path.join(source, "*")] } } }));
  await put("next.config.mjs", `
    import path from "node:path";
    export default { devIndicators: false, agentRules: false, experimental: { externalDir: true },
      webpack(config) {
        const auth = path.resolve("fixture-admin-auth.js");
        Object.assign(config.resolve.alias, {
          "@/lib/auth-guards$": auth, "@/lib/auth$": auth, "next-auth$": auth, "@": ${JSON.stringify(source)},
        });
        return config;
      },
    };
  `);
  await put("fixture-admin-auth.js", `
    export const authOptions = {};
    export async function getServerSession() { return { user: { id: "qa-admin", role: "ADMIN", email: "qa-admin@example.invalid" } }; }
    export const requireAdminSession = getServerSession;
    export const requireUserSession = getServerSession;
  `);
  await put("app/layout.jsx", 'export default function Layout({children}) { return <html lang="en"><body>{children}</body></html>; }');
  await put("app/ready/route.js", 'export function GET() { return new Response("fixture ready"); }');
  for (const file of ["app/admin/users/page.tsx", "app/admin/users/[kind]/[id]/activity/page.tsx",
    "app/admin/users/[kind]/[id]/activity/all/page.tsx"]) {
    await put(file, await readFile(path.join(source, file), "utf8"));
  }
  const serverLog = createWriteStream(path.join(scratch, "next.log"));
  server = spawn(process.execPath, [path.join(dependencies, "next/dist/bin/next"), "dev", "--webpack", "--hostname", "127.0.0.1", "-p", String(port)],
    { cwd: scratch, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1",
      ADMIN_EMAILS: "qa-admin@example.invalid" } });
  server.stdout.pipe(serverLog, { end: false });
  server.stderr.pipe(serverLog, { end: false });
  server.once("close", () => serverLog.end());
  console.log("Synthetic Next fixture log:", path.join(scratch, "next.log"));
  await expect.poll(async () => {
    assert.equal(server.exitCode, null);
    try { return await (await fetch(origin + "/ready", { signal: AbortSignal.timeout(1500) })).text(); }
    catch { return ""; }
  }, { timeout: 30_000 }).toBe("fixture ready");

  function activity(id, full = false) { return `/admin/users/guest/${id}/activity${full ? "/all" : ""}`; }
  function directory(id) { return `/admin/users?tab=GUEST&date=all&q=${id}`; }
  function matchesActivityUrl(url, expectedPath, returnHref, tab) {
    return url.pathname === expectedPath && url.searchParams.get("range") === "all"
      && url.searchParams.get("usersReturn") === returnHref && (!tab || url.searchParams.get("tab") === tab);
  }
  async function direct(id, full, search, target) {
    const pathname = activity(id, full);
    const response = await fetch(origin + pathname + "?" + search, { redirect: "manual", signal: AbortSignal.timeout(55_000) });
    const expectedStatus = target ? 307 : 200;
    const location = response.headers.get("location");
    if (target && location) {
      const url = new URL(location, origin);
      assert.ok(matchesActivityUrl(url, activity(target, full), search.get("usersReturn"), search.get("tab")), "Canonical redirect changed Activity context");
      assert.equal(url.searchParams.get("product"), search.get("product"));
    }
    assert.equal(response.status, expectedStatus, pathname);
    assert.equal(Boolean(location), Boolean(target));
    await response.body?.cancel();
    return response.status;
  }

  browser = await chromium.launch({ executablePath: process.env.ADMIN_GUEST_NAVIGATION_CHROMIUM, headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
  await context.route(/https?:\/\/./, route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  const timeout = { timeout: 30_000 };
  const event = id => page.locator(`[data-activity-id="r-${id}"]`);
  for (const item of cases) {
    const { version, product, sessionId, visitorId, receiptId, searchId, earlierId, replacementId } = item;
    await page.goto(origin + directory(sessionId));
    const original = page.getByRole("link", { name: "Guest ID: " + sessionId, exact: true });
    await expect(original).toBeVisible(timeout);
    const href = new URL(await original.getAttribute("href"), origin);
    const returnHref = href.searchParams.get("usersReturn");
    assert.equal(href.pathname, activity(sessionId));
    assert.ok(returnHref);
    const returnedDirectory = new URL(returnHref, origin);
    assert.equal(returnedDirectory.pathname, "/admin/users");
    assert.equal(returnedDirectory.searchParams.get("q"), sessionId);
    assert.equal(returnedDirectory.searchParams.get("tab"), "GUEST");
    assert.equal(returnedDirectory.searchParams.get("date"), "all");
    const filter = new URLSearchParams({ range: "all", usersReturn: returnHref, tab: "handoffs", product: product.toUpperCase() });
    const target = baseline ? visitorId : null;
    const overviewStatus = await direct(sessionId, false, href.searchParams, target);
    const fullStatus = await direct(sessionId, true, filter, target);
    await original.click();
    await expect(page).toHaveURL(url => matchesActivityUrl(url, activity(target || sessionId), returnHref), timeout);
    if (!baseline) {
      await expect(event(receiptId)).toHaveCount(1, timeout);
      await event(receiptId).locator("summary").click();
      const originalSearch = event(receiptId).getByRole("link", { name: "View original search" });
      await expect(originalSearch).toHaveAttribute("href", new RegExp("^/admin/searches/" + searchId + "\\?"), timeout);
      await page.getByRole("link", { name: "View all activity", exact: true }).click();
      await expect(page).toHaveURL(url => matchesActivityUrl(url, activity(sessionId, true), returnHref), timeout);
      await page.getByRole("link", { name: "Provider handoffs", exact: true }).click();
      await expect(page).toHaveURL(url => matchesActivityUrl(url, activity(sessionId, true), returnHref, "handoffs"), timeout);
      await expect(event(receiptId)).toHaveCount(1, timeout);
    }
    await page.goto(origin + activity(visitorId, true) + "?range=all");
    await expect(page.getByTestId("unified-activity-list")).toBeVisible(timeout);
    await expect(event(receiptId)).toHaveCount(0, timeout);
    await expect(page.locator(`[data-activity-id="s-${earlierId}"]`)).toHaveCount(baseline ? 1 : 0, timeout);
    if (replacementId) {
      await page.goto(origin + activity(replacementId, true) + "?range=all");
      await expect(page.getByTestId("unified-activity-list")).toBeVisible(timeout);
      await expect(event(receiptId)).toHaveCount(0, timeout);
    }
    console.log(`V${version} Directory link: overview GET ${overviewStatus}, All Activity GET ${fullStatus}, browser reached ${baseline ? "the incorrect Visitor" : "the original guest"}.`);
  }
  await page.goto(origin + directory(control.visitorId));
  const retained = page.getByRole("link", { name: "Guest ID: " + control.visitorId, exact: true });
  await expect(retained).toBeVisible(timeout);
  const controlReturn = new URL(await retained.getAttribute("href"), origin).searchParams.get("usersReturn");
  assert.ok(controlReturn);
  const controlQuery = new URLSearchParams({ range: "all", usersReturn: controlReturn });
  await direct(control.sessionId, false, controlQuery, control.visitorId);
  await direct(control.sessionId, true, controlQuery, control.visitorId);
  await retained.click();
  await expect(page).toHaveURL(url => matchesActivityUrl(url, activity(control.visitorId), controlReturn), timeout);
  await expect(event(control.receiptId)).toHaveCount(1, timeout);
  console.log("Same-Visitor control: both session GETs redirect, and the Visitor's Directory link retains the handoff.");
} finally {
  await browser?.close();
  if (server?.exitCode === null && server.signalCode === null) {
    const closed = once(server, "close");
    server.kill("SIGTERM");
    await closed;
  }
  try {
    await db.redirectLog.deleteMany({ where: { id: { in: seeded.redirects } } });
    await db.searchHistory.deleteMany({ where: { id: { in: seeded.searches } } });
    await db.visitor.deleteMany({ where: { id: { in: seeded.visitors } } });
  } finally {
    await db.$disconnect();
  }
}
