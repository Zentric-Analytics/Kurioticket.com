import { expect, test } from "@playwright/test";

test("cookie preferences stay anchored, preserve refusal and never replay the banner on save", async ({ page }) => {
  // Isolate the UI without creating real consented identities on staging.
  await page.route("**/api/identity/visitor", async route => {
    const method = route.request().method();
    if (method !== "GET") await new Promise(resolve => setTimeout(resolve, 700));
    await route.fulfill({ json: { analyticsTracking: method === "POST" ? "enabled" : "disabled" } });
  });
  await page.route("**/api/identity/presence", route => route.fulfill({ json: {} }));
  await page.goto("/");
  const banner = page.locator("[data-cookie-consent-banner]");
  const preferences = page.locator("[data-cookie-consent-preferences]");
  await expect(banner).toBeVisible();
  await expect(banner.getByRole("button", { name: "Essential only" })).toHaveCount(0);
  await expect(banner.getByRole("button", { name: "Decline optional" })).toHaveCount(0);
  await expect(banner.getByText("Continue without optional cookies", { exact: true })).toHaveCount(0);
  await expect(banner.getByRole("button")).toHaveCount(2);
  await expect(banner.getByRole("link")).toHaveCount(0);
  await expect(banner.getByRole("button", { name: "Cookie preferences", exact: true })).toBeVisible();
  await expect(banner.getByRole("button", { name: "Accept all", exact: true })).toBeVisible();
  await expect(banner.locator("[data-cookie-consent-actions]").getByRole("button")).toHaveCount(2);
  await expect(banner.getByRole("button", { name: "Reject optional" })).toHaveCount(0);
  await expect(banner.getByRole("link", { name: "Learn about our use of cookies" })).toHaveCount(0);
  const bounds = await banner.boundingBox();
  expect(bounds).not.toBeNull();
  const initialScroll = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
  const viewport = page.viewportSize()!;
  const mobile = viewport.width < 640;
  expect(bounds!.y + bounds!.height).toBeCloseTo(viewport.height, 0);

  for (let cycle = 0; cycle < 3; cycle += 1) {
    await banner.getByRole("button", { name: "Cookie preferences", exact: true }).click();
    await expect(preferences).toBeVisible();
    await expect(preferences.getByText("Manage your preferences")).toBeVisible();
    await expect(preferences.getByRole("button", { name: "Reject optional" })).toHaveCount(0);
    await expect(preferences.getByRole("link")).toHaveCount(1);
    await expect(preferences.getByRole("link", { name: "Cookie policy", exact: true })).toHaveAttribute("href", "/legal/cookie-policy?view=consent");
    const samples = await preferences.evaluate(async panel => {
      const frames: { top: number; bottom: number; left: number; right: number; scrollWidth: number; width: number }[] = [];
      for (let i = 0; i < 24; i++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const rect = panel.getBoundingClientRect();
        frames.push({ top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, scrollWidth: document.documentElement.scrollWidth, width: innerWidth });
      }
      return frames;
    });
    const last = samples[samples.length - 1];
    for (const frame of samples) {
      expect(Math.abs(frame.top - last.top)).toBeLessThanOrEqual(12);
      expect(frame.left).toBeGreaterThanOrEqual(-1);
      expect(frame.right).toBeLessThanOrEqual(viewport.width + 1);
      expect(frame.scrollWidth).toBeLessThanOrEqual(frame.width + 1);
    }
    if (mobile) expect(last.bottom).toBeCloseTo(viewport.height, 0);
    else expect((last.top + last.bottom) / 2).toBeCloseTo(viewport.height / 2, 0);

    await expect(preferences.getByText("Performance cookies", { exact: true })).toBeVisible();
    await expect(preferences.getByText("Marketing cookies", { exact: true })).toBeVisible();
    await expect(preferences.getByText("Not available", { exact: true })).toHaveCount(2);
    await expect(preferences.getByRole("switch", { name: "Marketing cookies" })).toHaveCount(0);
    await expect(preferences.getByRole("button", { name: "Essential only" })).toHaveCount(0);
    await expect(preferences.getByRole("switch", { name: "Performance cookies" })).toHaveCount(0);
    const analytics = preferences.getByRole("switch", { name: "Analytics cookies" });
    await expect(analytics).toHaveAttribute("aria-checked", "true");
    await expect(preferences.getByRole("button", { name: "Allow analytics" })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("kurioticket:analytics-consent:v1"))).toBeNull();
    await analytics.click();
    await expect(analytics).toHaveAttribute("aria-checked", "false");
    await preferences.getByRole("button", { name: /Essential cookies/ }).click();
    await preferences.getByRole("button", { name: /Analytics cookies/ }).click();
    await preferences.getByRole("button", { name: /Marketing cookies/ }).click();
    await expect(preferences.locator("#cookie-marketing-description")).toBeVisible();
    await expect(preferences.getByRole("button", { name: "Save preferences" })).toBeVisible();
    await preferences.getByRole("button", { name: "Close cookie preferences" }).click();
    await expect(preferences).toBeHidden();
    await expect(banner).toBeVisible();
    const restored = await banner.boundingBox();
    expect(restored!.y).toBeCloseTo(bounds!.y, 0);
  }
  await banner.getByRole("button", { name: "Cookie preferences", exact: true }).click();
  await expect(preferences.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  await preferences.getByRole("switch").click();
  await expect(preferences.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  await preferences.getByRole("button", { name: "Save preferences" }).click();
  await expect(preferences).toBeHidden();
  await expect(banner).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("kurioticket:analytics-consent:v1"))).toBe("declined");
  await expect(page.getByRole("region", { name: "Cookie preferences status" })).toBeHidden();
  expect(await page.evaluate(() => ({ x: scrollX, y: scrollY }))).toEqual(initialScroll);

  await page.reload();
  await expect(page.getByRole("button", { name: "Cookie preferences", exact: true })).toBeVisible();
  await expect(banner).toHaveCount(0);
  await page.getByRole("button", { name: "Cookie preferences", exact: true }).click();
  await expect(preferences.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  await preferences.getByRole("button", { name: "Close cookie preferences" }).click();
  await expect(preferences).toBeHidden();
  await expect(banner).toHaveCount(0);
});


