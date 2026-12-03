import { chromium, expect as playwrightExpect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

// Browser QA against the current shared shell, with local route fixtures.
const root = process.env.ADMIN_DIRECTORY_QA_URL;
const output = process.env.ADMIN_DIRECTORY_QA_OUTPUT;
const expect = playwrightExpect.configure({ timeout: 20_000 });
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(20_000);
page.setDefaultNavigationTimeout(60_000);
const checks = [];
const errors = [];
page.on("pageerror", error => errors.push(error.message));

const workspaces = [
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
const searchSections = ["Search Records", "Provider Handoffs", "Referral Attribution"];
const providerSections = ["Provider Management", "Provider Health", "Hotels", "Cars"];
const contentSections = ["Content Overview", "Homepage Destinations", "Homepage Fares", "Flight Routes", "Hotel Destinations", "FAQs"];
const headerNavigation = page.getByRole("navigation", { name: "Admin navigation", exact: true });
const navigationRegion = page.getByRole("region", { name: "Admin navigation links", exact: true });

async function waitForRoute(path) {
  await page.waitForURL(root + path, { waitUntil: "domcontentloaded" });
}

async function screenshot(name) {
  await page.screenshot({ path: `${output}/${name}.png`, fullPage: false, caret: "initial" });
}

async function checkHeader(selected) {
  await expect(headerNavigation).toBeVisible();
  const links = headerNavigation.getByRole("link");
  await expect(links).toHaveText(workspaces.map(([label]) => label));
  for (const [index, [, path]] of workspaces.entries()) {
    await expect(links.nth(index)).toHaveAttribute("href", path);
  }

  const current = links.and(headerNavigation.locator('[aria-current="page"], [aria-current="location"]'));
  if (selected) {
    await expect(current).toHaveText([selected]);
    await expect.poll(() => current.evaluate(link => getComputedStyle(link, "::after").backgroundColor))
      .toBe("rgb(96, 165, 250)");
  } else {
    await expect(current).toHaveCount(0);
  }
  await expect(page.getByRole("button", { name: "Open admin navigation" })).toHaveCount(0);

  await page.evaluate(() => document.fonts.ready);
  const geometry = await navigationRegion.evaluate(region => {
    const links = [...region.querySelectorAll("nav a")].map(link => {
      const { left, right, top, bottom } = link.getBoundingClientRect();
      return { left, right, top, bottom, clientWidth: link.clientWidth, scrollWidth: link.scrollWidth };
    });
    const { left, right, top, bottom } = region.getBoundingClientRect();
    return {
      links, left, right, top, bottom,
      regionWidth: region.clientWidth,
      regionScrollWidth: region.scrollWidth,
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    };
  });
  const context = `${new URL(page.url()).pathname} at ${geometry.viewportWidth}px`;
  assert.equal(new Set(geometry.links.map(link => Math.round(link.top))).size, 1, `Admin navigation wraps on ${context}`);
  assert.ok(geometry.documentWidth <= geometry.viewportWidth + 1, `Admin navigation causes page overflow on ${context}`);
  assert.ok(geometry.links.every((link, index, links) =>
    link.scrollWidth <= link.clientWidth + 1 && link.top >= geometry.top - 1 && link.bottom <= geometry.bottom + 1
    && (index === 0 || link.left >= links[index - 1].right - 1)), `Admin navigation clips or overlaps links on ${context}`);
  if (geometry.viewportWidth >= 1024) {
    assert.ok(geometry.regionScrollWidth <= geometry.regionWidth + 1,
      `Desktop navigation scrolls on ${context} (${geometry.regionScrollWidth}px inside ${geometry.regionWidth}px)`);
    assert.ok(geometry.links.every(link => link.left >= geometry.left - 1 && link.right <= geometry.right + 1),
      `Desktop navigation moves links outside the visible row on ${context}`);
  }
}

async function checkSidebar(workspace, labels, selected) {
  const sidebar = page.getByRole("navigation", { name: `${workspace} subsections`, exact: true });
  await expect(sidebar).toBeVisible();
  await expect(sidebar.getByRole("link")).toHaveText(labels);
  await expect(sidebar.locator('[aria-current="page"]')).toHaveText([selected]);
  if (page.viewportSize().width >= 1024) {
    await expect(page.getByRole("complementary", { name: `${workspace} navigation`, exact: true })).toHaveCSS("position", "sticky");
  }
  return sidebar;
}

try {
  for (const width of [1024, 1280, 1366, 1440, 1920, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(root + "/admin/users", { waitUntil: "domcontentloaded" });
    const logo = page.getByRole("link", { name: "Kurioticket Admin overview" });
    await expect(logo).toHaveCount(1);
    await expect(logo).toBeVisible();
    await expect(logo.locator("img,svg").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Users directory" })).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Users directory" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "User types" }).getByRole("link", { name: "All (30)" })).toBeVisible();
    const workspace = page.getByRole("navigation", { name: "Users & Bots subsections" });
    await expect(page.getByRole("complementary", { name: "Users & Bots navigation" }).getByRole("heading", { name: "Users & Bots", exact: true })).toBeVisible();
    await expect(workspace.getByRole("link", { name: "Users Directory", exact: true })).toBeVisible();
    await expect(workspace.getByRole("link", { name: "Online Users", exact: true })).toBeVisible();
    await expect(workspace.getByRole("link", { name: "Device & Access", exact: true })).toBeVisible();
    await expect(workspace.getByRole("link", { name: "Pages Visited", exact: true })).toBeVisible();
    await expect(workspace.getByRole("link", { name: "Visitor Journeys", exact: true })).toHaveCount(0);
    await expect(workspace.getByRole("link", { name: "Platform Metrics", exact: true })).toHaveCount(0);
    await expect(workspace.getByRole("link", { name: "Users Directory", exact: true })).toHaveAttribute("aria-current", "page");
    for (const unrelated of ["Trips", "Support", "Settings", "System"]) {
      await expect(workspace.getByRole("link", { name: unrelated, exact: true })).toHaveCount(0);
    }
    if (width >= 1024) {
      const layout = await page.evaluate(() => {
        const sidebar = document.querySelector('aside[aria-label="Users & Bots navigation"]')?.getBoundingClientRect();
        const content = document.querySelector('[data-admin-page-content]')?.getBoundingClientRect();
        return { sideBySide: Boolean(sidebar && content && content.left > sidebar.right
          && Math.abs(sidebar.top - content.top) <= 1) };
      });
      assert.equal(layout.sideBySide, true, "Users workspace stays two-column at 100% desktop zoom");
      const sidebarWidth = await page.locator('aside[aria-label="Users & Bots navigation"]').evaluate(node => node.getBoundingClientRect().width);
      assert.ok(sidebarWidth >= 190 && sidebarWidth <= 201, "Compact sidebar must retain readable labels at " + width + "px: " + sidebarWidth);
      const contentWidth = await page.locator('[data-admin-page-content]').evaluate(node => node.getBoundingClientRect().width);
      assert.ok(contentWidth > sidebarWidth * 2, "Content workspace must receive the larger share at " + width + "px");
    }
    await checkHeader("Users");
    const shellBg = await page.locator("main").evaluate(main => getComputedStyle(main.parentElement).backgroundColor);
    assert.equal(shellBg, "rgb(255, 255, 255)", "Users directory is white");
    await screenshot("users-navbar-" + width);
    checks.push("Admin navbar responsive at " + width + "px");
  }

  await expect.poll(() => navigationRegion.evaluate(region => getComputedStyle(region).getPropertyValue("--admin-header-height")),
    { timeout: 60_000 }).toMatch(/^[\d.]+px$/);
  await navigationRegion.focus();
  for (const [label] of workspaces) {
    await page.keyboard.press("Tab");
    await expect(headerNavigation.getByRole("link", { name: label, exact: true })).toBeFocused();
  }
  await expect(headerNavigation.getByRole("link", { name: "Settings", exact: true })).toBeInViewport();
  await page.keyboard.press("Enter");
  await waitForRoute("/admin/settings");
  await checkHeader("Settings");
  checks.push("All main links remain keyboard-accessible on a 320px screen");

  await page.setViewportSize({ width: 1280, height: 900 });
  const renderedHeadings = { Overview: "Admin Overview QA", Users: "Users directory", Platforms: "Platform Health QA" };
  for (const [label, path] of [...workspaces.slice(2), workspaces[1], workspaces[0]]) {
    await headerNavigation.getByRole("link", { name: label, exact: true }).click();
    await waitForRoute(path);
    const heading = renderedHeadings[label] ?? "Admin navigation QA — " + path.slice("/admin/".length);
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await checkHeader(label);
  }
  checks.push("Navigated directly between all ten Admin workspaces through the shared header");

  for (const [path, workspace, labels, selected] of [
    ["/admin/searches/example123", "Search Activity", searchSections, "Search Records"],
    ["/admin/confirmed-trips/monitoring", "Trips", ["Trips Directory", "Trip Monitoring"], "Trip Monitoring"],
    ["/admin/support/example123", "Support", ["Support Tickets", "Deletion Requests"], "Support Tickets"],
    ["/admin/logs", "System", ["System Overview", "Audit Logs", "CMS Health", "Email Delivery"], "Audit Logs"],
    ["/admin/system/cms-health", "System", ["System Overview", "Audit Logs", "CMS Health", "Email Delivery"], "CMS Health"],
    ["/admin/email-delivery", "System", ["System Overview", "Audit Logs", "CMS Health", "Email Delivery"], "Email Delivery"],
  ]) {
    const response = await page.goto(root + path, { waitUntil: "domcontentloaded" });
    assert.equal(response?.status(), 200, path);
    await checkHeader(workspace);
    await checkSidebar(workspace, labels, selected);
  }
  await page.goto(root + "/admin/settings/notifications", { waitUntil: "domcontentloaded" });
  await checkHeader("Settings");
  const settings = page.getByRole("navigation", { name: "Settings sections", exact: true });
  await expect(settings.locator('[aria-current="page"]')).toHaveText(["Notifications"]);
  await expect(settings).toHaveCount(1);
  checks.push("Section and subsection highlights are exclusive on Search Activity, Trips, Support, System and Settings detail URLs");

  await headerNavigation.getByRole("link", { name: "Provider Management", exact: true }).click();
  await waitForRoute("/admin/provider-management");
  const providerSidebar = await checkSidebar("Provider Management", providerSections, "Provider Management");
  for (const [label, path] of [
    ["Provider Health", "/admin/providers"],
    ["Hotels", "/admin/hotels"],
    ["Cars", "/admin/cars"],
  ]) {
    await providerSidebar.getByRole("link", { name: label, exact: true }).click();
    await waitForRoute(path);
    await checkHeader("Provider Management");
    await checkSidebar("Provider Management", providerSections, label);
  }
  const filteredHealthPath = "/admin/providers?product=HOTEL";
  await page.goto(root + filteredHealthPath, { waitUntil: "domcontentloaded" });
  await checkHeader("Provider Management");
  await checkSidebar("Provider Management", providerSections, "Provider Health");
  await screenshot("provider-health-navbar-1280");
  checks.push("Provider Management contains its original settings, Provider Health, Hotels and Cars");

  await headerNavigation.getByRole("link", { name: "Search Activity", exact: true }).click();
  await waitForRoute("/admin/searches/activity");
  const searchSidebar = await checkSidebar("Search Activity", searchSections, "Search Records");
  for (const [label, path] of [
    ["Provider Handoffs", "/admin/redirects"],
    ["Referral Attribution", "/admin/providers?view=attribution"],
  ]) {
    await searchSidebar.getByRole("link", { name: label, exact: true }).click();
    await waitForRoute(path);
    await checkHeader("Search Activity");
    await checkSidebar("Search Activity", searchSections, label);
  }
  const filteredHealthLink = page.getByRole("link", { name: "Open filtered Provider Health in fixture", exact: true });
  await expect(filteredHealthLink).toHaveAttribute("data-qa-hydrated", "true");
  const documentTimeOrigin = await page.evaluate(() => performance.timeOrigin);
  await filteredHealthLink.click();
  await waitForRoute(filteredHealthPath);
  await checkHeader("Provider Management");
  await checkSidebar("Provider Management", providerSections, "Provider Health");
  assert.equal(await page.evaluate(() => performance.timeOrigin), documentTimeOrigin,
    "Switching provider views does not reload the document");
  await page.goBack({ waitUntil: "domcontentloaded" });
  await waitForRoute("/admin/providers?view=attribution");
  await checkHeader("Search Activity");
  await checkSidebar("Search Activity", searchSections, "Referral Attribution");
  assert.equal(await page.evaluate(() => performance.timeOrigin), documentTimeOrigin,
    "Returning to attribution does not reload the document");
  checks.push("Query-only provider view changes update both navigation levels without a reload");

  await searchSidebar.getByRole("link", { name: "Search Records", exact: true }).click();
  await waitForRoute("/admin/searches/activity");
  await checkHeader("Search Activity");
  await checkSidebar("Search Activity", searchSections, "Search Records");
  for (const [path, selected] of [
    ["/admin/providers?view=attribution&days=30", "Referral Attribution"],
    ["/admin/referral-attribution?days=7", "Referral Attribution"],
    ["/admin/redirects/example123?environment=staging", "Provider Handoffs"],
    ["/admin/redirects?correlation=unavailable", "Provider Handoffs"],
    ["/admin/redirects?view=unlinked", "Provider Handoffs"],
    ["/admin/redirects/example123?origin=unlinked-handoffs", "Provider Handoffs"],
  ]) {
    const response = await page.goto(root + path, { waitUntil: "domcontentloaded" });
    assert.equal(response?.status(), 200, path);
    await checkHeader("Search Activity");
    await checkSidebar("Search Activity", searchSections, selected);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(root + path);
    await checkHeader("Search Activity");
    await checkSidebar("Search Activity", searchSections, selected);
  }
  await expect(page.getByRole("heading", { name: "Admin navigation QA — redirects/[id]", exact: true })).toHaveAttribute("data-qa-hydrated", "true");
  const handoffLink = searchSidebar.getByRole("link", { name: "Provider Handoffs", exact: true });
  await expect(handoffLink).toHaveAttribute("href", "/admin/redirects");
  await expect(searchSidebar.getByRole("button")).toHaveCount(0);
  for (const width of [1024, 1280, 1366, 1440, 1920, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await handoffLink.evaluate(link => {
      const label = link.querySelector("span");
      const icon = link.querySelector("svg").getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(label);
      const lines = Array.from(text.getClientRects());
      const bounds = link.getBoundingClientRect();
      return {
        horizontal: lines.length === 1 && lines[0].left >= icon.right && lines[0].right <= bounds.right,
        sidebarWidth: link.closest("aside").getBoundingClientRect().width,
      };
    });
    assert.equal(layout.horizontal, true, "Provider Handoffs fits on one line at " + width + "px");
    if (width >= 1024) assert.ok(layout.sidebarWidth >= 190 && layout.sidebarWidth <= 201, "The sidebar stays compact at " + width + "px");
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await screenshot("search-activity-handoffs-navbar-1280");
  checks.push("The compact Search Activity sidebar highlights one Provider Handoffs link for list, filtered and detail URLs, with no disclosure or wrapping");

  await headerNavigation.getByRole("link", { name: "Content", exact: true }).click();
  await waitForRoute("/admin/content");
  const contentSidebar = await checkSidebar("Content", contentSections, "Content Overview");
  for (const [label, path] of [
    ["Homepage Destinations", "/admin/content/homepage/destinations"],
    ["Homepage Fares", "/admin/homepage-fares"],
    ["Flight Routes", "/admin/content/homepage/flight-routes"],
    ["Hotel Destinations", "/admin/content/homepage/hotel-destinations"],
    ["FAQs", "/admin/content/faqs"],
  ]) {
    await contentSidebar.getByRole("link", { name: label, exact: true }).click();
    await waitForRoute(path);
    await checkHeader("Content");
    await checkSidebar("Content", contentSections, label);
  }
  await page.goto(root + "/admin/content/homepage/destinations/example123", { waitUntil: "domcontentloaded" });
  await checkHeader("Content");
  await checkSidebar("Content", contentSections, "Homepage Destinations");

  const farePath = "/admin/homepage-fares/routes?market=US";
  const fareResponse = await page.goto(root + farePath, { waitUntil: "domcontentloaded" });
  assert.equal(fareResponse?.status(), 200, farePath);
  await checkHeader("Content");
  await checkSidebar("Content", contentSections, "Homepage Fares");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(root + farePath);
  await checkHeader("Content");
  await checkSidebar("Content", contentSections, "Homepage Fares");
  const fareTabs = page.getByRole("navigation", { name: "Homepage fare sections" });
  await expect(fareTabs.locator('[aria-current="page"]')).toHaveText(["Route Inspector"]);
  await fareTabs.getByRole("link", { name: "Fare Diagnostics", exact: true }).click();
  await waitForRoute("/admin/homepage-fares/diagnostics");
  await expect(fareTabs.locator('[aria-current="page"]')).toHaveText(["Fare Diagnostics"]);
  await checkHeader("Content");
  await checkSidebar("Content", contentSections, "Homepage Fares");
  await screenshot("homepage-fares-navbar-1280");
  await page.getByRole("link", { name: "Back to Homepage Fare Operations" }).click();
  await waitForRoute("/admin/homepage-fares");
  await checkHeader("Content");
  await checkSidebar("Content", contentSections, "Homepage Fares");
  checks.push("Content preserves subsection order and highlights Homepage Fares through both details, refresh and back navigation");

  // Platforms reuses the old health navbar entry while owning two subsection
  // routes. Account-specific device history must remain with the Users workspace.
  for (const width of [1440, 1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, selected] of [
      ["/admin/platform-health", "Platform Health"],
      ["/admin/platforms/devices", "Platform Metrics"],
    ]) {
      await page.goto(root + path, { waitUntil: "domcontentloaded" });
      await checkHeader("Platforms");
      const platforms = page.getByRole("navigation", { name: "Platforms subsections" });
      await expect(page.getByRole("complementary", { name: "Platforms navigation" })).toBeVisible();
      await expect(platforms.getByRole("link", { name: "Platform Health", exact: true })).toBeVisible();
      await expect(platforms.getByRole("link", { name: "Platform Metrics", exact: true })).toBeVisible();
      await expect(platforms.getByRole("link", { name: selected, exact: true }))
        .toHaveAttribute("aria-current", "page");
      await expect(platforms.getByRole("link", { name: "Users Directory", exact: true })).toHaveCount(0);
      assert.equal(await platforms.locator('[aria-current="page"]').count(), 1,
        "Exactly one Platforms subpage active on " + path);
      const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(documentWidth <= width + 1, "Platforms navigation must not overflow at " + width + "px");
    }
    await page.goto(root + "/admin/users/user/example123/devices", { waitUntil: "domcontentloaded" });
    await checkHeader("Users");
    await expect(page.getByRole("complementary", { name: "Users & Bots navigation" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Users & Bots subsections" })
      .getByRole("link", { name: "Device & Access", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("navigation", { name: "Platforms subsections" })).toHaveCount(0);
    checks.push("Platforms workspace and account device history navigation at " + width + "px");
  }

  await page.goto(root + "/admin/users/platforms-devices?range=7d&platform=ios&page=3", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/admin\/platforms\/devices\?range=7d&platform=ios&page=3$/);
  await checkHeader("Platforms");
  await expect(page.getByRole("navigation", { name: "Platforms subsections" })
    .getByRole("link", { name: "Platform Metrics", exact: true })).toHaveAttribute("aria-current", "page");
  checks.push("Legacy device URL preserves range, platform and page during redirect");

  // The real Visitor Journeys page uses synthetic QA-only rows; preserve
  // all eight data fields and keep each Action visible at 100% zoom.
  for (const width of [1024, 1280, 1366, 1440, 1920, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(root + "/admin/journeys", { waitUntil: "domcontentloaded" });
    await checkHeader("Users");
    const journeyFilters = page.getByRole("form", { name: "Filter visitor journeys" });
    await expect(journeyFilters).toBeVisible();
    await expect(journeyFilters.getByRole("button", { name: "Date range: Today · WAT (UTC+1)", exact: true })).toBeVisible();
    await expect(journeyFilters.getByRole("button", { name: "Provider: All providers" })).toBeVisible();
    await expect(journeyFilters.getByRole("button", { name: "Apply filters" })).toBeVisible();
    await expect(journeyFilters.getByRole("button", { name: /Environment/ })).toHaveCount(0);
    const filterLayout = await journeyFilters.evaluate(form => {
      const select = [...form.querySelectorAll('button')];
      const heading = form.querySelector('h2');
      const date = select.find(button => button.getAttribute('aria-label')?.startsWith('Date range:'));
      const toolbar = select.filter(button => /^(Product:|Identity:|Observed stage:|Provider:)/.test(button.getAttribute('aria-label') || ''));
      const apply = select.find(button => button.textContent?.trim() === 'Apply filters');
      return {
        dateRight: date?.getBoundingClientRect().right || 0,
        formRight: form.getBoundingClientRect().right,
        headingTop: heading?.getBoundingClientRect().top || 0,
        dateTop: date?.getBoundingClientRect().top || 0,
        filterTops: toolbar.map(button => Math.round(button.getBoundingClientRect().top)),
        applyTop: Math.round(apply?.getBoundingClientRect().top || 0),
        controls: [...toolbar, apply].filter(Boolean).map(button => {
          const rect = button.getBoundingClientRect();
          return {
            left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
            height: rect.height, width: rect.width,
            scrollWidth: button.scrollWidth, clientWidth: button.clientWidth,
          };
        }),
        formLeft: form.getBoundingClientRect().left,
      };
    });
    assert.ok(filterLayout.dateRight <= filterLayout.formRight + 1, "Date control stays inside content");
    assert.equal(filterLayout.controls.length, 5, "All four dropdowns and Apply filters are rendered");
    assert.ok(filterLayout.controls.every(control =>
      control.width > 0 && Math.abs(control.height - 40) < 1 &&
      control.left >= filterLayout.formLeft - 1 &&
      control.right <= filterLayout.formRight + 1 &&
      control.scrollWidth <= control.clientWidth + 1
    ), "Every Journeys filter must be visible with no horizontal scrolling or clipped labels at " + width + "px: " + JSON.stringify(filterLayout));
    // On narrow screens the controls can wrap, but only into distinct rows:
    // controls sharing a row may not overlap or extend outside the form.
    assert.ok(filterLayout.controls.every((control, index) =>
      index === 0 || control.top > filterLayout.controls[index - 1].top + 1 ||
      control.left >= filterLayout.controls[index - 1].right + 1
    ), "Journey filters must wrap without overlap at " + width + "px: " + JSON.stringify(filterLayout));

    if (width >= 1280) {
      assert.equal(new Set(filterLayout.filterTops.concat(filterLayout.applyTop)).size, 1,
        "Four dropdowns and Apply filters stay on one row at " + width + "px");
      assert.equal(filterLayout.controls.length, 5, "All five controls are rendered");
      assert.ok(filterLayout.controls.every(control =>
        control.width > 0 && Math.abs(control.height - 40) < 1 &&
        control.left >= filterLayout.formLeft - 1 && control.right <= filterLayout.formRight + 1 &&
        control.scrollWidth <= control.clientWidth + 1
      ), "All controls stay fully inside the filter row without clipped or overflowing buttons: " + JSON.stringify(filterLayout));
      assert.ok(filterLayout.controls.every((control, index) =>
        index === 0 || control.left >= filterLayout.controls[index - 1].right + 1
      ), "Dropdowns and Apply filters must not overlap: " + JSON.stringify(filterLayout));
      assert.ok(filterLayout.controls[4].width <= 140,
        "Apply filters must remain compact at " + width + "px");
      assert.ok(Math.abs(filterLayout.dateTop - filterLayout.filterTops[0]) < 2,
        "Date range stays on the same horizontal filter row at " + width + "px");
    }
    const journeys = page.getByRole("region", { name: "Journey records" });
    await expect(journeys).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Users & Bots subsections" })
      .getByRole("link", { name: "Users Directory", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("navigation", { name: "Users & Bots subsections" })
      .getByRole("link", { name: "Visitor Journeys", exact: true })).toHaveCount(0);
    await expect(journeys.locator("thead th")).toHaveCount(8);
    await expect(journeys.locator("tbody tr")).toHaveCount(4);
    await expect(journeys.locator("tbody tr:first-child td")).toHaveCount(8);
    const actionLinks = journeys.locator("tbody tr > td:last-child a");
    await expect(actionLinks).toHaveCount(4);
    const dims = await journeys.evaluate(element => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      regionWidth: element.clientWidth,
      regionScrollWidth: element.scrollWidth,
      regionRight: element.getBoundingClientRect().right,
      actions: Array.from(element.querySelectorAll("tbody tr > td:last-child a")).map(link => {
        const {left,right} = link.getBoundingClientRect();
        return {left,right,href:link.getAttribute("href")};
      }),
    }));
    assert.ok(dims.documentWidth <= dims.viewportWidth + 1, "Journeys page must fit viewport: " + JSON.stringify(dims));
    assert.ok(dims.regionScrollWidth <= dims.regionWidth + 1, "Journeys table must fit records region: " + JSON.stringify(dims));
    assert.ok(dims.actions.every(a => a.left >= 0 && a.right <= Math.min(dims.viewportWidth, dims.regionRight) + 1),
      "Each Journey Action must remain visible: " + JSON.stringify(dims));
    assert.ok(dims.actions.every(a => a.href?.startsWith("/admin/journeys/qa-journey-000")),
      "Journey Actions must still open scoped journey details");
    await journeys.scrollIntoViewIfNeeded();
    await screenshot("visitor-journeys-" + width);
    checks.push("Visitor Journeys Action visibility at " + width + "px");
  }

  // All non-Overview routes use white, even when showing the pinned old Users page.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(root + "/before", { waitUntil: "domcontentloaded" });
  await checkHeader();
  const otherBg = await page.locator("main").evaluate(main => getComputedStyle(main.parentElement).backgroundColor);
  assert.equal(otherBg, "rgb(255, 255, 255)", "Non-Overview pages have a pure-white canvas");
  await screenshot("other-route-navbar-1280");
  checks.push("Other Admin routes have the required white canvas");

  // The sole background exception is the Admin Overview route.
  await page.goto(root + "/admin", { waitUntil: "domcontentloaded" });
  const overviewBg = await page.locator("main").evaluate(main => getComputedStyle(main.parentElement).backgroundColor);
  assert.equal(overviewBg, "rgb(241, 245, 251)", "Overview retains its original background");
  await screenshot("overview-navbar-1280");
  checks.push("Overview retains its original canvas");
  for (const width of [1024, 1280, 1366, 1440, 1920, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(root + "/admin", { waitUntil: "domcontentloaded" });
    await checkHeader("Overview");
    const firstLeft = await headerNavigation.getByRole("link", { name: "Overview", exact: true })
      .evaluate(link => link.getBoundingClientRect().left);
    assert.ok(firstLeft >= 0 && firstLeft <= 32, "Overview starts close to the left at " + width + "px");
    await screenshot("overview-navbar-" + width);
    checks.push("All ten links remain horizontal at " + width + "px");
  }
  assert.deepEqual(errors, [], "No browser errors");
  await writeFile(output + "/navigation-browser-results.json", JSON.stringify({ checks, errors }, null, 2));
  console.log("PASS " + checks.length + " navigation visual checks");
} finally {
  await browser.close();
}
