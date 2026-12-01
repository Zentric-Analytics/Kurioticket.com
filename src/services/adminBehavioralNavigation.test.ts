import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import definitions from "../../config/activity-tracking/definitions.json";
import { adminBehavioralContextHeader } from "@/lib/activityTrackingContract";
import { adminBehavioralDestinationKey, isAdminBehavioralRuntimeDestinationKey } from "@/lib/adminBehavioralActivity";
import { homepageCmsSections } from "@/lib/adminHomepageCms";
import { getAdminNavForRole } from "@/lib/adminNavigation";
import { createAdminBehavioralNavigationHandler, type AdminBehavioralNavigationRecord } from "./adminBehavioralNavigation";
import { createAdminBehavioralPolicy, readAdminBehavioralPolicy, type ApprovedAdminBehavioralPolicy } from "./adminBehavioralPolicy";

const template = "/admin/users/[kind]/[id]/activity";
const sourceToTemplate = (source: string) => source.replace(/^src\/app/, "").replace(/\/page\.[jt]sx?$/, "");
const origin = new URL(process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || "https://behavioral.example.invalid").origin;
const foreignOrigin = ["https://other.example.invalid", "https://alternate.example.invalid"].find(value => value !== origin)!;
const firstVisit = { routeTemplate: template, eventId: "e7a68b36-6729-4a63-8b11-0bfdc7892aa1" };
const nextEventId = "211f5fef-9468-4d82-90e0-b0afaf0b06e9";
const activeAt = new Date("2026-11-28T09:30:00Z");
const authorizedPolicy: ApprovedAdminBehavioralPolicy = {
  policyId: "synthetic-employee-policy-v1",
  environment: "staging",
  purpose: "admin_workspace_navigation",
  authorizationReference: "synthetic-approval",
  noticeReference: "synthetic-notice",
  viewerPermission: "synthetic-viewer-permission",
  retentionPolicyReference: "synthetic-retention",
  deletionPolicyReference: "synthetic-deletion",
  startsAt: new Date("2026-11-28T09:00:00Z"),
  expiresAt: new Date("2026-11-28T10:00:00Z"),
  retentionMilliseconds: 60_000,
  destinationKeys: new Set([template, `${template}#activity-details`]),
  actorUserIds: new Set(["synthetic-actor", "synthetic-other-actor"]),
  viewerUserIds: new Set(["synthetic-viewer"]),
};

function harness(policy: ApprovedAdminBehavioralPolicy | null = authorizedPolicy) {
  const events = new Map<string, AdminBehavioralNavigationRecord>();
  let currentPolicy = policy;
  let now = activeAt;
  let actor = { userId: "synthetic-actor", accountSessionId: "subject-independent-test-session" };
  const access = createAdminBehavioralPolicy({
    loadPolicy: async () => currentPolicy,
    authenticate: async () => actor,
    environment: () => "staging",
    secret: () => "isolated-synthetic-test-key",
    now: () => now,
  });
  const post = createAdminBehavioralNavigationHandler({
    collectionScope: access.collectionScope,
    appendOnce: async record => {
      const key = record.metadata.eventId;
      const existing = events.get(key);
      if (existing) {
        return existing.actorUserId === record.actorUserId && existing.metadata.destinationKey === record.metadata.destinationKey
          ? "duplicate" : "conflict";
      }
      events.set(key, record);
      return "recorded";
    },
  });
  return {
    access, events, post,
    setActor: (value: typeof actor) => { actor = value; },
    setPolicy: (value: typeof currentPolicy) => { currentPolicy = value; },
    setNow: (value: Date) => { now = value; },
  };
}

function request(context: string, event: object = firstVisit, site: string | null = origin) {
  return new Request(`${origin}/api/admin/behavioral-activity`, {
    method: "POST",
    headers: { ...(site === null ? {} : { origin: site }), [adminBehavioralContextHeader]: context, "Content-Type": "application/json", "Sec-CH-UA-Mobile": "?1" },
    body: JSON.stringify(event),
  });
}

