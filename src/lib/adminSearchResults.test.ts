import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { getAdminSearchPagesForRole } from "./adminNavigation";
import { adminSearchHistoryWhere, matchesAdminProvider } from "./adminSearch";
import type { getProviderStatuses } from "./admin-data";
import type { getAdminSearchResults } from "./adminSearchResults";

function searchFixture(providers: Awaited<ReturnType<typeof getProviderStatuses>> = []) {
  const modules: Record<string, unknown> = {
    "@/lib/adminNavigation": { getAdminSearchPagesForRole },
    "@/lib/admin-data": { getProviderStatuses: async () => providers, formatDateTime: () => "" },
    "@/lib/prisma": { withOptionalDb: async () => null },
    "@/lib/adminSearch": { adminSearchHistoryWhere, matchesAdminProvider },
  };
  const exports: { getAdminSearchResults?: typeof getAdminSearchResults } = {};
  const compiled = ts.transpileModule(readFileSync("src/lib/adminSearchResults.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(compiled, {
    exports,
    require: (id: string) => {
      assert.ok(id in modules, id);
      return modules[id];
    },
  });
  assert.ok(exports.getAdminSearchResults);
  return exports.getAdminSearchResults;
}

test("global admin search discovers Platform Health even when record storage is unavailable", async () => {
  const search = searchFixture();
  const result = await search("platform health");
  assert.ok(result.pages?.some(page => page.title === "Platforms" && page.href === "/admin/platform-health"));
  assert.equal(result.databaseUnavailable, true);
  assert.deepEqual(Array.from(result.users), []);
  assert.deepEqual(Array.from((await search("")).pages ?? []), []);
});

test("page searches return exactly one link per consolidated admin destination", async () => {
  const search = searchFixture();
  const destinations = [
    ["Provider Management", "/admin/provider-management"],
    ["Provider Health", "/admin/providers"],
    ["Hotels", "/admin/hotels"],
    ["Cars", "/admin/cars"],
    ["Provider Handoffs", "/admin/redirects"],
    ["Unlinked Handoffs", "/admin/redirects?correlation=unavailable"],
    ["Referral Attribution", "/admin/providers?view=attribution"],
    ["Homepage Fares", "/admin/homepage-fares"],
  ];
  for (const [title, href] of destinations) {
    const { pages } = await search(title.toUpperCase());
    assert.deepEqual(Array.from(pages ?? []).filter(page => page.title === title).map(page => page.href), [href]);
  }
  const { pages } = await search("provider");
  assert.ok(pages?.length);
  assert.equal(new Set(pages.map(page => page.href)).size, pages.length);
  assert.ok(!pages.some(page => page.title === "Providers" || page.href === "/admin/referral-attribution"));
  const legacyLabel = await search("Providers");
  assert.deepEqual(Array.from(legacyLabel.pages ?? [], (page) => page.href), ["/admin/providers"]);
});

test("provider search records still link to filtered Provider Health separately from workspace results", async () => {
  const search = searchFixture([{
    product: "Hotels",
    providerName: "Fixture catalogue",
    environment: "Fixture environment",
    credentialsPresent: false,
    searchEnabled: true,
    bookingEnabled: false,
    notes: "Test provider status",
  }]);
  const { pages, providers } = await search("Hotels");
  assert.ok(pages?.some(page => page.title === "Hotels" && page.href === "/admin/hotels"));
  assert.deepEqual(Array.from(providers, provider => provider.href), ["/admin/providers?product=Hotels"]);
});
