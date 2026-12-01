import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";

import { adminNavigation, getActiveAdminHeaderEntry, getAdminNavForRole, getAdminHeaderGroups, getAdminWorkspaceSections, isAdminWorkspaceSectionActive, isAdminNavItemActive } from "@/lib/adminNavigation";

const globalLabels = [
  "Overview", "Users", "Search Activity", "Trips", "Support",
  "Provider Management", "Content", "System", "Platforms", "Settings",
];

test("the Admin registry has a single entry per destination and every link has a route", () => {
  const destinations = adminNavigation.map((item) => item.href);
  assert.equal(new Set(destinations).size, destinations.length);
  for (const href of destinations) {
    assert.ok(existsSync("src/app" + href.split("?")[0] + "/page.tsx") ||
      ["/admin/content/homepage/destinations", "/admin/content/homepage/flight-routes",
        "/admin/content/homepage/hotel-destinations"].includes(href)
      && existsSync("src/app/admin/content/homepage/[section]/page.tsx"), href);
  }
  assert.equal(adminNavigation.some((item) => item.href === "/admin/flights"), false);
});

test("admin navigation exposes the ten parent workspaces in the requested order", () => {
  const entries = getAdminHeaderGroups("ADMIN").flatMap((group) => group.links);
  assert.deepEqual(entries.map(({ item }) => item.label), globalLabels);
  assert.deepEqual(entries.map(({ item }) => item.href), [
    "/admin", "/admin/users", "/admin/searches/activity", "/admin/confirmed-trips", "/admin/support",
    "/admin/provider-management", "/admin/content", "/admin/system", "/admin/platform-health", "/admin/settings",
  ]);
  assert.deepEqual(entries.map(({ item }) => item).filter((item) => item.parentHref), []);
  assert.equal(entries.length, adminNavigation.filter((item) => !item.parentHref).length);
});

test("admin navigation preserves role restrictions for header and search destinations", () => {
  for (const role of ["SUPPORT", "USER"] as const) {
    assert.deepEqual(getAdminNavForRole(role, true), []);
    assert.deepEqual(getAdminHeaderGroups(role, true), []);
  }
});

test("admin navigation activates exact routes and their detail pages", () => {
  assert.equal(isAdminNavItemActive("/admin", "/admin"), true);
  assert.equal(isAdminNavItemActive("/admin", "/admin/users"), false);
  assert.equal(isAdminNavItemActive("/admin/support", "/admin/support/123"), true);
  assert.equal(isAdminNavItemActive("/admin/support", "/admin/supportive"), false);
  assert.equal(isAdminNavItemActive("/admin/confirmed-trips", "/admin/confirmed-trips/alerts"), true);
  assert.equal(isAdminNavItemActive("/admin/system", "/admin/confirmed-trips/alerts"), false);
  assert.equal(isAdminNavItemActive("/admin/system", "/admin/system/cms-health"), true);
  assert.equal(isAdminNavItemActive("/admin/notifications", "/admin/confirmed-trips/alerts"), false);
});

