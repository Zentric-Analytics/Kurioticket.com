import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parsePlatformAccessQuery, platformAccessHref, PLATFORM_ACCESS_PAGE_SIZE } from "@/lib/adminPlatformAccessQuery";

test("Platform access defaults to Today without a rolling 24-hour window", () => {
  assert.deepEqual(parsePlatformAccessQuery({}), { range: "today", platform: "all", page: 1 });
  assert.equal(PLATFORM_ACCESS_PAGE_SIZE, 20);
});

test("Platform filters reject malformed or repeated inputs", () => {
  for (const input of [
    { range: "24h" }, { platform: "guest" }, { page: "0" },
    { page: "1000000" }, { page: "NaN" }, { range: ["today", "all"] },
  ]) assert.equal(parsePlatformAccessQuery(input), null);
  assert.deepEqual(parsePlatformAccessQuery({ range: "30d", platform: "android", page: "3" }),
    { range: "30d", platform: "android", page: 3 });
});

test("Paging keeps selected platform and date filters", () => {
  assert.equal(platformAccessHref({range:"7d",platform:"ios",page:2}, 3),
    "/admin/platforms/devices?range=7d&platform=ios&page=3");
});

test("Platform Metrics contains only platform checks and app download reporting", () => {
  const page = readFileSync("src/app/admin/platforms/devices/page.tsx", "utf8");
  const checks = page.indexOf('aria-labelledby="platform-health-heading"');
  const downloads = page.indexOf('aria-label="Mobile app distribution"');
  assert.ok(checks > 0 && downloads > checks);
  assert.doesNotMatch(page, /AdminPlatformOnlinePresence|getOnlinePresenceSnapshot|loadPlatformAccess|parsePlatformAccessQuery|platformAccessHref/);
  assert.doesNotMatch(page, /platform-session-metrics?|Account Sessions|Session period|Apply filters|Platform Metrics filters|Account session metrics unavailable|<form\b|<select\b/);
  assert.doesNotMatch(page, /access-history-heading|Device &amp; Access History|Platform access pagination|result\.sessions|<table/);
});

test("Platform Metrics labels match current summary content without changing existing routes", () => {
  const page = readFileSync("src/app/admin/platforms/devices/page.tsx", "utf8");
  const nav = readFileSync("src/lib/adminNavigation.ts", "utf8");
  const presence = readFileSync("src/components/admin/AdminPlatformOnlinePresence.tsx", "utf8");
  const health = readFileSync("src/components/admin/PlatformHealthDashboard.tsx", "utf8");

  assert.match(page, /title: "Admin Platform Metrics"/);
  assert.match(page, /<h1[^>]*>Platform Metrics<\/h1>/);
  assert.match(page, /<h2[^>]*>Platform Checks<\/h2>/);
  assert.match(page, /<h2[^>]*>App Download Reporting<\/h2>/);
  for (const label of ["Web Search Activity", "iOS Search Activity", "Android Search Activity", "Database Status"]) assert.ok(page.includes(label));
  assert.match(page, /View platform activity and app download reporting\./);
  assert.match(page, /"MONITORING_UNAVAILABLE"/);
  assert.match(page, />Not connected<\/p>/);
  assert.match(page, /requireAdminSession\("\/admin\/platforms\/devices"\)/);
  assert.doesNotMatch(page, /Platforms &amp; Devices|Platforms & Devices|Device &amp; Access History/);

  assert.match(nav, /href: "\/admin\/platforms\/devices", parentHref: "\/admin\/platform-health", label: "Platform Metrics"/);
  assert.match(nav, /label: "Platform Metrics".*description: "Platform checks and app download reporting\."/);
  assert.match(presence, /"Online Users"/);
  assert.match(health, /href="\/admin\/platforms\/devices" linkLabel="View Platform Metrics"/);
  assert.doesNotMatch(nav, /Platforms & Devices/);
});

test("Retained platform session reader uses bounded aggregates, not account history rows or credentials", () => {
  const service = readFileSync("src/services/adminPlatformAccessService.ts", "utf8");
  const page = readFileSync("src/app/admin/platforms/devices/page.tsx", "utf8");
  assert.match(page, /requireAdminSession\("\/admin\/platforms\/devices"\)/);
  assert.match(service, /getOptionalPrisma/);
  assert.match(service, /db\.accountSession\.groupBy/);
  assert.match(service, /groupBy\(\{ by: \["client", "platform"\], where: \{ \.\.\.base, \.\.\.selection \}/);
  assert.match(service, /db\.accountSession\.count/);
  assert.match(service, /lastSeenAt: dateFilter/);
  assert.match(service, /const observedAt = new Date\(\)/);
  assert.match(service, /deviceHistoryWindow\(\{ range: query.range, page: 1 \}, observedAt, timeZone\)/);
  assert.match(service, /total !== breakdownTotal/);
  assert.match(service, /Number\.isSafeInteger\(total\)/);
  assert.doesNotMatch(service, /db\.accountSession\.findMany|tokenHash|maskedIp|userAgent/);
  assert.doesNotMatch(page, /platformLabel|deviceValue|userId|AccountSession records|loadPlatformAccess/);
});