test("preferences allow refusal without granting analytics consent", async ({ page }) => {
  const methods: string[] = [];
  await page.route("**/api/identity/visitor", async route => {
    methods.push(route.request().method());
    await route.fulfill({ json: { analyticsTracking: "disabled" } });
  });
  await page.route("**/api/identity/presence", route => route.fulfill({ json: {} }));
  await page.goto("/");
  const banner = page.locator("[data-cookie-consent-banner]");
  await banner.getByRole("button", { name: "Cookie preferences", exact: true }).click();
  const preferences = page.locator("[data-cookie-consent-preferences]");
  const analytics = preferences.getByRole("switch", { name: "Analytics cookies" });
  await expect(analytics).toHaveAttribute("aria-checked", "true");
  await analytics.click();
  await expect(analytics).toHaveAttribute("aria-checked", "false");
  await preferences.getByRole("button", { name: "Save preferences", exact: true }).click();
  await expect(banner).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("kurioticket:analytics-consent:v1"))).toBe("declined");
  await expect(page.getByRole("region", { name: "Cookie preferences status" })).toBeHidden();
  expect(methods).not.toContain("POST");
  await page.reload();
  await expect(page.getByRole("button", { name: "Cookie preferences", exact: true })).toBeVisible();
  await expect(banner).toHaveCount(0);
});


test("opening Cookie policy leaves the pending choice unchanged", async ({ page, context }) => {
  const writes: string[] = [];
  await context.route("**/api/identity/visitor", route => {
    if (route.request().method() !== "GET") writes.push(route.request().method());
    return route.fulfill({ json: { analyticsTracking: "disabled" } });
  });
  await page.goto("/");
  const banner = page.locator("[data-cookie-consent-banner]");
  await banner.getByRole("button", { name: "Cookie preferences", exact: true }).click();
  const preferences = page.locator("[data-cookie-consent-preferences]");
  const analytics = preferences.getByRole("switch", { name: "Analytics cookies" });
  await expect(analytics).toHaveAttribute("aria-checked", "true");
  await analytics.click();
  await expect(analytics).toHaveAttribute("aria-checked", "false");
  const [policy] = await Promise.all([
    page.waitForEvent("popup"),
    preferences.getByRole("link", { name: "Cookie policy", exact: true }).click(),
  ]);
  await expect(policy).toHaveURL(/\/legal\/cookie-policy\?view=consent$/);
  await expect(policy.getByRole("heading", { name: "Cookie Policy", exact: true })).toBeVisible();
  await expect(policy.locator("[data-cookie-consent-banner]")).toHaveCount(0);
  await policy.close();
  await expect(preferences).toBeVisible();
  await expect(analytics).toHaveAttribute("aria-checked", "false");
  expect(await page.evaluate(() => localStorage.getItem("kurioticket:analytics-consent:v1"))).toBeNull();
  expect(writes).toEqual([]);
});


