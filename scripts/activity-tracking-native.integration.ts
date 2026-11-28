import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { issueMobileSession } from "../src/lib/account-session";
import { customerAccountActivityHeader } from "../src/lib/customerAccountActivity";
import { getPrisma } from "../src/lib/prisma";

// Use a running isolated application with the same migrated disposable PostgreSQL database.
const app = new URL(process.env.ACTIVITY_QA_URL || "http://invalid");
const database = new URL(process.env.DATABASE_URL || "http://invalid");
assert.equal(app.protocol, "http:");
assert.equal(app.hostname, "127.0.0.1");
assert.equal(app.pathname, "/");
assert.equal(database.protocol, "postgresql:");
assert.equal(database.hostname, "127.0.0.1");
assert.equal(database.pathname, "/kurioticket_activity_qa");

const db = getPrisma();
const visitorPath = "/api/mobile/v1/identity/visitor";
const travelPreferences = "/api/mobile/v1/travel-preferences";

function nativeHttp(url: URL, method: string, headers: Headers, body?: object): Promise<{ status: number; body: Record<string, unknown> }> {
  // Node fetch adds a Sec-Fetch-Mode header, which deliberately invalidates
  // the app-platform assertion used by this synthetic native request.
  return new Promise((resolve, reject) => {
    const request = httpRequest(url, { method, headers: Object.fromEntries(headers) }, response => {
      response.setEncoding("utf8");
      let raw = "";
      response.on("data", chunk => { raw += chunk; });
      response.on("error", reject);
      response.on("end", () => {
        try { resolve({ status: response.statusCode ?? 0, body: JSON.parse(raw) }); }
        catch (error) { reject(error); }
      });
    });
    request.setTimeout(15_000, () => request.destroy(new Error("Local native activity request timed out")));
    request.on("error", reject);
    request.end(body && JSON.stringify(body));
  });
}

function activityRows(eventId: string) {
  return db.analyticsEvent.findMany({ where: { metadata: { path: ["eventId"], equals: eventId } } });
}

async function waitForActivity(eventId: string) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const rows = await activityRows(eventId);
    if (rows.length) return rows;
    await delay(100);
  }
  assert.fail("expected the committed native mutation to have a history event");
}

