import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

// Navbar browser QA against the shared Admin shell and real Users components.
const root = process.env.ADMIN_DIRECTORY_QA_URL;
const output = process.env.ADMIN_DIRECTORY_QA_OUTPUT;
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.ADMIN_DIRECTORY_QA_CHROMIUM,
  headless: true,
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(20_000);
const checks = [];
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const topSections = [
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
const expectedLabels = topSections.map(([label]) => label);
const headerNavigation = page.getByRole("navigation", { name: "Admin navigation", exact: true });
const headerLinks = headerNavigation.getByRole("link");

async function expectHeaderSelection(label, current = "page") {
  await expect(headerLinks).toHaveText(expectedLabels);
  await expect(headerNavigation.locator("a[aria-current]")).toHaveCount(1);
  await expect(headerNavigation.getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", current);
}

async function expectHeaderGeometry(width) {
  await expect(headerNavigation).toBeVisible();
  await expect(page.getByRole("button", { name: "Open admin navigation" })).toHaveCount(0);
  const geometry = await page.getByRole("region", { name: "Admin navigation links", exact: true }).evaluate(region => {
    const links = [...region.querySelectorAll("nav a")];
    const rect = region.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      clientWidth: region.clientWidth,
      scrollWidth: region.scrollWidth,
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      links: links.map(link => {
        const { left, right, top, width } = link.getBoundingClientRect();
        return { left, right, top: Math.round(top), width, clientWidth: link.clientWidth, scrollWidth: link.scrollWidth };
      }),
    };
  });
  assert.equal(new Set(geometry.links.map(link => link.top)).size, 1, "All ten links remain on one row at " + width + "px");
  assert.ok(geometry.links[0].left >= 0 && geometry.links[0].left <= 32,
    "Overview starts close to the left at " + width + "px");
  assert.ok(geometry.links.every((link, index) =>
    link.width > 0 && link.scrollWidth <= link.clientWidth + 1
    && (index === 0 || link.left >= geometry.links[index - 1].right)),
  "Navigation links remain readable without overlap at " + width + "px: " + JSON.stringify(geometry));
  if (width >= 1024) {
    assert.ok(geometry.scrollWidth <= geometry.clientWidth + 1
      && geometry.links[0].left >= geometry.left
      && geometry.links.at(-1).right <= geometry.right + 1,
    "Desktop navbar fits without clipping or scrolling at " + width + "px: " + JSON.stringify(geometry));
  }
  assert.ok(geometry.documentWidth <= geometry.viewportWidth + 1, "Navbar cannot overflow the page at " + width + "px");
}

async function expectSidebarSelection(workspace, labels, current) {
  const sidebar = page.getByRole("navigation", { name: workspace + " subsections", exact: true });
  await expect(sidebar.getByRole("link")).toHaveText(labels);
  await expect(sidebar.getByRole("link", { name: current, exact: true })).toHaveAttribute("aria-current", "page");
  await expect(sidebar.locator('a[aria-current="page"]')).toHaveCount(1);
  return sidebar;
}

try {
  for (const width of [1024, 1280, 1366, 1440, 1920, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(root + "/admin/users", { waitUntil: "networkidle" });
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
    await expectHeaderSelection("Users");
    await expectHeaderGeometry(width);
    const shellBg = await page.locator("main").evaluate(main => getComputedStyle(main.parentElement).backgroundColor);
    assert.equal(shellBg, "rgb(255, 255, 255)", "Users directory is white");
    await page.screenshot({ path: output + "/users-navbar-" + width + ".png", fullPage: false });
    checks.push("Admin navbar responsive at " + width + "px");
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  for (const [label, destination] of [...topSections.slice(2), ...topSections.slice(0, 2)]) {
    await headerNavigation.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(root + destination);
    await expectHeaderSelection(label);
    await expectHeaderGeometry(1280);
  }
  checks.push("Each main section opens directly from the shared navbar");

  const providerLabels = ["Provider Management", "Provider Health", "Hotels", "Cars", "Provider Handoffs", "Referral Attribution"];
  const contentLabels = ["Content Overview", "Homepage Destinations", "Homepage Fares", "Flight Routes", "Hotel Destinations", "FAQs"];
  for (const [workspace, labels, routes] of [
    ["Provider Management", providerLabels, [
      ["Provider Health", "/admin/providers"],
      ["Hotels", "/admin/hotels"],
      ["Cars", "/admin/cars"],
      ["Provider Handoffs", "/admin/redirects"],
      ["Referral Attribution", "/admin/providers?view=attribution"],
    ]],
    ["Content", contentLabels, [
      ["Homepage Destinations", "/admin/content/homepage/destinations"],
      ["Homepage Fares", "/admin/homepage-fares"],
      ["Flight Routes", "/admin/content/homepage/flight-routes"],
      ["Hotel Destinations", "/admin/content/homepage/hotel-destinations"],
      ["FAQs", "/admin/content/faqs"],
    ]],
  ]) {
    await headerNavigation.getByRole("link", { name: workspace, exact: true }).click();
    await expectHeaderSelection(workspace);
    const sidebar = await expectSidebarSelection(workspace, labels, labels[0]);
    for (const [label, destination] of routes) {
      await sidebar.getByRole("link", { name: label, exact: true }).click();
      await expect(page).toHaveURL(root + destination);
      await expectSidebarSelection(workspace, labels, label);
      await expectHeaderSelection(workspace, "location");
    }
    checks.push(workspace + " sidebar order and subsection navigation");
  }

  for (const [route, workspace, labels, active] of [
    ["/admin/providers?view=attribution&range=7d", "Provider Management", providerLabels, "Referral Attribution"],
    ["/admin/referral-attribution?range=7d", "Provider Management", providerLabels, "Referral Attribution"],
    ["/admin/redirects/example123?environment=production", "Provider Management", providerLabels, "Provider Handoffs"],
    ["/admin/homepage-fares/routes?route=JFK-LHR", "Content", contentLabels, "Homepage Fares"],
    ["/admin/homepage-fares/diagnostics", "Content", contentLabels, "Homepage Fares"],
  ]) {
    const response = await page.goto(root + route, { waitUntil: "networkidle" });
    assert.equal(response.status(), 200);
    await expectHeaderSelection(workspace, "location");
    await expectSidebarSelection(workspace, labels, active);
    await page.reload({ waitUntil: "networkidle" });
    await expect(page).toHaveURL(root + route);
    await expectHeaderSelection(workspace, "location");
    await expectSidebarSelection(workspace, labels, active);
    await page.screenshot({ path: output + "/" + route.split("?")[0].slice(7).replaceAll("/", "-") + "-active-1280.png" });
    checks.push("Direct URL and refresh preserve navigation on " + route);
  }

  // Platforms reuses the old health navbar entry while owning two subsection
  // routes. Account-specific device history must remain with the Users workspace.
  for (const width of [1440, 1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, selected] of [
      ["/admin/platform-health", "Platform Health"],
      ["/admin/platforms/devices", "Platform Metrics"],
    ]) {
      await page.goto(root + path, { waitUntil: "networkidle" });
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
    await page.goto(root + "/admin/users/user/example123/devices", { waitUntil: "networkidle" });
    await expect(page.getByRole("complementary", { name: "Users & Bots navigation" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Users & Bots subsections" })
      .getByRole("link", { name: "Device & Access", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("navigation", { name: "Platforms subsections" })).toHaveCount(0);
    checks.push("Platforms workspace and account device history navigation at " + width + "px");
  }

  await page.goto(root + "/admin/users/platforms-devices?range=7d&platform=ios&page=3", { waitUntil: "networkidle" });
  await expect(page).toHaveURL(/\/admin\/platforms\/devices\?range=7d&platform=ios&page=3$/);
  await expect(page.getByRole("navigation", { name: "Platforms subsections" })
    .getByRole("link", { name: "Platform Metrics", exact: true })).toHaveAttribute("aria-current", "page");
  checks.push("Legacy device URL preserves range, platform and page during redirect");

  // The real Visitor Journeys page uses synthetic QA-only rows; preserve
  // all eight data fields and keep each Action visible at 100% zoom.
  for (const width of [1024, 1280, 1366, 1440, 1920, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(root + "/admin/journeys", { waitUntil: "networkidle" });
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
    await page.screenshot({ path: output + "/visitor-journeys-" + width + ".png", fullPage: false });
    checks.push("Visitor Journeys Action visibility at " + width + "px");
  }

  // All non-Overview routes use white, even when showing the pinned old Users page.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(root + "/before", { waitUntil: "networkidle" });
  const otherBg = await page.locator("main").evaluate(main => getComputedStyle(main.parentElement).backgroundColor);
  assert.equal(otherBg, "rgb(255, 255, 255)", "Non-Overview pages have a pure-white canvas");
  await page.screenshot({ path: output + "/other-route-navbar-1280.png", fullPage: false });
  checks.push("Other Admin routes have the required white canvas");

  // The sole background exception is the Admin Overview route.
  await page.goto(root + "/admin", { waitUntil: "networkidle" });
  const overviewBg = await page.locator("main").evaluate(main => getComputedStyle(main.parentElement).backgroundColor);
  assert.equal(overviewBg, "rgb(241, 245, 251)", "Overview retains its original background");
  await page.screenshot({ path: output + "/overview-navbar-1280.png", fullPage: false });
  checks.push("Overview retains its original canvas");
  for (const width of [1024, 1280, 1366, 1440, 1920, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(root + "/admin", { waitUntil: "networkidle" });
    await expectHeaderSelection("Overview");
    await expectHeaderGeometry(width);
    await page.screenshot({ path: output + "/overview-navbar-" + width + ".png", fullPage: false });
    checks.push("All ten links remain horizontal at " + width + "px");
  }
  assert.deepEqual(errors, [], "No browser errors");
  await writeFile(output + "/navigation-browser-results.json", JSON.stringify({ checks, errors }, null, 2));
  console.log("PASS " + checks.length + " navigation visual checks");
} finally {
  await browser.close();
}
