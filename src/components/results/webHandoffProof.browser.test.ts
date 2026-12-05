import assert from "node:assert/strict";
import test from "node:test";
import { expect } from "@playwright/test";
import { componentBundle, withComponentBrowser } from "@/test-support/componentBrowser";

for (const width of [390, 1280]) {
  test(`browser provider actions keep the restored operational proof across consent changes at ${width}px`, async () => {
    const bundle = componentBundle({
      provider: "src/components/auth/OperationalHandoffProvider.tsx",
      "@/lib/analyticsConsentClient": "src/lib/analyticsConsentClient.ts",
      "@/lib/operationalHandoffProofClient": "src/lib/operationalHandoffProofClient.ts",
      tracking: "src/lib/cars/carHandoffTracking.ts",
    }, { "next-auth/react": 'exports.useSession = () => ({status:"unauthenticated", data:null});' });
    await withComponentBrowser(bundle, `
      const React = require("react");
      const {OperationalHandoffProvider, useOperationalHandoff} = require("provider");
      const {recordCarHandoffClick} = require("tracking");
      const {clearBrowserHandoffProofs} = require("@/lib/operationalHandoffProofClient");
      window.clearProofs = clearBrowserHandoffProofs;
      const {analyticsConsentStorageKey, setBrowserAnalyticsAccount, setBrowserAnalyticsConfirmation} = require("@/lib/analyticsConsentClient");
      window.receipts = [];
      let receiptNumber = 0;
      Object.defineProperty(crypto, "randomUUID", { value: () => "7ac49630-091c-41b2-81cc-" + String(++receiptNumber).padStart(12, "0") });
      Object.defineProperty(navigator, "sendBeacon", { value: (url, blob) => {
        blob.text().then(text => window.receipts.push({url, payload: JSON.parse(text)}));
        return true;
      }});
      window.fetch = async (url, options) => {
        const confirmation = options.headers["x-kt-analytics-context"];
        window.receipts.push({url, payload: JSON.parse(options.body), confirmation, protocol: options.headers["x-kt-result-handoff-protocol"]});
        return new Response(null, {status: confirmation ? 204 : 410});
      };
      function SearchAndHandoff() {
        const operational = useOperationalHandoff();
        const search = () => {
          const expiresAt = Date.now() + 60000;
          window.carAuthorization = "v2." + expiresAt + "." + "B".repeat(43);
          operational.captureProof()("car", [{id:"original"}], {
            correlationProof:"A".repeat(43), correlationProofExpiresAt: expiresAt,
            resultHandoffAuthorization: window.carAuthorization, resultHandoffAuthorizationExpiresAt: expiresAt,
          });
        };
        const quote = () => recordCarHandoffClick("original", "alternate-rate", "car-details", null,
          operational.prepare("car", "original")());
        return React.createElement(React.Fragment, null,
          React.createElement("button", {onClick:search}, "Search"),
          React.createElement("a", {href:"#provider", onClick:quote}, "Continue"));
      }
      const root = require("react-dom/client").createRoot(document.getElementById("root"));
      window.renderRoute = version => root.render(React.createElement(OperationalHandoffProvider, {key:version}, React.createElement(SearchAndHandoff)));
      window.setAnalytics = enabled => {
        localStorage.setItem(analyticsConsentStorageKey, enabled ? "granted" : "declined");
        setBrowserAnalyticsAccount("guest");
        setBrowserAnalyticsConfirmation("guest", enabled, "b".repeat(64));
      };
      window.renderRoute(1);
    `, async page => {
      const receipts = () => page.evaluate(() => (window as unknown as {
        receipts: Array<{ url: string; payload: Record<string, string>; confirmation?: string; protocol?: string }>;
      }).receipts);
      await page.getByRole("button", { name: "Search" }).click();
      await page.evaluate(() => (window as unknown as { renderRoute: (version: number) => void }).renderRoute(2));
      await page.getByRole("link", { name: "Continue" }).click();
      await expect(page).toHaveURL(/#provider$/);
      await expect.poll(async () => (await receipts()).length).toBe(1);
      for (const enabled of [true, false, true]) {
        await page.evaluate(value => (window as unknown as { setAnalytics: (value: boolean) => void }).setAnalytics(value), enabled);
        await page.getByRole("link", { name: "Continue" }).click();
      }
      await expect.poll(async () => (await receipts()).length).toBe(4);
      const observed = await receipts();
      assert.equal(new Set(observed.map(({ payload }) => payload.handoffId)).size, 4);
      const authorization = await page.evaluate(() => (window as unknown as { carAuthorization: string }).carAuthorization);
      assert.deepEqual(observed.map(({ url, payload, confirmation, protocol }) => [url, payload.resultId, payload.offerId,
        payload.correlationProof, payload.resultHandoffAuthorization, Boolean(confirmation), protocol]),
        [false, true, false, true].map(enabled => ["/api/cars/handoff", "original", "alternate-rate", undefined, authorization, enabled, "v2"]));

      await page.evaluate(() => (window as unknown as { clearProofs: () => void }).clearProofs());
      await page.getByRole("link", { name: "Continue" }).click();
      await expect.poll(async () => (await receipts()).length).toBe(5);
      assert.equal((await receipts())[4].payload.resultHandoffAuthorization, undefined);
      assert.equal((await receipts())[4].payload.correlationProof, undefined);
    }, width);
  });
}