test("horizontal admin navigation keeps child routes under parent workspaces", () => {
  const adminGroups = getAdminHeaderGroups("ADMIN", true);
  const entries = adminGroups.flatMap((group) => group.links);
  const searches = entries.find(({ item }) => item.href === "/admin/searches/activity");
  const providers = entries.find(({ item }) => item.href === "/admin/provider-management");
  const trips = entries.find(({ item }) => item.href === "/admin/confirmed-trips");
  const support = entries.find(({ item }) => item.href === "/admin/support");
  const system = entries.find(({ item }) => item.href === "/admin/system");
  const homepageFares = entries.find(({ item }) => item.href === "/admin/homepage-fares");
  const settings = entries.find(({ item }) => item.href === "/admin/settings");
  assert.deepEqual(searches?.children.map((item) => item.href), ["/admin/redirects", "/admin/providers?view=attribution"]);
  assert.deepEqual(entries.find(({ item }) => item.href === "/admin/users")?.children.map(item => item.href), ["/admin/users/online", "/admin/users/devices", "/admin/users/pages", "/admin/users/bots"]);
  assert.deepEqual(entries.find(({ item }) => item.href === "/admin/platform-health")?.children.map(item => item.href), ["/admin/platforms/devices"]);
  assert.deepEqual(providers?.children.map((item) => item.href), [
    "/admin/providers", "/admin/hotels", "/admin/cars",
  ]);
  assert.deepEqual(trips?.children.map((item) => item.href), ["/admin/confirmed-trips/monitoring"]);
  assert.deepEqual(entries.find(({ item }) => item.href === "/admin/content")?.children.map(item => item.href), [
    "/admin/content/homepage/destinations", "/admin/homepage-fares", "/admin/content/homepage/flight-routes",
    "/admin/content/homepage/hotel-destinations", "/admin/content/faqs",
  ]);
  assert.deepEqual(support?.children.map((item) => item.href), ["/admin/account-deletions"]);
  assert.deepEqual(system?.children.map((item) => item.href), ["/admin/logs", "/admin/system/cms-health", "/admin/email-delivery"]);
  assert.equal(entries.filter(({ item }) => item.href === "/admin/platform-health" && item.label === "Platforms").length, 1, "One Platforms entry replaces standalone Platform Health in the navbar");
  assert.equal(homepageFares, undefined, "Homepage Fares must not appear in the admin header");
  assert.deepEqual(settings?.children.map((item) => item.href), ["/admin/preview-testers"], "staging-only Team Access is owned by Settings");
  assert.equal(entries.some(({ item }) => item.href === "/admin/flights"), false);
  assert.equal(entries.some(({ item }) => item.href === "/admin/redirects"), false);
  const supportEntries = getAdminHeaderGroups("SUPPORT").flatMap((group) => group.links);
  assert.deepEqual(supportEntries.map(({ item }) => item.label), []);
  assert.deepEqual(getAdminHeaderGroups("USER"), []);
});

test("System diagnostics stay under System while Platforms is a distinct workspace", () => {
  for (const href of ["/admin/logs", "/admin/system/cms-health", "/admin/email-delivery"]) {
    const item = getAdminNavForRole("ADMIN").find(entry => entry.href === href);
    assert.ok(item);
    assert.equal(item.parentHref, "/admin/system");
  }
  assert.equal(getAdminNavForRole("ADMIN").find(entry => entry.href === "/admin/platform-health")?.parentHref, undefined);
  assert.ok(getAdminHeaderGroups("ADMIN").flatMap(group => group.links).some(entry => entry.item.href === "/admin/platform-health"));
  assert.ok(!getAdminWorkspaceSections("/admin/system", "ADMIN")?.links.some(link => link.href === "/admin/platform-health"));
  assert.deepEqual(getAdminWorkspaceSections("/admin/platform-health", "ADMIN")?.links.map(link => link.label), ["Platform Health", "Platform Metrics"]);
  assert.deepEqual(getAdminWorkspaceSections("/admin/platforms/devices", "ADMIN")?.links.map(link => link.label), ["Platform Health", "Platform Metrics"]);
  assert.equal(getAdminWorkspaceSections("/admin/platform-health", "ADMIN")?.label, "Platforms");
  assert.equal(getAdminWorkspaceSections("/admin/users/user/example123/devices", "ADMIN")?.label, "Users & Bots");
});

test("Notifications has one Settings sidebar owner rather than a duplicate global nav destination", () => {
  assert.equal(getAdminNavForRole("ADMIN").some(item => item.href === "/admin/notifications"), false);
  assert.equal(getAdminNavForRole("ADMIN").some(item => item.href === "/admin/settings/notifications"), false);
  const system = getAdminHeaderGroups("ADMIN").flatMap(group => group.links).find(entry => entry.item.href === "/admin/system")!;
  assert.equal(isAdminNavItemActive(system.item.href, "/admin/settings/notifications"), false);
  assert.equal(system.children.some(child => isAdminNavItemActive(child.href, "/admin/settings/notifications")), false);
  assert.equal(isAdminNavItemActive("/admin/settings", "/admin/settings/notifications"), true);
});

