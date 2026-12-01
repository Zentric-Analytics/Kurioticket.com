import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import * as model from "./hotelFilters";
import type { useHotelFilterState as Hook } from "./useHotelFilterState";

const rootRequire = createRequire(path.resolve("../../package.json"));
const React = rootRequire("react") as typeof import("react");
const { createRoot } = rootRequire("react-dom/client") as typeof import("react-dom/client");
const { flushSync } = rootRequire("react-dom") as typeof import("react-dom");
const { JSDOM } = rootRequire("jsdom") as typeof import("jsdom");

async function mounted(run: (value: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  const value = await fixture(); try { await run(value); } finally { await value.dispose(); }
}
async function fixture() {
  const dom = new JSDOM("<main></main>");
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const exported: Record<string, unknown> = {};
  runInNewContext(ts.transpileModule(readFileSync("src/features/search/useHotelFilterState.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: exported, require(name: string) { if (name === "react") return React; if (name === "./hotelFilters") return model; assert.fail(name); } });
  const useFilters = exported.useHotelFilterState as typeof Hook;
  let generation: object = {}, latest: ReturnType<typeof Hook>, close!: () => void;
  const root = createRoot(dom.window.document.querySelector("main")!);
  function Component() {
    latest = useFilters(generation); const [open, setOpen] = React.useState(true); close = () => setOpen(false);
    return React.createElement("span", { "data-open": open }, JSON.stringify(latest.filters));
  }
  const view = () => React.createElement(React.StrictMode, null, React.createElement(Component));
  await React.act(async () => root.render(view()));
  return {
    value: () => latest!,
    async seed() { await React.act(async () => latest!.setFilters({ ...model.emptyHotelFilters(), minimumPrice: 100 })); },
    async race() {
      await React.act(async () => {
        React.startTransition(() => latest!.setOwnedFilters(current => ({ ...current, minimumPrice: 999, facilities: ["pool"] })));
        generation = {}; flushSync(() => root.render(view()));
      });
    },
    async applyAndClose() {
      await React.act(async () => {
        React.startTransition(() => latest!.setOwnedFilters(current => ({ ...current, facilities: ["pool"] })));
        flushSync(close);
      });
    },
    async replace() { generation = {}; await React.act(async () => root.render(view())); },
    async invoke(callback: () => void) { await React.act(async () => callback()); },
    async dispose() {
      await React.act(async () => root.unmount()); dom.window.close();
      for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
    },
  };
}

test("real transition rebase cannot apply an old facet/price draft across an urgent generation change", async () => mounted(async value => {
  await value.seed(); await value.race();
  assert.equal(value.value().filters.minimumPrice, 100); assert.equal(value.value().filters.facilities.length, 0);
}));

test("normal same-generation Apply survives urgent sheet dismissal", async () => mounted(async value => {
  await value.seed(); await value.applyAndClose();
  assert.equal(value.value().filters.minimumPrice, 100); assert.deepEqual(Array.from(value.value().filters.facilities), ["pool"]);
  await value.replace(); assert.deepEqual(Array.from(value.value().filters.facilities), ["pool"], "committed selections survive the next inventory generation");
}));

test("delayed old setter is ignored while current Clear and committed criteria survive generation changes", async () => mounted(async value => {
  await value.seed(); const old = value.value().setOwnedFilters;
  await value.replace(); await value.invoke(() => old(current => ({ ...current, maximumPrice: 999 })));
  assert.equal(value.value().filters.maximumPrice, null); assert.equal(value.value().filters.minimumPrice, 100);
  await value.invoke(() => value.value().setFilters(model.emptyHotelFilters())); assert.deepEqual(value.value().filters, model.emptyHotelFilters());
}));