test("all canonical Admin pages commit an allowlisted template while redirect aliases have no marker", () => {
  for (const source of definitions.routes.admin.deferred) {
    const template = sourceToTemplate(source);
    assert.equal(adminBehavioralDestinationKey(template), template);
    assert.ok(readFileSync(source, "utf8").includes(`export default withAdminBehavioralPage("${template}",`), source);
  }
  for (const source of definitions.routes.admin.excluded) {
    assert.equal(adminBehavioralDestinationKey(sourceToTemplate(source)), null);
    assert.doesNotMatch(readFileSync(source, "utf8"), /withAdminBehavioralPage/);
  }
  for (const [template, sections] of Object.entries(definitions.adminBehavioralSections.routes)) {
    assert.equal(new Set(sections).size, sections.length);
    for (const section of sections) {
      assert.equal(adminBehavioralDestinationKey(template, section), `${template}#${section}`);
    }
  }
  assert.equal(adminBehavioralDestinationKey("/admin/settings", "notifications"), "/admin/settings#notifications");
  for (const key of Object.keys(definitions.adminBehavioralSections.definitionOnly)) {
    const [template, section] = key.split("#");
    assert.equal(adminBehavioralDestinationKey(template, section), key);
    assert.equal(isAdminBehavioralRuntimeDestinationKey(key), false);
  }
});

test("the current Admin workspace links and Homepage CMS variants have destination definitions", () => {
  for (const { href } of getAdminNavForRole("ADMIN", true)) {
    if (href === "/admin/providers?view=attribution") {
      assert.equal(adminBehavioralDestinationKey("/admin/providers", "referral-attribution"), "/admin/providers#referral-attribution");
      continue;
    }
    if (href === "/admin/redirects?view=unlinked") {
      assert.equal(adminBehavioralDestinationKey("/admin/redirects", "unlinked-handoffs"), "/admin/redirects#unlinked-handoffs");
      assert.equal(isAdminBehavioralRuntimeDestinationKey("/admin/redirects#unlinked-handoffs"), true);
      assert.equal(adminBehavioralDestinationKey(href), null);
      continue;
    }
    const cmsSection = /^\/admin\/content\/homepage\/([^/]+)$/.exec(href)?.[1];
    if (cmsSection) assert.ok(adminBehavioralDestinationKey("/admin/content/homepage/[section]", cmsSection), href);
    else assert.ok(adminBehavioralDestinationKey(href), href);
  }
  for (const section of Object.keys(homepageCmsSections)) {
    assert.ok(adminBehavioralDestinationKey("/admin/content/homepage/[section]/new", section));
    assert.ok(adminBehavioralDestinationKey("/admin/content/homepage/[section]/[id]", section));
  }
});