test("secondary routes are owned by a single parent workspace", () => {
  const providerLinks = ["Provider Management", "Provider Health", "Hotels", "Cars"];
  const searchLinks = ["Search Records", "Provider Handoffs", "Referral Attribution"];
  const contentLinks = ["Content Overview", "Homepage Destinations", "Homepage Fares", "Flight Routes", "Hotel Destinations", "FAQs"];
  const expectations = [
    ["/admin/users", ["Users Directory", "Online Users", "Device & Access", "Pages Visited", "Bot Management"]],
    ["/admin/users/online", ["Users Directory", "Online Users", "Device & Access", "Pages Visited", "Bot Management"]],
    ["/admin/journeys/fixture", ["Users Directory", "Online Users", "Device & Access", "Pages Visited", "Bot Management"]],
    ["/admin/platform-health", ["Platform Health", "Platform Metrics"]],
    ["/admin/platforms/devices", ["Platform Health", "Platform Metrics"]],
    ["/admin/users/user/example123/devices", ["Users Directory", "Online Users", "Device & Access", "Pages Visited", "Bot Management"]],
    ["/admin/searches/activity", searchLinks],
    ["/admin/redirects", searchLinks],
    ["/admin/support", ["Support Tickets", "Deletion Requests"]],
    ["/admin/account-deletions/fixture", ["Support Tickets", "Deletion Requests"]],
    ["/admin/confirmed-trips", ["Trips Directory", "Trip Monitoring"]],
    ["/admin/confirmed-trips/monitoring", ["Trips Directory", "Trip Monitoring"]],
    ["/admin/confirmed-trips/records", ["Trips Directory", "Trip Monitoring"]],
    ["/admin/content", contentLinks],
    ["/admin/content/faqs", contentLinks],
    ["/admin/content/homepage/destinations", contentLinks],
    ["/admin/providers", providerLinks],
    ["/admin/providers?view=attribution", searchLinks],
    ["/admin/hotels", providerLinks],
    ["/admin/homepage-fares", contentLinks],
    ["/admin/homepage-fares/routes", contentLinks],
    ["/admin/homepage-fares/diagnostics", contentLinks],
    ["/admin/provider-management", providerLinks],
    ["/admin/cars", providerLinks],
    ["/admin/redirects/fixture", searchLinks],
    ["/admin/referral-attribution", searchLinks],
    ["/admin/system", ["System Overview", "Audit Logs", "CMS Health", "Email Delivery"]],
    ["/admin/email-delivery", ["System Overview", "Audit Logs", "CMS Health", "Email Delivery"]],
  ] as const;
  for (const [url, labels] of expectations) {
    const { pathname, searchParams } = new URL(url, "https://admin.example.invalid");
    assert.deepEqual(getAdminWorkspaceSections(pathname, "ADMIN", searchParams)?.links.map((link) => link.label), [...labels], url);
  }
  assert.ok(!getAdminWorkspaceSections("/admin/system", "ADMIN")?.links.some(link => link.href === "/admin/platform-health"),
    "Platforms remains separate from System");
  assert.equal(getAdminWorkspaceSections("/admin/settings", "ADMIN"), null);
  assert.equal(getAdminWorkspaceSections("/admin/confirmed-trips/monitoring", "ADMIN")?.label, "Trips");
  assert.equal(getAdminWorkspaceSections("/admin/content", "ADMIN")?.label, "Content");
  assert.equal(getAdminWorkspaceSections("/admin/users", "SUPPORT"), null);
  assert.equal(getAdminWorkspaceSections("/admin/system", "USER"), null);
});
test("Platform Metrics keeps its canonical route and guarded legacy redirect without session filters", () => {
  const canonical = readFileSync("src/app/admin/platforms/devices/page.tsx", "utf8");
  const legacy = readFileSync("src/app/admin/users/platforms-devices/page.tsx", "utf8");
  const links = readFileSync("src/lib/adminPlatformAccessQuery.ts", "utf8");
  const health = readFileSync("src/components/admin/PlatformHealthDashboard.tsx", "utf8");
  assert.match(canonical, /requireAdminSession\("\/admin\/platforms\/devices"\)/);
  assert.doesNotMatch(canonical, /<form\b|loadPlatformAccess|parsePlatformAccessQuery|getOnlinePresenceSnapshot/);
  assert.match(canonical, /readPlatformOperations\(24, "today", timeZone\)/);
  assert.match(links, /"\/admin\/platforms\/devices\?"/);
  assert.match(health, /href="\/admin\/platforms\/devices"/);
  assert.match(legacy, /requireAdminSession\("\/admin\/users\/platforms-devices"\)/);
  assert.match(legacy, /for \(const key of \["range", "platform", "page"\] as const\)/);
  assert.match(legacy, /redirect\("\/admin\/platforms\/devices"/);
  assert.doesNotMatch(legacy, /loadPlatformAccess|readPlatformOperations|getOnlinePresenceSnapshot/);
  assert.equal(getAdminWorkspaceSections("/admin/platforms/devices", "ADMIN")?.label, "Platforms");
  assert.equal(getAdminWorkspaceSections("/admin/users/user/example123/devices", "ADMIN")?.label, "Users & Bots");
});

test("Platforms reuses the former Platform Health header destination without duplicating the navbar", () => {
  const entries = getAdminHeaderGroups("ADMIN").flatMap(group => group.links);
  assert.equal(entries.filter(entry => entry.item.label === "Platforms").length, 1);
  assert.equal(entries.filter(entry => entry.item.label === "Platform Health").length, 0);
  assert.deepEqual(entries.find(entry => entry.item.label === "Platforms")?.children.map(item => item.label),
    ["Platform Metrics"]);
  assert.equal(getAdminWorkspaceSections("/admin/platforms/devices", "ADMIN")?.label, "Platforms");
  assert.equal(getAdminWorkspaceSections("/admin/users/user/known-account/devices", "ADMIN")?.label, "Users & Bots");
  assert.equal(isAdminWorkspaceSectionActive("/admin/users/user/known-account/devices", "/admin/users/devices"), true);
  assert.equal(isAdminWorkspaceSectionActive("/admin/users/user/known-account/devices", "/admin/users"), false);
  assert.equal(isAdminWorkspaceSectionActive("/admin/platforms/devices", "/admin/platform-health"), false);
});

test("staging-only Team Access remains separate from permanently available routes", () => {
  assert.equal(getAdminNavForRole("ADMIN", false).some(item => item.href === "/admin/preview-testers"), false);
  assert.equal(getAdminNavForRole("ADMIN", true).find(item => item.href === "/admin/preview-testers")?.parentHref, "/admin/settings");
  assert.equal(getAdminHeaderGroups("ADMIN", true).some(group => group.links.some(entry => entry.item.href === "/admin/preview-testers")), false);
});

test("Visitor Journeys sidebar destination is absent but historic journeys and identity history routes remain", () => {
  const visible = getAdminNavForRole("ADMIN");
  assert.equal(visible.some(item => item.href === "/admin/journeys"), false);
  const users = getAdminWorkspaceSections("/admin/journeys/old-journey-id", "ADMIN");
  assert.deepEqual(users?.links.map(item => item.label), ["Users Directory", "Online Users", "Device & Access", "Pages Visited", "Bot Management"]);
  assert.equal(isAdminWorkspaceSectionActive("/admin/journeys/old-journey-id", "/admin/users"), true);
  const activity = readFileSync("src/components/admin/AdminActivityOverview.tsx", "utf8");
  const details = readFileSync("src/app/admin/journeys/[id]/page.tsx", "utf8");
  const scoped = readFileSync("src/app/admin/users/[kind]/[id]/journeys/page.tsx", "utf8");
  assert.match(activity, /View Journey History/);
  assert.match(scoped, /adminJourneys\.listSearchJourneys/);
  assert.match(details, /adminJourneys\.detail/);
});

test("Online Users remains a Users subsection, not a global header duplicate", () => {
  const users = getAdminWorkspaceSections("/admin/users/online", "ADMIN");
  assert.equal(users?.label, "Users & Bots");
  assert.deepEqual(users?.links.map(item => item.label), ["Users Directory", "Online Users", "Device & Access", "Pages Visited", "Bot Management"]);
  assert.equal(getAdminWorkspaceSections("/admin/users/online", "SUPPORT"), null);
  assert.equal(isAdminWorkspaceSectionActive("/admin/users/online", "/admin/users"), false);
  assert.equal(isAdminWorkspaceSectionActive("/admin/users/online", "/admin/users/online"), true);
  assert.equal(getAdminHeaderGroups("ADMIN").flatMap(group => group.links)
    .filter(group => group.item.href === "/admin/users/online").length, 0);
  const directory = readFileSync("src/app/admin/users/page.tsx", "utf8");
  assert.doesNotMatch(directory, /<AdminPlatformOnlinePresence/);
  assert.match(directory, /<AdminUserPopulationCards/);
});

test("contextual tabs highlight the actual current subsection, including nested detail routes", () => {
  const examples: Array<[string, string, boolean]> = [
    ["/admin/users", "/admin/users", true],
    ["/admin/users/online", "/admin/users", false],
    ["/admin/users/online", "/admin/users/online", true],
    ["/admin/journeys/abc", "/admin/users", true],
    ["/admin/journeys", "/admin/users", true],
    ["/admin/platforms/devices", "/admin/platform-health", false],
    ["/admin/platforms/devices", "/admin/platforms/devices", true],
    ["/admin/platform-health", "/admin/platform-health", true],
    ["/admin/platform-health", "/admin/platforms/devices", false],
    ["/admin/users/user/example123/devices", "/admin/users", false],
    ["/admin/users/user/example123/devices", "/admin/users/devices", true],
    ["/admin/users/guest/example123/pages", "/admin/users/pages", true],
    ["/admin/users/guest/example123/pages", "/admin/users", false],
    ["/admin/users/user/example123/devices", "/admin/platforms/devices", false],
    ["/admin/users/user/example123/activity", "/admin/users", true],
    ["/admin/searches/activity", "/admin/searches/activity", true],
    ["/admin/searches/a1b2c3", "/admin/searches/activity", true],
    ["/admin/redirects/a1b2c3", "/admin/redirects", true],
    ["/admin/redirects", "/admin/searches/activity", false],
    ["/admin/confirmed-trips", "/admin/confirmed-trips", true],
    ["/admin/confirmed-trips/records", "/admin/confirmed-trips", true],
    ["/admin/confirmed-trips/monitoring", "/admin/confirmed-trips/monitoring", true],
    ["/admin/confirmed-trips/monitoring", "/admin/confirmed-trips", false],
    ["/admin/content", "/admin/content", true],
    ["/admin/content/faqs/specific", "/admin/content/faqs", true],
    ["/admin/content/faqs/specific", "/admin/content", false],
    ["/admin/providers", "/admin/providers", true],
    ["/admin/hotels", "/admin/providers", false],
    ["/admin/homepage-fares/routes", "/admin/homepage-fares", true],
    ["/admin/referral-attribution", "/admin/providers?view=attribution", true],
    ["/admin/system", "/admin/system", true],
    ["/admin/platform-health", "/admin/platform-health", true],
    ["/admin/platform-health", "/admin/system", false],
    ["/admin/system/cms-health", "/admin/system", false],
    ["/admin/system/cms-health", "/admin/system/cms-health", true],
    ["/admin/email-delivery", "/admin/logs", false],
  ];
  for (const [path, target, selected] of examples) {
    assert.equal(isAdminWorkspaceSectionActive(path, target), selected, path + " -> " + target);
  }
});

test("header and sidebar resolve the same workspace on direct and nested routes", () => {
  const links = getAdminHeaderGroups("ADMIN", true);
  const examples = [
    ["/admin/", "/admin", null],
    ["/admin/journeys/fixture", "/admin/users", "/admin/users"],
    ["/admin/searches/fixture", "/admin/searches/activity", "/admin/searches/activity"],
    ["/admin/confirmed-trips/records/fixture", "/admin/confirmed-trips", "/admin/confirmed-trips"],
    ["/admin/account-deletions/fixture", "/admin/support", "/admin/account-deletions"],
    ["/admin/provider-management", "/admin/provider-management", "/admin/provider-management"],
    ["/admin/providers/", "/admin/provider-management", "/admin/providers"],
    ["/admin/providers?view=health", "/admin/provider-management", "/admin/providers"],
    ["/admin/providers?product=hotels", "/admin/provider-management", "/admin/providers"],
    ["/admin/providers?view=attribution&days=30", "/admin/searches/activity", "/admin/providers?view=attribution"],
    ["/admin/providers/?view=attribution", "/admin/searches/activity", "/admin/providers?view=attribution"],
    ["/admin/providers?view=attribution&view=attribution", "/admin/provider-management", "/admin/providers"],
    ["/admin/referral-attribution?days=30", "/admin/searches/activity", "/admin/providers?view=attribution"],
    ["/admin/hotels?range=7d", "/admin/provider-management", "/admin/hotels"],
    ["/admin/cars?range=7d", "/admin/provider-management", "/admin/cars"],
    ["/admin/redirects?range=7d", "/admin/searches/activity", "/admin/redirects"],
    ["/admin/redirects/handoff?environment=staging", "/admin/searches/activity", "/admin/redirects"],
    ["/admin/content/homepage", "/admin/content", "/admin/content"],
    ["/admin/content/homepage/destinations/item", "/admin/content", "/admin/content/homepage/destinations"],
    ["/admin/homepage-fares", "/admin/content", "/admin/homepage-fares"],
    ["/admin/homepage-fares/routes?market=US", "/admin/content", "/admin/homepage-fares"],
    ["/admin/homepage-fares/diagnostics", "/admin/content", "/admin/homepage-fares"],
    ["/admin/email-delivery", "/admin/system", "/admin/email-delivery"],
    ["/admin/platforms/devices", "/admin/platform-health", "/admin/platforms/devices"],
    ["/admin/settings/notifications", "/admin/settings", null],
    ["/admin/preview-testers", "/admin/settings", null],
  ] as const;

  for (const [url, parent, subsection] of examples) {
    const { pathname, searchParams } = new URL(url, "https://admin.example.invalid");
    assert.equal(getActiveAdminHeaderEntry(links, pathname, searchParams)?.item.href, parent, url);
    const sidebar = getAdminWorkspaceSections(pathname, "ADMIN", searchParams);
    if (subsection) {
      assert.deepEqual(sidebar?.links.filter(({ href }) => isAdminWorkspaceSectionActive(pathname, href, searchParams))
        .map(({ href }) => href), [subsection], url);
    } else {
      assert.equal(sidebar, null, url);
    }
    assert.equal(getAdminWorkspaceSections(pathname, "SUPPORT", searchParams), null, url);
  }
});

test("Hotel and Car search records remain available from Provider Management", () => {
  for (const [product, path] of [
    ["HOTEL", "src/app/admin/hotels/page.tsx"],
    ["CAR", "src/app/admin/cars/page.tsx"],
  ] as const) {
    const source = readFileSync(path, "utf8");
    assert.equal(source.includes("ProductSearchJumpLink"), false);
    assert.ok(source.includes(`<ProductSearchRecordsPanel product="${product}"`));
    assert.equal(source.includes("/admin/searches/"), false);
    assert.equal(source.includes("/admin/journeys"), false);
  }
});

test("both history directories belong to Users and highlight exactly one subsection", () => {
  for (const [path, active] of [
    ["/admin/users/devices", "/admin/users/devices"],
    ["/admin/users/pages", "/admin/users/pages"],
    ["/admin/users/user/example123/devices", "/admin/users/devices"],
    ["/admin/users/user/example123/pages", "/admin/users/pages"],
    ["/admin/users/guest/example123/pages", "/admin/users/pages"],
    ["/admin/users/user/example123/activity", "/admin/users"],
    ["/admin/users/user/example123/activity/all", "/admin/users"],
    ["/admin/users/guest/example123/activity/all", "/admin/users"],
    ["/admin/users/online/guest/" + "A".repeat(43), "/admin/users/online"],
    ["/admin/users/live-guest/" + "A".repeat(43) + "/activity", "/admin/users"],
    ["/admin/users/live-guest/" + "A".repeat(43) + "/activity/all", "/admin/users"],
  ]) {
    const sections = getAdminWorkspaceSections(path, "ADMIN");
    assert.deepEqual(sections?.links.map(link => link.label), ["Users Directory", "Online Users", "Device & Access", "Pages Visited", "Bot Management"]);
    assert.deepEqual(sections?.links.filter(link => isAdminWorkspaceSectionActive(path, link.href)).map(link => link.href), [active]);
    assert.equal(getAdminWorkspaceSections(path, "SUPPORT"), null);
  }
});


test("individual histories retain the originating Users workspace section", () => {
  for (const kind of ["user", "guest"]) {
    for (const section of ["pages", "devices"]) {
      const activity = "/admin/users/" + kind + "/example123/activity";
      const history = "/admin/users/" + kind + "/example123/" + section;
      const links = getAdminWorkspaceSections(history, "ADMIN")!.links;
      const active = (context: string) => links.filter(link => isAdminWorkspaceSectionActive(history, link.href, new URLSearchParams({ activityReturn: context }))).map(link => link.href);
      assert.deepEqual(active(activity + "?range=today&directory=role%3DALL"), ["/admin/users"]);
      assert.deepEqual(active(activity + "/all?range=all&tab=searches&cursor=fixture-cursor"), ["/admin/users"]);
      assert.deepEqual(active("/admin/users/" + kind + "/other123/activity/all"), ["/admin/users/" + section]);
      assert.deepEqual(active("/admin/users/" + (kind === "user" ? "guest" : "user") + "/example123/activity/all"), ["/admin/users/" + section]);
      assert.deepEqual(active(activity + "/all/unrelated"), ["/admin/users/" + section]);
      assert.deepEqual(active("https://example.invalid" + activity + "/all"), ["/admin/users/" + section]);
      assert.deepEqual(active("/admin/users/" + section + "?range=all"), ["/admin/users/" + section]);
      assert.deepEqual(active("/admin/users/" + kind + "/other123/activity"), ["/admin/users/" + section]);
      assert.deepEqual(active("https://example.invalid" + activity), ["/admin/users/" + section]);
    }
  }
});


test("Unlinked Handoffs is a nested ADMIN-only destination within Search Activity", () => {
  const target = "/admin/redirects?view=unlinked";
  const sections = getAdminWorkspaceSections("/admin/redirects", "ADMIN", new URLSearchParams("view=unlinked"))!;
  assert.deepEqual(sections.links.map(link => link.label), ["Search Records", "Provider Handoffs", "Referral Attribution"]);
  assert.deepEqual(sections.links.find(link => link.href === "/admin/redirects")?.children?.map(child => child.href), [target]);
  assert.equal(getAdminNavForRole("ADMIN").find(link => link.href === target)?.parentHref, "/admin/redirects");
  assert.equal(getAdminWorkspaceSections("/admin/redirects", "SUPPORT", new URLSearchParams("view=unlinked")), null);
  for (const [path, query] of [["/admin/redirects", "view=unlinked"], ["/admin/redirects/example123", "origin=unlinked-handoffs"], ["/admin/redirects/example123", "origin=providers-attribution"]]) {
    const params = new URLSearchParams(query);
    assert.equal(isAdminWorkspaceSectionActive(path, target, params), true);
    assert.equal(isAdminWorkspaceSectionActive(path, "/admin/redirects", params), false);
    assert.equal(getActiveAdminHeaderEntry(getAdminHeaderGroups("ADMIN"), path, params)?.item.href, "/admin/searches/activity");
  }
  assert.equal(isAdminWorkspaceSectionActive("/admin/redirects", target, new URLSearchParams("view=unlinked&view=other")), false);
  assert.equal(isAdminWorkspaceSectionActive("/admin/redirects", "/admin/redirects", new URLSearchParams("correlation=unavailable")), true);
});
