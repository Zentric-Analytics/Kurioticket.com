import assert from "node:assert/strict";
import test from "node:test";
import { componentBundle, withComponentBrowser } from "@/test-support/componentBrowser";

for (const width of [390, 1280]) {
  test("mounted Flight handoff uses an exact renewed grant after the original browser proof expires at " + width + "px", async () => {
    const bundle = componentBundle({
      provider: "src/components/auth/OperationalHandoffProvider.tsx",
      flight: "src/lib/flights/flightDetailsContract.ts",
    }, { "next-auth/react": 'exports.useSession = () => ({status:"unauthenticated", data:null});' });
    await withComponentBrowser(bundle, `
      const React = require("react");
      const {OperationalHandoffProvider, useOperationalHandoff} = require("provider");
      const {flightDetailsAuthorizedResultIds, flightDetailsHandoffReference} = require("flight");
      const start = 1800000000000;
      let clock = start;
      Date.now = () => clock;
      window.setElapsed = minutes => { clock = start + minutes * 60000; };
      window.references = [];
      const legacy = "L".repeat(43);
      const grant = (expiresAt, letter) => ({
        resultHandoffAuthorization: "v2." + expiresAt + "." + letter.repeat(43),
        resultHandoffAuthorizationExpiresAt: expiresAt,
      });
      function Tester({mountKey}) {
        const operational = useOperationalHandoff();
        function search() {
          operational.captureProof()("flight", [{id:"original"}], {
            correlationProof: legacy, correlationProofExpiresAt: start + 60 * 60000, ...grant(start + 30 * 60000, "A"),
          });
        }
        function refresh(parent, id, letter) {
          const proof = operational.prepare("flight", parent)().resultHandoffAuthorization;
          if (!proof) throw new Error("The exact parent grant is missing.");
          const details = {
            ...grant(clock + 30 * 60000, letter),
            resultHandoffAuthorizationResultIds: [id, "unrelated"],
            fareChoices: [{offer:{id}, deals:[]}],
          };
          operational.captureProof()("flight", flightDetailsAuthorizedResultIds(details).map(id => ({id})), details);
        }
        function select(id) {
          window.references.push(flightDetailsHandoffReference(
            operational.prepareLegacy("flight", "original")(),
            operational.prepare("flight", id)(),
          ));
        }
        return React.createElement("div", {"data-fixture-mount":mountKey},
          React.createElement("button", {onClick:search}, "Search"),
          React.createElement("button", {onClick:() => refresh("original", "first", "B")}, "First refresh"),
          React.createElement("button", {onClick:() => refresh("first", "second", "C")}, "Second refresh"),
          React.createElement("button", {onClick:() => select("first")}, "First refreshed deal"),
          React.createElement("button", {onClick:() => select("second")}, "Second refreshed deal"),
          React.createElement("button", {onClick:() => select("unrelated")}, "Rate without a new grant"));
      }
      const root = require("react-dom/client").createRoot(document.getElementById("root"));
      window.remount = key => root.render(React.createElement(OperationalHandoffProvider, {key}, React.createElement(Tester, {mountKey:key})));
      window.remount(1);
    `, async page => {
      type FixtureWindow = Window & {
        setElapsed: (minutes: number) => void;
        remount: (key: number) => void;
        references: Array<Record<string, string>>;
      };
      const start = 1_800_000_000_000;
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await page.evaluate(() => (window as unknown as FixtureWindow).setElapsed(29));
      await page.getByRole("button", { name: "First refresh", exact: true }).click();
      await page.evaluate(() => {
        const fixture = window as unknown as FixtureWindow;
        fixture.setElapsed(31);
        fixture.remount(2);
      });
      await page.locator('[data-fixture-mount="2"]').waitFor();
      await page.getByRole("button", { name: "First refreshed deal", exact: true }).click();
      await page.getByRole("button", { name: "Rate without a new grant", exact: true }).click();
      await page.evaluate(() => (window as unknown as FixtureWindow).setElapsed(58));
      await page.getByRole("button", { name: "Second refresh", exact: true }).click();
      await page.evaluate(() => (window as unknown as FixtureWindow).setElapsed(61));
      await page.getByRole("button", { name: "Second refreshed deal", exact: true }).click();
      await page.getByRole("button", { name: "Rate without a new grant", exact: true }).click();
      const observed = await page.evaluate(() => (window as unknown as FixtureWindow).references);
      assert.deepEqual(observed, [
        { resultHandoffAuthorization: "v2." + (start + 59 * 60_000) + "." + "B".repeat(43) },
        { correlationProof: "L".repeat(43) },
        { resultHandoffAuthorization: "v2." + (start + 88 * 60_000) + "." + "C".repeat(43) },
        {},
      ]);
    }, width);
  });
}