test("saved registered cookie preference does not reopen on a failed read or reload", async ({ page }) => {
  const accountId = "qa-returning-account";
  let unavailable = false;
  let reads = 0;
  let writes = 0;
  await page.route("**/api/auth/session", route => route.fulfill({ json: {
    expires: new Date(Date.now() + 3600000).toISOString(),
    user: { id: accountId, status: "ACTIVE", emailVerified: true, twoFactorEnabled: false, accountSessionId: "qa-session" },
  } }));
  await page.route("**/api/identity/account-consent", route => {
    if (route.request().method() === "PUT") writes++;
    else reads++;
    return unavailable
      ? route.fulfill({ status: 503, json: { error: "Consent preference unavailable." } })
      : route.fulfill({ json: { accountId, choice: "declined", revision: 1, updatedAt: "2026-12-05T00:00:00.000Z", everGranted: false } });
  });
  await page.route("**/api/identity/visitor", route => route.fulfill({ json: { analyticsTracking: "disabled" } }));
  await page.route("**/api/identity/presence", route => route.fulfill({ json: {} }));
  await page.goto("/");
  const banner = page.locator("[data-cookie-consent-banner]");
  const preferences = page.locator("[data-cookie-consent-preferences]");
  await expect.poll(() => reads).toBeGreaterThan(0);
  const openSettings = async () => {
    await page.getByRole("button", { name: "Cookie preferences", exact: true }).click();
    await expect(preferences).toBeVisible();
  };
  const closeSettings = async () => {
    await preferences.getByRole("button", { name: "Close cookie preferences" }).click();
    await expect(preferences).toBeHidden();
  };
  const analytics = preferences.getByRole("switch", { name: "Analytics cookies" });
  const retry = preferences.getByRole("button", { name: "Retry", exact: true });
  const expectUnavailable = async (lastChoiceKnown: boolean) => {
    await expect(preferences).toBeVisible();
    await expect(preferences.getByText("We could not load your saved preferences. Please retry.")).toBeVisible();
    await expect(preferences.getByText(lastChoiceKnown ? "Last verified choice: Analytics off." : "No verified choice is available.")).toBeVisible();
    await expect(analytics).toHaveAttribute("aria-checked", "false");
    await expect(analytics).toBeDisabled();
    await expect(preferences.getByRole("button", { name: "Accept all", exact: true })).toBeDisabled();
    await expect(preferences.getByRole("button", { name: "Save preferences", exact: true })).toBeDisabled();
    await expect(preferences.getByRole("button", { name: "Close cookie preferences" })).toBeEnabled();
    await expect(preferences.getByRole("link", { name: "Cookie policy", exact: true })).toBeVisible();
    await expect(retry).toBeEnabled();
    await expect(banner).toHaveCount(0);
  };

  // Confirm a successful read, then lose connectivity with settings already open.
  await expect(banner).toHaveCount(0);
  await openSettings();
  await expect(analytics).toBeEnabled();
  await expect(analytics).toHaveAttribute("aria-checked", "false");
  unavailable = true;
  const before = reads;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expectUnavailable(true);

  // Closing and reopening the panel during the outage must also work.
  await closeSettings();
  await expect(banner).toHaveCount(0);
  await openSettings();
  await expectUnavailable(true);
  const beforeRetry = reads;
  await retry.click();
  await expect.poll(() => reads).toBeGreaterThan(beforeRetry);
  await expectUnavailable(true);
  expect(writes).toBe(0);

  // Recover through the manual Retry action without making a new decision.
  unavailable = false;
  await retry.click();
  await expect(analytics).toBeEnabled();
  await expect(analytics).toHaveAttribute("aria-checked", "false");
  await expect(retry).toHaveCount(0);
  await expect(banner).toHaveCount(0);
  await closeSettings();

  // A full reload during an outage has no last verified in-memory preference.
  // Do not imply that an unknown state is a refusal or show an automatic banner.
  unavailable = true;
  const beforeReload = reads;
  await page.reload();
  await expect.poll(() => reads).toBeGreaterThan(beforeReload);
  await expect(banner).toHaveCount(0);
  await openSettings();
  await expectUnavailable(false);
  unavailable = false;
  await retry.click();
  await expect(analytics).toBeEnabled();
  await expect(analytics).toHaveAttribute("aria-checked", "false");
  await expect(banner).toHaveCount(0);
  expect(writes).toBe(0);
});

test("a saved guest choice survives reload and a new tab without another prompt", async ({ page, context }) => {
  await context.route("**/api/auth/session", route => route.fulfill({ json: {} }));
  await context.route("**/api/identity/visitor", route => route.fulfill({ json: {
    analyticsTracking: "enabled", confirmation: { accountKey: "guest", proof: "d".repeat(64) },
  } }));
  await context.route("**/api/identity/presence", route => route.fulfill({ json: {} }));
  await context.route("**/api/identity/guest-consent", route => route.fulfill({ json: {} }));
  await page.addInitScript(() => localStorage.setItem("kurioticket:analytics-consent:v1", "granted"));
  await page.goto("/");
  await expect(page.locator("[data-cookie-consent-banner]")).toHaveCount(0);
  await page.reload();
  const tab = await context.newPage();
  await tab.goto("/");
  await tab.evaluate(() => window.dispatchEvent(new Event("kurioticket:open-privacy-settings")));
  await expect(tab.locator("[data-cookie-consent-preferences]")).toBeVisible();
  await expect(tab.locator("[data-cookie-consent-banner]")).toHaveCount(0);
  await expect(tab.getByRole("switch", { name: "Analytics cookies" })).toHaveAttribute("aria-checked", "true");
  await tab.close();
});
