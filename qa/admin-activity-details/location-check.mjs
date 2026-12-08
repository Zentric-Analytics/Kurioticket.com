import assert from "node:assert/strict";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { registeredFixtureIp } from "./network-location-fixture.js";

const base = process.env.ADMIN_ACTIVITY_QA_URL;
const output = process.env.ADMIN_ACTIVITY_QA_OUTPUT;
const compareFollowup = Boolean(process.env.ADMIN_ACTIVITY_QA_LOCATION_BASE);
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox"],
  executablePath: process.env.ADMIN_ACTIVITY_QA_CHROMIUM,
});
try {
  const page = await browser.newPage();
  const access = page.getByRole("region", { name: "Latest device and access" });
  const identityLastSeen = page.getByTestId("activity-identity-facts").getByText("Last seen", { exact: true }).locator("..").locator("time");
  const outdatedLabels = /^(Current location|Last known(?: location)?|Last seen location|Last recorded location)(?::|$)/i;
  const save = async (name, width) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.screenshot({ path: path.join(output, `${name}-${width}.png`), fullPage: true, caret: "initial" });
  };
  const visit = route => page.goto(base + route, { timeout: 120_000 });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await visit("/before-location");
    await expect(access).toContainText("Nigeria");
    if (compareFollowup) await expect(access.getByText("Last recorded location:", { exact: true })).toBeVisible();
    await save("before-network-location", width);

    await visit("/admin/users/guest/42345678-1234-4123-8123-123456789abc/activity?range=all");
    const location = access.getByTitle("Approximate IP-based country");
    await expect(access.getByText("Country", { exact: true })).toHaveCount(1);
    await expect(access.getByText(outdatedLabels)).toHaveCount(0);
    await expect(location).toContainText("Nigeria");
    await expect(location.locator("time")).toHaveAttribute("datetime", "2026-10-22T17:51:00.000Z");
    await save("after-network-location", width);

    await visit("/before-location?kind=user");
    await expect(access.getByText("Latest recorded access", { exact: true })).toBeVisible();
    if (compareFollowup) {
      await expect(access.getByText("Unavailable", { exact: true })).toBeVisible();
      await expect(access.getByText("Last known location:", { exact: true })).toBeVisible();
    }
    const previousLastSeen = await identityLastSeen.getAttribute("datetime");
    await save("before-registered-network-location", width);

    await visit("/admin/users/user/qa-registered-0001/activity?range=all");
    await expect(access.getByText("Country", { exact: true })).toHaveCount(1);
    await expect(access.getByText(outdatedLabels)).toHaveCount(0);
    await expect(location).toContainText("Nigeria");
    const observedAt = await location.locator("time").getAttribute("datetime");
    const activityAt = await access.getByText("Recorded at", { exact: true }).locator("..").locator("time").getAttribute("datetime");
    assert.ok(Date.parse(observedAt) < Date.parse(activityAt), "Registered Activity must preserve the earlier location observation time");
    await expect(identityLastSeen).toHaveAttribute("datetime", previousLastSeen);
    await expect(access.getByRole("button", { name: "Reveal IP address", exact: true })).toHaveCount(0);
    await save("after-registered-network-location", width);

    await visit("/admin/users/user/qa-registered-0001/devices?range=all");
    const exactAccess = page.locator('[data-users-refresh-anchor="qa-device-2"]:visible');
    await expect(exactAccess.getByTitle("Approximate IP-based country").locator("time")).toHaveAttribute("datetime", observedAt);
    assert.equal((await page.content()).includes(registeredFixtureIp), false);
    const ipRoute = "**/api/admin/network-ip/account-session/qa-device-2?**";
    await page.route(ipRoute, route => route.fulfill({
      json: { data: { ipAddress: registeredFixtureIp } }, headers: { "Cache-Control": "private, no-store" },
    }));
    const sent = page.waitForRequest(ipRoute);
    await exactAccess.getByRole("button", { name: "Reveal IP address", exact: true }).click();
    const reveal = await sent;
    assert.equal(reveal.method(), "POST");
    assert.equal(new URL(reveal.url()).searchParams.get("observedAt"), observedAt);
    await expect(exactAccess.getByText(registeredFixtureIp, { exact: true })).toBeVisible();
    await exactAccess.getByRole("button", { name: "Hide IP address", exact: true }).click();
    await expect(exactAccess.getByText(registeredFixtureIp, { exact: true })).toHaveCount(0);
    await page.unroute(ipRoute);

    const account = page.getByTestId("online-user-row").filter({ has: page.getByRole("link", { name: "User ID: qa-registered-0001" }) });
    await visit("/before-online");
    await expect(account).toBeVisible();
    if (compareFollowup) {
      const rosterLocation = account.getByTestId("online-user-location");
      await expect(rosterLocation.getByText("Current location:", { exact: true })).toBeVisible();
      await expect(rosterLocation.getByText("Unavailable", { exact: true })).toBeVisible();
      await expect(rosterLocation.getByText("Last known:", { exact: true })).toBeVisible();
    }
    await save("before-online-network-location", width);

    await visit("/admin/users/online");
    const rosterLocation = account.getByTestId("online-user-location");
    await expect(rosterLocation).toHaveCount(1);
    await expect(rosterLocation.getByText(outdatedLabels)).toHaveCount(0);
    await expect(rosterLocation.getByText("Nigeria", { exact: true })).toBeVisible();
    await expect(rosterLocation.locator("time")).toHaveAttribute("datetime", observedAt);
    const lastSeen = await account.locator('td[data-label="Last seen"] time').getAttribute("datetime");
    assert.ok(Date.parse(observedAt) < Date.parse(lastSeen), "Online Users must preserve the distinct Last seen clock");
    await save("after-online-network-location", width);
  }
  console.log("Verified a single dated Country across synthetic Guest Activity, Registered Activity, and Online Users at desktop and mobile widths.");
} finally {
  await browser.close();
}
