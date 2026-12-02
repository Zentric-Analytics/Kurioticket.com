import assert from "node:assert/strict";
import test from "node:test";
import { componentBundle, withComponentBrowser } from "../../test-support/componentBrowser";

const bundle = () => componentBundle({ filters: "src/components/admin/ProviderHandoffFilters.tsx" });
const setup = `
  const React = require("react"), { createRoot } = require("react-dom/client");
  const { ProviderHandoffFilters } = require("filters");
  window.fixtureSubmissions = [];
  document.addEventListener("submit", event => {
    window.fixtureSubmissions.push(Object.fromEntries(new FormData(event.target)));
    event.preventDefault();
  });
  createRoot(document.getElementById("root")).render(React.createElement(ProviderHandoffFilters, {
    initial: { product: "", identity: "all", correlation: "", provider: "", environment: "staging" },
    scope: { userId: "user_123", visitorId: "", from: "", to: "" },
    range: "today",
    providerOptions: [{ value: "", label: "All providers" }, { value: "Example", label: "Example" }],
    now: "2026-12-02T16:00:00.000Z",
    timeZone: "America/Los_Angeles"
  }));
`;

test("Handoff correlation choices keep their query values and only apply on form submission", async () => {
  await withComponentBrowser(bundle(), setup, async page => {
    const correlation = page.getByRole("button", { name: /^Search link:/ });
    await correlation.waitFor();
    assert.equal(await correlation.getAttribute("aria-label"), "Search link: All correlations");
    assert.equal(await correlation.getAttribute("aria-expanded"), "false");
    assert.equal(await page.getByRole("listbox").count(), 0);
    assert.equal(await page.getByRole("tooltip").count(), 0);

    const apply = page.getByRole("button", { name: "Apply filters" });
    const select = async (field: string, option: string) => {
      await page.getByRole("button", { name: new RegExp(`^${field}:`) }).click();
      await page.getByRole("option", { name: option, exact: true }).click();
    };
    const submissions = () => page.evaluate(() => (window as Window & { fixtureSubmissions?: unknown[] }).fixtureSubmissions);
    await apply.click();
    await correlation.click();
    assert.deepEqual(await page.getByRole("option").allTextContents(), [
      "All correlations", "Linked to search", "Unlinked to search",
    ]);
    assert.equal(await page.getByRole("tooltip").count(), 0);
    await page.getByRole("option", { name: "Linked to search", exact: true }).click();
    assert.deepEqual(await submissions(), [{ environment: "staging", userId: "user_123", range: "today", identity: "all" }]);
    await apply.click();

    await select("Date range", "Last 7 days");
    await select("Provider", "Example");
    await select("Product", "Hotels");
    await select("Identity", "Guest");
    await select("Search link", "Unlinked to search");
    await apply.click();
    assert.deepEqual(await submissions(), [
      { environment: "staging", userId: "user_123", range: "today", identity: "all" },
      { environment: "staging", userId: "user_123", range: "today", identity: "all", correlation: "exact" },
      { environment: "staging", range: "7d", provider: "Example", product: "HOTEL", identity: "guest", correlation: "unavailable" },
    ]);
  });
});

test("Handoff correlation help opens on hover and keyboard focus and dismisses without opening the dropdown", async () => {
  await withComponentBrowser(bundle(), setup, async page => {
    const correlation = page.getByRole("button", { name: "Search link: All correlations" });
    const info = page.getByRole("button", { name: "Search correlation information" });
    const help = page.getByRole("tooltip");
    await info.waitFor();
    assert.equal(await help.count(), 0);

    await info.hover();
    await help.waitFor();
    assert.equal(await correlation.getAttribute("aria-expanded"), "false");
    assert.deepEqual(await help.locator("p").allTextContents(), [
      "Search correlation",
      "All correlations — Shows all recorded provider handoffs, whether linked or unlinked.",
      "Linked to search — Handoffs with a verified connection to the original search that generated them.",
      "Unlinked to search — Recorded handoffs whose connection to the original search could not be verified.",
    ]);
    await help.hover();
    assert.equal(await help.isVisible(), true);
    await correlation.hover();
    await help.waitFor({ state: "hidden" });

    await info.click();
    await help.waitFor();
    await correlation.hover();
    await help.waitFor({ state: "hidden" });

    await correlation.focus();
    await page.keyboard.press("Tab");
    await help.waitFor();
    assert.equal(await info.getAttribute("aria-describedby"), await help.getAttribute("id"));
    await page.keyboard.press("Escape");
    await help.waitFor({ state: "hidden" });
    assert.equal(await info.evaluate(element => element === document.activeElement), true);
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await help.waitFor();
    await page.keyboard.press("Tab");
    await help.waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("button", { name: "Apply filters" }).evaluate(element => element === document.activeElement), true);
  });
});

test("Touch taps intentionally toggle Handoff correlation help and an outside tap dismisses it", async () => {
  await withComponentBrowser(bundle(), setup, async page => {
    const client = await page.context().newCDPSession(page);
    await client.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    const info = page.getByRole("button", { name: "Search correlation information" });
    const help = page.getByRole("tooltip");
    const tap = async (locator: typeof info) => {
      await locator.waitFor();
      const box = await locator.boundingBox();
      assert.ok(box);
      await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      ] });
      await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    await info.waitFor();
    assert.equal(await help.count(), 0);
    await tap(info);
    await help.waitFor();
    assert.equal(await page.getByRole("listbox").count(), 0);
    await tap(info);
    await help.waitFor({ state: "hidden" });
    await tap(info);
    await help.waitFor();
    await tap(page.getByRole("heading", { name: "Provider Handoffs" }));
    await help.waitFor({ state: "hidden" });
  }, 390);
});
