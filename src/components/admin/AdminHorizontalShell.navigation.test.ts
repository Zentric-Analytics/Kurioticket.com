import { jsxOpening } from "../../test-support/sourceStructure";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as jsxRuntime from "react/jsx-runtime";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { getActiveAdminHeaderEntry, getAdminHeaderGroups } from "@/lib/adminNavigation";

const shell = readFileSync("src/components/admin/AdminHorizontalShell.tsx", "utf8");

test("official logo stays beside Admin title at every width, never in the navigation row", () => {
  assert.match(shell, /import \{ KurioticketLogo \} from/);
  assert.match(shell, /Official Kurioticket mark stays in the top-left header beside the title at every width/);
  assert.match(shell, /<Link href="\/admin" aria-label="Kurioticket Admin overview"/);
  assert.match(shell, /<KurioticketLogo variant="mark" className="h-11 w-11"/);
  assert.match(shell, /pl-2 pr-4 sm:pr-6 lg:pr-10/);
  const navigation = shell.slice(shell.indexOf("function Navigation("), shell.indexOf("export function AdminHorizontalShell("));
  assert.doesNotMatch(navigation, /KurioticketLogo/);
  assert.equal((shell.match(/<KurioticketLogo\b/g) || []).length, 1);
});

test("selected workspaces use the dark admin navbar palette and underline", () => {
  assert.match(shell, /text-white/);
  assert.match(shell, /hover:bg-\[#243447\]/);
  assert.match(shell, /const underline = selected/);
  assert.match(shell, /after:h-0\.5 after:rounded-full after:bg-\[#60A5FA\]/);
  assert.match(shell, /text-\[13px\] font-semibold/);
  const document = ts.createSourceFile("AdminHorizontalShell.tsx", shell, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const headers: ts.JsxOpeningElement[] = [];
  function visit(node: ts.Node) {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(document) === "header") headers.push(node);
    ts.forEachChild(node, visit);
  }
  visit(document);
  assert.equal(headers.length, 1, "one admin header surface");
  const className = headers[0].attributes.properties.find((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(document) === "className");
  assert.ok(className && ts.isJsxAttribute(className) && className.initializer && ts.isStringLiteral(className.initializer));
  assert.ok(className.initializer.text.split(/\s+/).includes("bg-[#0C1B2B]"));
  const functions = document.statements.filter((node) =>
    ts.isFunctionDeclaration(node) && ["HeaderNavLink", "Navigation"].includes(node.name?.text ?? "")
  );
  assert.equal(functions.length, 2);
  type Groups = ReturnType<typeof getAdminHeaderGroups>;
  const exports: { render?: (props: { groups: Groups; pathname: string }) => ReactElement } = {};
  let searchParams = new URLSearchParams();
  runInNewContext(
    ts.transpileModule(functions.map((node) => node.getText(document)).join("\n") + "\nexports.render = Navigation;", {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports, Link: "a", getActiveAdminHeaderEntry,
      useSearchParams: () => searchParams,
      require: (name: string) => { assert.equal(name, "react/jsx-runtime"); return jsxRuntime; },
    },
  );
  assert.ok(exports.render);
  const groups = getAdminHeaderGroups("ADMIN", true);
  for (const [url, activeHref, current] of [
    ["/admin", "/admin", "page"],
    ["/admin/users", "/admin/users", "page"],
    ["/admin/journeys/fixture", "/admin/users", "location"],
    ["/admin/searches/fixture", "/admin/searches/activity", "location"],
    ["/admin/redirects/fixture", "/admin/searches/activity", "location"],
    ["/admin/providers?view=attribution&days=7", "/admin/searches/activity", "location"],
    ["/admin/providers?product=HOTEL", "/admin/provider-management", "location"],
    ["/admin/referral-attribution?days=7", "/admin/searches/activity", "location"],
    ["/admin/homepage-fares/routes", "/admin/content", "location"],
    ["/admin/settings", "/admin/settings", "page"],
  ]) {
    const route = new URL(url, "https://admin.example.invalid");
    const pathname = route.pathname;
    searchParams = route.searchParams;
    const html = renderToStaticMarkup(exports.render({ groups, pathname }));
    assert.equal((html.match(/<a\b/g) || []).length, 10, url);
    assert.equal((html.match(/aria-current=/g) || []).length, 1, url);
    assert.equal((html.match(/after:bg-\[#60A5FA\]/g) || []).length, 1, url);
    assert.ok(html.includes('href="' + activeHref + '" aria-current="' + current + '"'), url);
  }
});

test("navigation keeps parent workspaces visible while child routes stay nested", () => {
  assert.doesNotMatch(shell, /min-\[1100px\]:block|min-\[1100px\]:hidden/);
  assert.match(shell, /flex w-max min-w-full flex-nowrap items-center/);
  assert.match(shell, /overflow-x-auto overscroll-x-contain/);
  assert.match(shell, /aria-label="Admin navigation links"/);
  assert.doesNotMatch(shell, /mobileOpen|Open admin navigation|Close admin navigation|<Menu|<X /);
  assert.doesNotMatch(shell, /createPortal/);
  assert.match(shell, /Official Kurioticket mark stays in the top-left header beside the title at every width/);
  const groups = getAdminHeaderGroups("ADMIN", true);
  const entries = groups.flatMap(group => group.links);
  assert.deepEqual(entries.map(({ item }) => item.label), ["Overview", "Users", "Search Activity", "Trips", "Support", "Provider Management", "Content", "System", "Platforms", "Settings"]);
  const searches = entries.find(({ item }) => item.href === "/admin/searches/activity");
  const providers = entries.find(({ item }) => item.href === "/admin/provider-management");
  assert.deepEqual(searches?.children.map((item) => item.label), ["Provider Handoffs", "Referral Attribution"]);
  assert.deepEqual(entries.find(({ item }) => item.href === "/admin/users")?.children.map(item => item.label), ["Online Users", "Device & Access", "Pages Visited", "Bot Management"]);
  assert.deepEqual(entries.find(({ item }) => item.href === "/admin/platform-health")?.children.map(item => item.label), ["Platform Metrics"]);
  assert.deepEqual(providers?.children.map((item) => item.label), ["Provider Health", "Hotels", "Cars"]);
  // Current dev intentionally hides Admin navigation from support roles.
  assert.deepEqual(getAdminHeaderGroups("SUPPORT"), []);
});


test("Settings uses the same full-white workspace surface as other flat admin workspaces", () => {
  assert.match(shell, /const settingsWorkspace = pathname === "\/admin\/settings" \|\| pathname\.startsWith\("\/admin\/settings\/"\) \|\| pathname === "\/admin\/preview-testers";/);
  assert.match(shell, /auditLogsWorkspace \|\| emailDeliveryWorkspace \|\| settingsWorkspace \|\| usersDirectory/);
  assert.match(shell, /whiteWorkspace \? "bg-white" : "bg-\[#f1f5fb\]"/);
});

test("Hotel and Car Operations use the same full-white workspace as Homepage Fares", () => {
  assert.match(shell, /const hotelCarsWorkspace = pathname === "\/admin\/hotels"/);
  assert.match(shell, /pathname === "\/admin\/cars"/);
  assert.match(shell, /providerReportingWorkspace \|\| hotelCarsWorkspace \|\| accountDeletionWorkspace/);
  assert.match(shell, /whiteWorkspace \? "bg-white" : "bg-\[#f1f5fb\]"/);
  assert.doesNotMatch(shell, /pathname\.startsWith\("\/admin\/hotels\/"\)/);
  assert.doesNotMatch(shell, /pathname\.startsWith\("\/admin\/cars\/"\)/);
});

test("navbar search remains inline beside the other Admin controls", () => {
  const header = shell.slice(shell.indexOf("<header ref={headerRef}"), shell.indexOf("</header>"));
  assert.equal(jsxOpening(shell, "AdminWorkspaceSearch").length, 1);
  assert.match(header, /<AdminWorkspaceSearch\b[^>]*account=\{adminEmail \|\| "admin"\}[^>]*\/>\s*<AdminHeaderMenus/);
  assert.match(header, /<Navigation groups=\{groups\} pathname=\{pathname\}/);
  assert.doesNotMatch(shell, /<AdminSearch(?:Header|Content|Trigger)\b|<AdminWorkspaceSearchProvider\b/);
  assert.doesNotMatch(shell, /Search navigation only|aria-label="Search admin pages"/);
  assert.doesNotMatch(shell, /router\.push\("\/admin\/search"\)/);
});

test("global More sections dropdown is replaced with per-workspace navigation", () => {
  assert.doesNotMatch(shell, /function MoreAdminSections/);
  assert.doesNotMatch(shell, /getAdminMoreGroups/);
  assert.match(shell, /function WorkspaceSidebar/);
  assert.match(shell, /getAdminWorkspaceSections\(pathname, role, searchParams\)/);
  assert.match(shell, /<WorkspaceSidebar pathname=\{pathname\} role=\{role\}/);
  assert.match(shell, /isAdminWorkspaceSectionActive\(pathname, link\.href, searchParams\)/);
});

test("Platforms uses the standard sidebar layout for Platform Health and Platform Metrics", () => {
  assert.doesNotMatch(shell, /isStandalonePlatformHealth/);
  assert.match(shell, /!isOverview && !isSettings && role === "ADMIN"/);
  assert.match(shell, /<WorkspaceSidebar pathname=\{pathname\}/);
});

test("new section navigation remains responsive and Team Access uses the Settings surface", () => {
  assert.match(shell, /grid min-w-0 grid-cols-1 gap-5 bg-white lg:grid-cols-/);
  assert.match(shell, /pathname === "\/admin\/preview-testers"/);
  assert.match(shell, /overflow-x-auto overscroll-x-contain/);
});

test("top-level navbar fits standard desktop widths without wrapping or a menu toggle", () => {
  assert.match(shell, /gap-2 whitespace-nowrap/);
  assert.match(shell, /h-9 shrink-0 items-center gap-1\.5 whitespace-nowrap/);
  assert.match(shell, /px-1\.5 text-\[13px\]/);
  assert.match(shell, /<Icon size=\{13\}/);
  assert.match(shell, /px-2 pb-2 pt-2 sm:px-3 xl:px-5/);
  assert.match(shell, /<Navigation groups=\{groups\} pathname=\{pathname\}/);
  assert.doesNotMatch(shell, /flex-wrap items-center justify-start gap-x-5/);
  assert.doesNotMatch(shell, /mobileOpen|aria-label=\{mobileOpen/);
});

test("profile dropdown contains only the three intended links while System retains Audit Logs", () => {
  const menu = shell.slice(shell.indexOf("function AdminHeaderMenus("), shell.indexOf("export function AdminHorizontalShell("));
  assert.ok(menu.length > 0, "Profile menu component should be present");
  assert.match(menu, /href: "\/admin\/settings", label: "Admin settings"/);
  assert.match(menu, /href: "\/", label: "Switch to public site"/);
  assert.match(menu, /href: "\/api\/auth\/signout", label: "Logout"/);
  assert.doesNotMatch(menu, /href: "\/admin\/logs"|label: "Audit Logs"|ShieldCheck/);
  assert.equal((menu.match(/\{ href:/g) || []).length, 3);
  const system = getAdminHeaderGroups("ADMIN").flatMap(group => group.links).find(entry => entry.item.href === "/admin/system");
  assert.ok(system?.children.some(child => child.href === "/admin/logs"));
});
