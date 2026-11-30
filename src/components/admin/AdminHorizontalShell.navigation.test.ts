import { jsxOpening } from "../../test-support/sourceStructure";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as react from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import * as lucide from "lucide-react";

import * as adminNavigation from "@/lib/adminNavigation";

const shell = readFileSync("src/components/admin/AdminHorizontalShell.tsx", "utf8");
const compiledShell = ts.transpileModule(shell, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function renderShell(href: string, role = "ADMIN") {
  const url = new URL(href, "https://fixture.invalid");
  const childrenOnly = ({ children }: { children: react.ReactNode }) => children;
  const modules: Record<string, unknown> = {
    "react": react,
    "react/jsx-runtime": jsxRuntime,
    "lucide-react": lucide,
    "next/link": { default: "a" },
    "next/navigation": { usePathname: () => url.pathname, useSearchParams: () => url.searchParams },
    "@/lib/adminNavigation": adminNavigation,
    "@/components/brand/KurioticketLogo": { KurioticketLogo: () => null },
    "./AdminWorkspaceSearch": {
      AdminWorkspaceSearchProvider: childrenOnly,
      AdminSearchTrigger: () => null,
      AdminSearchHeader: childrenOnly,
      AdminSearchContent: childrenOnly,
    },
    "./AdminNotificationsPanel": { AdminNotificationsPanel: () => null },
    "./AdminBehavioralObserver": { useAdminBehavioralSection: () => {} },
  };
  const exports = {} as typeof import("./AdminHorizontalShell");
  runInNewContext(compiledShell, {
    exports,
    require(id: string) {
      assert.ok(id in modules, id);
      return modules[id];
    },
  });
  const markup = renderToStaticMarkup(react.createElement(exports.AdminHorizontalShell, {
    adminRole: role,
    showPreviewTesters: true,
    children: "Page content",
  }));
  return new JSDOM(markup).window.document;
}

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

test("selected workspaces use the public Hotel navbar palette and underline", () => {
  const document = renderShell("/admin/redirects/fixture");
  assert.equal(document.querySelectorAll("header").length, 1);
  assert.ok(document.querySelector("header")?.classList.contains("bg-white/95"));
  const links = document.querySelectorAll('nav[aria-label="Admin navigation"] a');
  assert.ok(links.length > 1);
  for (const link of links) {
    const selected = link.getAttribute("href") === "/admin/provider-management";
    assert.ok(link.classList.contains("text-[#021C2B]/85"));
    assert.ok(link.classList.contains("hover:bg-[#004BB8]/5"));
    assert.ok(link.classList.contains("text-[13px]"));
    assert.ok(link.classList.contains("font-semibold"));
    for (const name of ["after:bg-[#004BB8]", "after:h-0.5", "after:rounded-full"]) {
      assert.equal(link.classList.contains(name), selected);
    }
  }
});

test("the shared shell renders all ten global links in order across Admin routes", () => {
  const expected = [
    ["Overview", "/admin"],
    ["Users", "/admin/users"],
    ["Search Activity", "/admin/searches/activity"],
    ["Trips", "/admin/confirmed-trips"],
    ["Support", "/admin/support"],
    ["Provider Management", "/admin/provider-management"],
    ["Content", "/admin/content"],
    ["System", "/admin/system"],
    ["Platforms", "/admin/platform-health"],
    ["Settings", "/admin/settings"],
  ];
  for (const [href, active, current] of [
    ...expected.map(([, route]) => [route, route, "page"]),
    ["/admin/journeys/fixture", "/admin/users", "location"],
    ["/admin/searches/fixture", "/admin/searches/activity", "location"],
    ["/admin/redirects/fixture?range=all", "/admin/provider-management", "location"],
    ["/admin/providers?view=attribution", "/admin/provider-management", "location"],
    ["/admin/homepage-fares/routes?product=flight", "/admin/content", "location"],
    ["/admin/platforms/devices", "/admin/platform-health", "location"],
    ["/admin/preview-testers", "/admin/settings", "location"],
  ]) {
    const document = renderShell(href);
    const navigation = document.querySelectorAll('nav[aria-label="Admin navigation"]');
    assert.equal(navigation.length, 1, href);
    assert.deepEqual(Array.from(navigation[0].querySelectorAll("a"), link => [
      link.textContent, link.getAttribute("href"),
    ]), expected, href);
    assert.deepEqual(Array.from(navigation[0].querySelectorAll("a[aria-current]"), link => [
      link.getAttribute("href"), link.getAttribute("aria-current"),
    ]), [[active, current]], href);
  }
});

test("the shared shell keeps navigation restricted to the permitted role", () => {
  for (const role of ["USER", "SUPPORT", "UNKNOWN"]) {
    for (const href of ["/admin", "/admin/users", "/admin/providers?view=attribution"]) {
      const document = renderShell(href, role);
      assert.equal(document.querySelectorAll('nav[aria-label="Admin navigation"] a').length, 0, role);
      assert.equal(document.querySelectorAll(".admin-sticky-sidebar").length, 0, role);
    }
  }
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

test("navbar search opens the dedicated global-search workspace", () => {
  assert.equal(jsxOpening(shell, 'AdminWorkspaceSearchProvider').length, 1);
  assert.equal(jsxOpening(shell, 'AdminSearchTrigger').length, 1);
  assert.equal(jsxOpening(shell, 'AdminSearchHeader').length, 1);
  assert.equal(jsxOpening(shell, 'AdminSearchContent').length, 1);
  assert.doesNotMatch(shell, /Search navigation only|aria-label="Search admin pages"/);
  assert.doesNotMatch(shell, /router\.push\("\/admin\/search"\)/);
});

test("moved subsections render a sticky sidebar and follow the current URL and query", () => {
  assert.doesNotMatch(shell, /function MoreAdminSections/);
  assert.doesNotMatch(shell, /getAdminMoreGroups/);
  const providerLinks = [
    "/admin/provider-management", "/admin/providers", "/admin/hotels", "/admin/cars",
    "/admin/redirects", "/admin/providers?view=attribution",
  ];
  const contentLinks = [
    "/admin/content", "/admin/content/homepage/destinations", "/admin/homepage-fares",
    "/admin/content/homepage/flight-routes", "/admin/content/homepage/hotel-destinations", "/admin/content/faqs",
  ];
  for (const [href, workspace, links, active] of [
    ["/admin/providers?period=week", "Provider Management", providerLinks, "/admin/providers"],
    ["/admin/providers?view=attribution&period=week", "Provider Management", providerLinks, providerLinks[5]],
    ["/admin/providers?view=attribution&view=health", "Provider Management", providerLinks, "/admin/providers"],
    ["/admin/providers?view=attribution&view=attribution", "Provider Management", providerLinks, "/admin/providers"],
    ["/admin/referral-attribution", "Provider Management", providerLinks, providerLinks[5]],
    ["/admin/redirects/fixture?period=week", "Provider Management", providerLinks, "/admin/redirects"],
    ["/admin/homepage-fares/routes", "Content", contentLinks, "/admin/homepage-fares"],
    ["/admin/homepage-fares/diagnostics", "Content", contentLinks, "/admin/homepage-fares"],
    ["/admin/searches/fixture", "Search Activity", ["/admin/searches/activity"], "/admin/searches/activity"],
  ] as const) {
    const document = renderShell(href);
    const sidebar = document.querySelector(`aside.admin-sticky-sidebar[aria-label="${workspace} navigation"]`);
    assert.ok(sidebar, href);
    assert.deepEqual(Array.from(sidebar.querySelectorAll("a"), link => link.getAttribute("href")), links, href);
    assert.deepEqual(Array.from(sidebar.querySelectorAll('a[aria-current="page"]'), link => link.getAttribute("href")), [active], href);
  }
});

test("Platforms uses the standard sidebar layout for Platform Health and Platform Metrics", () => {
  assert.doesNotMatch(shell, /isStandalonePlatformHealth/);
  assert.match(shell, /!isOverview && !isSettings && role === "ADMIN"/);
  assert.match(shell, /<WorkspaceSidebar pathname=\{pathname\}/);
});

test("Team Access uses the Settings surface", () => {
  assert.match(shell, /pathname === "\/admin\/preview-testers"/);
});

test("top-level navbar fits standard desktop widths without wrapping or a menu toggle", () => {
  assert.match(shell, /h-9 shrink-0 items-center gap-1\.5 whitespace-nowrap/);
  assert.match(shell, /px-1\.5 text-\[13px\]/);
  assert.match(shell, /<Icon size=\{13\}/);
  assert.match(shell, /px-2 pb-2 pt-2 sm:px-3 lg:px-5/);
  assert.doesNotMatch(shell, /overviewGroups/);
  assert.match(shell, /flex-nowrap/);
  assert.match(shell, /overflow-x-auto overscroll-x-contain/);
  assert.doesNotMatch(shell, /min-\[1100px\]:block|min-\[1100px\]:hidden/);
  assert.doesNotMatch(shell, /flex-wrap items-center justify-start gap-x-5/);
  assert.doesNotMatch(shell, /mobileOpen|Open admin navigation|Close admin navigation|<Menu|<X /);
  assert.doesNotMatch(shell, /createPortal/);
});

test("profile dropdown contains only the three intended links while System retains Audit Logs", () => {
  const menu = shell.slice(shell.indexOf("function AdminHeaderMenus("), shell.indexOf("export function AdminHorizontalShell("));
  assert.ok(menu.length > 0, "Profile menu component should be present");
  assert.match(menu, /href: "\/admin\/settings", label: "Admin settings"/);
  assert.match(menu, /href: "\/", label: "Switch to public site"/);
  assert.match(menu, /href: "\/api\/auth\/signout", label: "Logout"/);
  assert.doesNotMatch(menu, /href: "\/admin\/logs"|label: "Audit Logs"|ShieldCheck/);
  assert.equal((menu.match(/\{ href:/g) || []).length, 3);
  const system = adminNavigation.getAdminHeaderGroups("ADMIN").flatMap(group => group.links).find(entry => entry.item.href === "/admin/system");
  assert.ok(system?.children.some(child => child.href === "/admin/logs"));
});
