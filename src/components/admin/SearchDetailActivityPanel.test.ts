import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, fsCache: false });
const { SearchDetailActivityPanel } = jiti("./SearchDetailActivityPanel") as typeof import("./SearchDetailActivityPanel");

const detailPage = readFileSync("src/app/admin/searches/[id]/page.tsx", "utf8");
const reader = readFileSync("src/services/adminSearchScopedActivityCore.ts", "utf8");
const protectedService = readFileSync("src/services/adminSearchScopedActivityService.ts", "utf8");
const endpoint = readFileSync("src/app/api/admin/searches/[id]/activity/route.ts", "utf8");

test("Search Detail renders an inline interaction section without a View activity disclosure", () => {
  const html = renderToStaticMarkup(createElement(SearchDetailActivityPanel, {
    searchId: "search_123456",
    environment: "staging", timeZone: "UTC",
  }));
  assert.match(html, /User interactions/);
  assert.doesNotMatch(html, /Search recorded/);
  assert.match(html, /Loading verified user interactions/);
  assert.doesNotMatch(html, /View activity|aria-expanded|href="\/admin\/users\//);
});

test("Search Detail shows scoped activity separately from verified account navigation", () => {
  assert.match(detailPage, /<SearchDetailActivityPanel/);
  assert.match(detailPage, /searchId=\{search\.id\}/);
  assert.match(detailPage, /<AdminRecordedIdentity identity=\{search\.identity\}/);
  assert.match(detailPage, /label="Country"[\s\S]*?observation=\{search\.network\?\.observation\}[\s\S]*?countryCode=\{search\.network\?\.countryCode\}/);
  assert.match(detailPage, /ipReference=\{search\.network\?\.ipReference\}/);
  assert.match(detailPage, /ipReference=\{search\.packageStageLocations\?\.\[part\.product\]\?\.ipReference\}/);
  assert.doesNotMatch(detailPage, /search\.network\?*\.ipAddress/);
});

test("Search Activity endpoint independently requires admin authorization and never reads Users activity", () => {
  assert.match(protectedService, /requireAdminApiSession\(\)/);
  assert.match(protectedService, /getOptionalPrisma/);
  assert.match(protectedService, /environment: getPublicEnvironment/);
  assert.match(endpoint, /readAdminSearchScopedActivity\(id, new URL\(request\.url\)\.searchParams\)/);
  assert.match(endpoint, /adminOperationalReadResponse/);
  assert.match(reader, /if \(!\(await deps\.authorize\(\)\)\)/);
  assert.match(reader, /searchHistoryId: search\.id/);
  assert.match(reader, /eligibleGuestVisitorWhere/);
  assert.match(reader, /eligibleJourneyLinkedVisitorWhere/);
  assert.match(reader, /environment !== deps\.environment\(\)/);
  assert.match(reader, /handoffEvidenceForSearchSql/);
  assert.doesNotMatch(reader, /loadAdminIdentityActivity|\/admin\/users|db\.user\.findMany/);
});
