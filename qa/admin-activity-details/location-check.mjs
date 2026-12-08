import assert from "node:assert/strict";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

const base = process.env.ADMIN_ACTIVITY_QA_URL;
const output = process.env.ADMIN_ACTIVITY_QA_OUTPUT;
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox"],
  executablePath: process.env.ADMIN_ACTIVITY_QA_CHROMIUM,
});
try {
  const page = await browser.newPage();
  const access = page.getByRole("region", { name: "Latest device and access" });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base + "/before?kind=network-location", { timeout: 120_000 });
    await expect(access).toContainText("Nigeria");
    await expect(access).not.toContainText("Lagos State");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.screenshot({ path: path.join(output, `before-network-location-${width}.png`), fullPage: true, caret: "initial" });

    await page.goto(base + "/admin/users/guest/42345678-1234-4123-8123-123456789abc/activity?range=all", { timeout: 120_000 });
    const location = access.getByTitle("Approximate IP-based location");
    await expect(location).toContainText("Lagos, Lagos State, Nigeria");
    await expect(location.locator("time")).toHaveAttribute("datetime", "2026-10-22T17:51:00.000Z");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.screenshot({ path: path.join(output, `after-network-location-${width}.png`), fullPage: true, caret: "initial" });
  }
  console.log("Verified synthetic guest location on baseline and candidate Activity routes at desktop and mobile widths.");
} finally {
  await browser.close();
}
