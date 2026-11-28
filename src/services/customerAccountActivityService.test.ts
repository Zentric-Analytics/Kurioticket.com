import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { customerAccountActivityHeader } from "@/lib/customerAccountActivity";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { createCustomerAccountActivityRecorder } from "./customerAccountActivityService";

function fixture() {
  const tasks: Array<() => Promise<void>> = [];
  const writes: Prisma.AnalyticsEventUncheckedCreateInput[] = [];
  let actor = { userId: "owner", visitorId: "visitor" } as { userId: string; visitorId: string | null };
  let trackingDisabledAt: Date | null = null;
  const tx = {
    $queryRaw: async () => [{ id: "owner", status: "ACTIVE", emailVerified: new Date(0) }],
    visitor: { findUnique: async () => ({ currentUserId: "owner", consentStatus: "GRANTED", trackingDisabledAt, identityLinks: [{ userId: "owner" }] }) },
    analyticsEvent: { create: async ({ data }: { data: Prisma.AnalyticsEventUncheckedCreateInput }) => writes.push(data) },
  };
  const database = { $transaction: async (run: (client: typeof tx) => Promise<void>) => run(tx) };
  const record = createCustomerAccountActivityRecorder({
    database: () => database as unknown as PrismaClient,
    identity: async () => ({ ...actor, applicationSource: "WEB" }),
    schedule: task => tasks.push(task),
  });
  return {
    record, tasks, writes,
    setActor: (next: typeof actor) => { actor = next; },
    withdraw: () => { trackingDisabledAt = new Date(); },
  };
}

function operation(eventId: string, method = "PATCH", otherHeaders: Record<string, string> = {}) {
  return new Request("https://account.example.test/api/account/travel-preferences", {
    method, headers: { [customerAccountActivityHeader]: eventId, "sec-ch-ua-mobile": "?0", ...otherHeaders },
    body: JSON.stringify({ homeAirport: "SYNTHETIC" }),
  });
}

test("confirmed account activity uses closed outcome metadata and the current verified actor", async () => {
  const f = fixture();
  const eventId = randomUUID();
  f.record(operation(eventId.toUpperCase()), "owner", "travel_preferences_saved");
  assert.equal(f.tasks.length, 1);
  assert.equal(f.writes.length, 0);
  await f.tasks[0]();
  assert.ok(f.writes[0]?.createdAt instanceof Date);
  const written = { ...f.writes[0] };
  delete written.createdAt;
  assert.deepEqual(written, { userId: "owner", visitorId: "visitor", type: "ACCOUNT_ACTION", name: "travel_preferences_saved", metadata: {
    interface: "customer", originalIdentity: "registered", recordPurpose: "optional_analytics", eventId, outcome: "confirmed",
    platform: "Desktop web (reported)", applicationSource: "WEB", environment: getPublicEnvironment(),
  } });
});

test("invalid and cross-site observations never schedule; revoked or replaced contexts never write", async () => {
  const f = fixture();
  f.record(operation("invalid"), "owner", "travel_preferences_saved");
  f.record(operation(randomUUID(), "POST"), "owner", "travel_preferences_saved");
  f.record(operation(randomUUID(), "PATCH", { "sec-fetch-site": "cross-site" }), "owner", "travel_preferences_saved");
  assert.equal(f.tasks.length, 0);

  f.record(operation(randomUUID()), "owner", "travel_preferences_saved");
  f.setActor({ userId: "other", visitorId: "visitor" });
  await f.tasks.shift()?.();
  f.record(operation(randomUUID()), "owner", "travel_preferences_saved");
  f.setActor({ userId: "owner", visitorId: null });
  await f.tasks.shift()?.();
  f.record(operation(randomUUID(), "DELETE"), "owner", "notification_removed");
  f.setActor({ userId: "owner", visitorId: "visitor" });
  f.withdraw();
  await f.tasks.shift()?.();
  assert.deepEqual(f.writes, []);
});