test("Unlinked Handoffs uses a closed section key and requires independent employee authorization", async () => {
  const routeTemplate = "/admin/redirects";
  const section = "unlinked-handoffs";
  const destinationKey = routeTemplate + "#" + section;
  const wrapper = readFileSync("src/components/admin/withAdminBehavioralPage.tsx", "utf8");
  assert.match(wrapper, /template === "\/admin\/redirects"[\s\S]*?if \(query\.view === "unlinked"\) \{[\s\S]*?section = "unlinked-handoffs";[\s\S]*?explicitSection = true;/);

  const h = harness();
  const event = { ...firstVisit, routeTemplate, section };
  const proof = (await h.access.collectionScope())!.context;
  assert.equal((await h.post(request(proof, event))).status, 404);
  assert.equal(h.events.size, 0);

  h.setPolicy({ ...authorizedPolicy, destinationKeys: new Set([destinationKey]) });
  const approvedProof = (await h.access.collectionScope())!.context;
  assert.equal((await h.post(request(approvedProof, { ...event, routeTemplate: routeTemplate + "?view=unlinked" }))).status, 400);
  assert.equal((await h.post(request(approvedProof, { ...event, section: section + "&provider=example" }))).status, 400);
  assert.equal((await h.post(request(approvedProof, event))).status, 201);
  assert.equal(h.events.size, 1);
  assert.equal([...h.events.values()][0].metadata.destinationKey, destinationKey);
  assert.equal([...h.events.values()][0].metadata.category, "section_visit");
});

test("default and expired scopes reject without storing, even from a signed-in Admin", async () => {
  assert.equal(await readAdminBehavioralPolicy(), null);
  const h = harness();
  const proof = (await h.access.collectionScope())!.context;
  h.setPolicy(null);
  assert.equal((await h.post(request(proof))).status, 404);
  h.setPolicy({ ...authorizedPolicy, deletionPolicyReference: " " });
  assert.equal((await h.post(request(proof))).status, 404);
  h.setPolicy({ ...authorizedPolicy, environment: "production" });
  assert.equal((await h.post(request(proof))).status, 404);
  h.setPolicy(authorizedPolicy);
  h.setNow(authorizedPolicy.expiresAt);
  assert.equal((await h.post(request(proof))).status, 404);
  assert.equal(h.events.size, 0);
});

test("the viewer grant is independent of the collector and applies policy retention", async () => {
  const h = harness();
  assert.equal(await h.access.viewerScope("synthetic-actor"), null);
  h.setActor({ userId: "synthetic-viewer", accountSessionId: "viewer-session" });
  assert.equal(await h.access.collectionScope(), null);
  assert.equal(await h.access.viewerScope("customer-subject"), null);
  assert.deepEqual(await h.access.viewerScope("synthetic-actor"), {
    policyId: authorizedPolicy.policyId, from: new Date("2026-11-28T09:29:00Z"), until: activeAt,
    destinationKeys: [...authorizedPolicy.destinationKeys],
  });
});

test("unavailable employee policy or canonical authentication fails closed", async () => {
  const unavailable = async () => { throw new Error("synthetic authority unavailable"); };
  const dependencies = {
    loadPolicy: async () => authorizedPolicy,
    authenticate: async () => ({ userId: "synthetic-actor", accountSessionId: "synthetic-session" }),
    environment: () => "staging" as const,
    secret: () => "isolated-synthetic-test-key",
    now: () => activeAt,
  };
  for (const access of [
    createAdminBehavioralPolicy({ ...dependencies, loadPolicy: unavailable }),
    createAdminBehavioralPolicy({ ...dependencies, authenticate: unavailable }),
  ]) {
    assert.equal(await access.collectionScope(), null);
    assert.equal(await access.viewerScope("synthetic-actor"), null);
  }
});

test("requests reject missing or foreign origins, a subject and raw destination URLs", async () => {
  const h = harness();
  const proof = (await h.access.collectionScope())!.context;
  for (const payload of [
    { ...firstVisit, targetId: "other-customer" },
    { ...firstVisit, routeTemplate: "/admin/users/user/customer-123/activity" },
    { ...firstVisit, routeTemplate: "/admin/providers?view=attribution" },
    { ...firstVisit, section: "activity-details&q=someone@example.invalid" },
    { ...firstVisit, eventId: "not-an-occurrence-id" },
  ]) assert.equal((await h.post(request(proof, payload))).status, 400);
  assert.equal((await h.post(request(proof, firstVisit, foreignOrigin))).status, 403);
  assert.equal((await h.post(request(proof, firstVisit, null))).status, 403);
  assert.equal((await h.post(request(proof, { ...firstVisit, routeTemplate: "/admin/logs" }))).status, 404);
  h.setActor({ userId: "synthetic-other-actor", accountSessionId: "another-session" });
  assert.equal((await h.post(request(proof))).status, 404);
  h.setActor({ userId: "synthetic-actor", accountSessionId: "replacement-session" });
  assert.equal((await h.post(request(proof))).status, 404);
  assert.equal(h.events.size, 0);
});

test("records the verified actor and permits replay without accepting conflicting uses of an occurrence ID", async () => {
  const h = harness();
  const proof = (await h.access.collectionScope())!.context;
  assert.deepEqual((await Promise.all([h.post(request(proof)), h.post(request(proof, {
    ...firstVisit, eventId: firstVisit.eventId.toUpperCase(),
  }))])).map(result => result.status).sort(), [200, 201]);
  assert.deepEqual([...h.events.values()], [{
    actorUserId: "synthetic-actor",
    createdAt: activeAt,
    metadata: {
      recordPurpose: "admin_employee_behavior", interface: "admin", originalIdentity: "administrator", transport: "web",
      platform: "mobile_web", environment: "staging", policyId: authorizedPolicy.policyId, eventId: firstVisit.eventId,
      category: "page_visit", destinationKey: template,
    },
  }]);
  const nextVisit = { ...firstVisit, eventId: nextEventId };
  assert.equal((await h.post(request(proof, nextVisit))).status, 201);
  assert.equal((await h.post(request(proof, { ...nextVisit, section: "activity-details" }))).status, 409);
  assert.equal((await h.post(request(proof, {
    ...firstVisit, eventId: "b1dd7621-3fb5-4d7f-9e3c-df46eb519fe0", section: "activity-details",
  }))).status, 201);
  assert.equal([...h.events.values()].at(-1)?.metadata.category, "section_visit");
});
