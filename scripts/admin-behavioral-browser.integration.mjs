import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { chromium, devices } from "@playwright/test";

// Start a local application backed by the same disposable PostgreSQL DB as this script.
// List the three synthetic Admin accounts below in the local application's ADMIN_EMAILS.
// Run against the ordinary null-policy source with ADMIN_BEHAVIOR_QA_VARIANT=disabled.
// The synthetic variant requires a separate disposable source copy whose policy loader
// grants the actor and viewers below scope synthetic-navigation-qa for 48-hour visibility.
// Its allowed destinations are /admin, /admin#notifications, /admin/users,
// /admin/users#registered, and /admin/users/[kind]/[id]/activity. The synthetic viewer
// IDs are the actor and viewer below. Only the actor may collect in this fixture.
const app = new URL(process.env.ADMIN_BEHAVIOR_QA_URL);
const database = new URL(process.env.DATABASE_URL);
const variant = process.env.ADMIN_BEHAVIOR_QA_VARIANT;
assert.equal(app.hostname, '127.0.0.1');
assert.equal(app.protocol, 'http:');
assert.equal(database.protocol, 'postgresql:');
assert.equal(database.hostname, '127.0.0.1');
assert.equal(database.pathname, '/kurioticket_admin_behavior_qa');
assert.ok(variant === 'disabled' || variant === 'synthetic');
const endpoint = '/api/admin/behavioral-activity';
const recordName = 'admin_navigation_observed';
const contextHeader = 'x-kt-admin-activity-context';
const fixturePolicy = 'synthetic-navigation-qa';
const actors = {
  actor: { id: 'qa-admin-behavior-actor', email: 'qa-admin-behavior-actor@example.test', role: 'ADMIN' },
  viewer: { id: 'qa-admin-behavior-viewer', email: 'qa-admin-behavior-viewer@example.test', role: 'ADMIN' },
  outsider: { id: 'qa-admin-behavior-outsider', email: 'qa-admin-behavior-outsider@example.test', role: 'ADMIN' },
  subject: { id: 'qa-admin-behavior-subject', email: 'qa-admin-behavior-subject@example.test', role: 'USER' },
};
const db = new Client({ connectionString: database.href });
const pagePath = (id = actors.actor.id) => `/admin/users/user/${id}/activity/all?range=all&interface=admin`;
const destination = '/admin/users/[kind]/[id]/activity';
const occurred = request => new URL(request.url()).pathname === endpoint && request.method() === 'POST' ? request.postDataJSON() : null;
const read = async eventId => (await db.query('SELECT "userId", "visitorId", name, metadata FROM "AnalyticsEvent" WHERE name=$1 AND metadata->>\'eventId\'=$2', [recordName, eventId])).rows;
const count = async () => (await db.query('SELECT count(*)::int AS count FROM "AnalyticsEvent" WHERE name=$1', [recordName])).rows[0].count;
async function checkRows(response, expectedCategory, expectedDestination, platform = 'desktop_web') {
  assert.equal(response.status(), 201);
  const payload = occurred(response.request());
  const rows = await read(payload.eventId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].userId, actors.actor.id);
  assert.equal(rows[0].visitorId, null);
  assert.deepEqual(rows[0].metadata, { recordPurpose: 'admin_employee_behavior', interface: 'admin', originalIdentity: 'administrator',
    transport: 'web', platform, environment: 'production', policyId: fixturePolicy,
    eventId: payload.eventId, category: expectedCategory, destinationKey: expectedDestination });
  return payload;
}
async function authenticContext(browser, account, password, device = 'Desktop Chrome') {
  const context = await browser.newContext({ ...devices[device], baseURL: app.href });
  context.setDefaultTimeout(40_000);
  await context.route(url => url.origin !== app.origin || url.pathname === '/_next/image', route => route.abort());
  const csrf = await context.request.get('/api/auth/csrf');
  assert.ok(csrf.ok());
  const reply = await context.request.post('/api/auth/callback/credentials', { form: {
    csrfToken: (await csrf.json()).csrfToken, email: account.email, password, callbackUrl: app.href, json: 'true',
  } });
  assert.ok(reply.ok());
  const session = await context.request.get('/api/auth/session');
  assert.equal((await session.json()).user.email, account.email);
  const page = await context.newPage();
  await page.goto('/faq', { waitUntil: 'domcontentloaded' });
  const banner = page.locator('[data-cookie-consent-banner]');
  await banner.getByRole('button', { name: 'Cookie preferences', exact: true }).click();
  const settings = page.locator('[data-cookie-consent-preferences]');
  const analytics = settings.getByRole('switch', { name: 'Analytics cookies' });
  if (await analytics.getAttribute('aria-checked') === 'true') await analytics.click();
  await settings.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await settings.waitFor({ state: 'hidden' });
  const identity = await page.evaluate(async () => (await fetch('/api/identity/visitor')).json());
  assert.equal(identity.analyticsTracking, 'disabled');
  return { context, page };
}
async function send(context, payload, proof, origin = app.origin) {
  const response = await context.request.post(endpoint, { data: payload, headers: {
    ...(origin ? { origin } : {}), ...(proof ? { [contextHeader]: proof } : {}),
  } });
  return { status: response.status(), body: await response.json() };
}
async function main() {
  await db.connect();
  const password = `${randomUUID()}Aa1!`;
  const passwordHash = await bcrypt.hash(password, 10);
  try {
    for (const account of Object.values(actors)) await db.query(`INSERT INTO "User" (id, email, name, role, status, "passwordHash", "emailVerified", "onboardedAt", "updatedAt")
      VALUES ($1, $2, $1, $3, 'ACTIVE', $4, now(), now(), now()) ON CONFLICT (id) DO UPDATE SET "passwordHash"=$4, "updatedAt"=now()`, [account.id, account.email, account.role, passwordHash]);
    const before = await count();
    const browser = await chromium.launch({ executablePath: process.env.ACTIVITY_QA_CHROMIUM });
    try {
      const { context, page } = await authenticContext(browser, actors.actor, password);
      const received = [];
      page.on('request', request => { const payload = occurred(request); if (payload) received.push(payload); });
      if (variant === 'disabled') {
        await page.goto('/admin', { waitUntil: 'domcontentloaded' });
        await page.goto('/admin/users', { waitUntil: 'domcontentloaded' });
        await page.getByRole('navigation', { name: 'User types' }).getByRole('link', { name: /^Registered \(/ }).click();
        await page.waitForURL(url => url.searchParams.get('tab') === 'REGISTERED');
        await sleep(900);
        assert.deepEqual(received, []);
        const attempted = await send(context, { eventId: randomUUID(), routeTemplate: '/admin/users' }, 'a'.repeat(43));
        assert.deepEqual(attempted, {status: 404, body: {accepted: false}});
        await page.goto(pagePath(), { waitUntil: 'domcontentloaded' });
        assert.equal(await page.getByText('Admin section opened', { exact: true }).count(), 0);
        assert.equal(await count(), before);
        console.log('PASS disabled source: actual admin routes and subsection emit no events; direct write rejected; no history visible');
        return;
      }
      const travel = async (navigate, template, section) => {
        const response = page.waitForResponse(reply => {
          const payload = occurred(reply.request());
          return payload?.routeTemplate === template && payload.section === section;
        });
        await navigate();
        return response;
      };
      await checkRows(await travel(() => page.goto('/admin'), '/admin'), 'page_visit', '/admin');
      const notificationButton = page.getByRole('button', { name: /admin notifications|admin alerts need attention/i });
      await checkRows(await travel(() => notificationButton.click(), '/admin', 'notifications'), 'section_visit', '/admin#notifications');
      await page.getByRole('button', { name: 'Close notifications', exact: true }).click();
      await checkRows(await travel(() => page.goto('/admin/users'), '/admin/users'), 'page_visit', '/admin/users');
      const subsection = await travel(() => page.getByRole('navigation', { name: 'User types' }).getByRole('link', { name: /^Registered \(/ }).click(), '/admin/users', 'registered');
      await page.waitForURL(url => url.searchParams.get('tab') === 'REGISTERED');
      const section = await checkRows(subsection, 'section_visit', '/admin/users#registered');
      const proof = await subsection.request().headerValue(contextHeader);
      assert.ok(proof && /^[A-Za-z0-9_-]{43}$/.test(proof));
      const retries = await Promise.all(Array.from({ length: 4 }, () => send(context, section, proof)));
      assert.ok(retries.every(item => item.status === 200 && item.body.accepted === true));
      assert.equal((await read(section.eventId)).length, 1);
      const collision = await send(context, { ...section, routeTemplate: '/admin', section: undefined }, proof);
      assert.equal(collision.status, 409);
      const unauthorized = await send(context, { eventId: randomUUID(), routeTemplate: '/admin/settings' }, proof);
      assert.equal(unauthorized.status, 404);
      const rawTarget = await send(context, { eventId: randomUUID(), routeTemplate: `/admin/users/user/${actors.subject.id}/activity` }, proof);
      assert.equal(rawTarget.status, 400);
      const invalidOrigin = await send(context, { eventId: randomUUID(), routeTemplate: '/admin/users' }, proof, 'http://another.example.test');
      assert.equal(invalidOrigin.status, 403);
      const subjectVisit = await travel(() => page.goto(`/admin/users/user/${actors.subject.id}/activity?range=all`), destination);
      await checkRows(subjectVisit, 'page_visit', destination);
      const excludedIds = [];
      const [{ metadata }] = await read(section.eventId);
      for (const [name, environment, hours] of [['environment', 'staging', 0], ['retention', 'production', 72]]) {
        const id = `qa-admin-behavior-${name}-${randomUUID()}`;
        excludedIds.push(id);
        await db.query(`INSERT INTO "AnalyticsEvent" (id, "userId", type, name, metadata, "createdAt")
          VALUES ($1, $2, 'PAGE_VIEW', $3, $4::jsonb, now() - $5 * interval '1 hour')`,
          [id, actors.actor.id, recordName, { ...metadata, environment, eventId: randomUUID() }, hours]);
      }
      await page.goto(pagePath(), { waitUntil: 'domcontentloaded' });
      await page.getByText('Admin section opened', { exact: true }).first().waitFor();
      for (const id of excludedIds) assert.equal(await page.locator(`[data-activity-id="e-${id}"]`).count(), 0);
      await page.goto(pagePath().replace('interface=admin', 'interface=customer'), { waitUntil: 'domcontentloaded' });
      assert.equal(await page.getByText('Admin section opened', { exact: true }).count(), 0);
      await page.goto(pagePath(actors.subject.id), { waitUntil: 'domcontentloaded' });
      assert.equal(await page.getByText('Admin page visited', { exact: true }).count(), 0);
      const { context: mobile, page: mobilePage } = await authenticContext(browser, actors.actor, password, 'Pixel 7');
      assert.equal((await send(mobile, { eventId: randomUUID(), routeTemplate: '/admin/users' }, proof)).status, 404);
      const [mobileVisit] = await Promise.all([
        mobilePage.waitForResponse(reply => occurred(reply.request())?.routeTemplate === '/admin'), mobilePage.goto('/admin'),
      ]);
      await checkRows(mobileVisit, 'page_visit', '/admin', 'mobile_web');
      const { context: viewer, page: viewerPage } = await authenticContext(browser, actors.viewer, password);
      assert.equal((await send(viewer, { eventId: randomUUID(), routeTemplate: '/admin/users' }, proof)).status, 404);
      await viewerPage.goto(pagePath(), { waitUntil: 'domcontentloaded' });
      await viewerPage.getByText('Admin section opened', { exact: true }).first().waitFor();
      const { page: outsider } = await authenticContext(browser, actors.outsider, password);
      await outsider.goto(pagePath(), { waitUntil: 'domcontentloaded' });
      assert.equal(await outsider.getByText('Admin section opened', { exact: true }).count(), 0);
      assert.equal((await db.query('SELECT count(*)::int AS count FROM "AnalyticsEvent" WHERE name=$1 AND "userId"<>$2', [recordName, actors.actor.id])).rows[0].count, 0);
      console.log('PASS synthetic authorized pipeline: page+section+subject ownership, 4-way replay, conflict/invalid scope/origin rejection, policy-gated Admin history, interface, environment and retention filters with customer analytics declined');
    } finally {
      await browser.close();
    }
  } finally {
    await db.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