for (const platform of ["ios", "android"] as const) {
  test(`${platform} activity ingress verifies subsection and committed account mutation ownership`, async () => {
    const user = await db.user.create({ data: { email: `activity-native-${randomUUID()}@example.test`, emailVerified: new Date() } });
    const eventIds: string[] = [];
    const nextEvent = () => { const id = randomUUID(); eventIds.push(id); return id; };
    const visitors: string[] = [];
    try {
      const session = await issueMobileSession(user.id, "PASSWORD", "PRIMARY", { platform, appVersion: "0.3.0" });
      const call = async (path: string, input: { method?: string; token?: string; eventId?: string; body?: object } = {}) => {
        const headers = new Headers({ "Content-Type": "application/json", "X-Mobile-Platform": platform, "X-Mobile-App-Version": "0.3.0", "User-Agent": `KurioticketMobile/0.3.0 (${platform}; Native)` });
        headers.set("Authorization", `Bearer ${session.token}`);
        if (input.token) headers.set("X-Kt-Visitor", input.token);
        if (input.eventId) headers.set(customerAccountActivityHeader, input.eventId);
        return nativeHttp(new URL(path, app), input.method ?? "POST", headers, input.body);
      };

      const accepted = await call(visitorPath, { body: { analytics: true, policyVersion: "analytics-visitor-v2" } });
      assert.equal(accepted.status, 201);
      const token = accepted.body.visitorToken;
      assert.ok(typeof token === "string");
      assert.match(token, /^[A-Za-z0-9_-]{43}$/);
      const stored = await db.visitor.findUniqueOrThrow({ where: { tokenHash: createHash("sha256").update(token).digest("hex") } });
      visitors.push(stored.id);

      const unlinkedEvent = nextEvent();
      assert.equal((await call(travelPreferences, { method: "PATCH", token, eventId: unlinkedEvent, body: { homeAirport: "SEA" } })).status, 200);
      const merged = await call("/api/mobile/v1/identity/merge", { token });
      assert.equal(merged.body.merged, true);
      assert.equal(merged.body.visitorToken, token);

      const invalidSection = await call("/api/activity/page-views", { token, body: { eventId: nextEvent(), pageKey: "flight_fare_details", previousPageKey: "hotel_details" } });
      assert.equal(invalidSection.status, 400);
      const section = nextEvent();
      const sectionBody = { eventId: section, pageKey: "travel_home_airport", previousPageKey: "travel_preferences" };
      const sightings = await Promise.all(Array.from({ length: 3 }, () => call("/api/activity/page-views", { token, body: sectionBody })));
      assert.ok(sightings.every(outcome => outcome.status === 202 && outcome.body.accepted === true));
      const [trackedSection] = await activityRows(section);
      assert.equal((await activityRows(section)).length, 1);
      assert.equal(trackedSection.userId, user.id);

      const savedEvent = nextEvent();
      const first = await call(travelPreferences, { method: "PATCH", token, eventId: savedEvent, body: { homeAirport: "LHR", preferredAirlines: ["BA"] } });
      assert.equal(first.status, 200);
      assert.equal((first.body.preferences as { homeAirport?: string }).homeAirport, "LHR");
      const rows = await waitForActivity(savedEvent);
      assert.equal(rows.length, 1);
      const [activity] = rows;
      assert.equal(activity.type, "ACCOUNT_ACTION");
      assert.equal(activity.name, "travel_preferences_saved");
      assert.equal(activity.userId, user.id);
      assert.equal(activity.visitorId, stored.id);
      const metadata = activity.metadata as Record<string, unknown>;
      assert.equal(metadata.platform, platform === "ios" ? "iOS app" : "Android app");
      assert.equal(metadata.interface, "customer");
      assert.equal(metadata.outcome, "confirmed");
      assert.doesNotMatch(JSON.stringify(metadata), /LHR|"BA"|homeAirport|preferredAirlines/);
      const replay = await call(travelPreferences, { method: "PATCH", token, eventId: savedEvent, body: { homeAirport: "LHR", preferredAirlines: ["BA"] } });
      assert.equal(replay.status, 200);

      const notification = await db.notification.create({ data: { userId: user.id, type: "SYSTEM", title: "fixture private title", body: "fixture private body" } });
      const notificationPath = `/api/mobile/v1/notifications/${notification.id}`;
      const notificationEvent = nextEvent();
      const read = await call(notificationPath, { method: "PATCH", token, eventId: notificationEvent });
      assert.equal(read.body.changed, true);
      const [notificationActivity] = await waitForActivity(notificationEvent);
      assert.equal(notificationActivity.name, "notification_marked_read");
      assert.equal(notificationActivity.userId, user.id);
      const notificationEvidence = JSON.stringify(notificationActivity.metadata);
      assert.ok(!notificationEvidence.includes(notification.id));
      assert.doesNotMatch(notificationEvidence, /fixture private/);
      const noChangeEvent = nextEvent();
      assert.equal((await call(notificationPath, { method: "PATCH", token, eventId: noChangeEvent })).body.changed, false);

      const invalidEvent = nextEvent();
      assert.equal((await call(travelPreferences, { method: "PATCH", token, eventId: invalidEvent, body: { preferredAirlines: [17] } })).status, 400);
      const deniedEvent = nextEvent();
      assert.equal((await call(travelPreferences, { method: "PATCH", eventId: deniedEvent, body: { homeAirport: "JFK" } })).status, 200);
      const withdrawal = await call(visitorPath, { method: "DELETE", token });
      assert.equal(withdrawal.body.analyticsTracking, "disabled");
      const withdrawnEvent = nextEvent();
      const afterWithdrawal = await call(travelPreferences, { method: "PATCH", token, eventId: withdrawnEvent, body: { homeAirport: "SFO" } });
      assert.equal(afterWithdrawal.status, 200);
      assert.equal((afterWithdrawal.body.preferences as { homeAirport?: string }).homeAirport, "SFO");
      await delay(500);
      assert.equal((await activityRows(savedEvent)).length, 1);
      for (const id of [unlinkedEvent, invalidEvent, deniedEvent, withdrawnEvent, noChangeEvent]) assert.deepEqual(await activityRows(id), []);
    } finally {
      await db.analyticsEvent.deleteMany({ where: { OR: [{ userId: user.id }, ...eventIds.map(eventId => ({ metadata: { path: ["eventId"], equals: eventId } }))] } });
      await db.visitor.deleteMany({ where: { id: { in: visitors } } });
      await db.user.delete({ where: { id: user.id } });
    }
  });
}

test.after(async () => { await db.$disconnect(); });
