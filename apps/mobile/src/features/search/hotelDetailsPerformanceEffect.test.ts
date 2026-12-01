import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { createNativeHotelPerformance } from "../../../../../src/shared/search/nativeHotelPerformance";

test("actual details effect does not refetch on diagnostic-only changes, but retains criteria cleanup", async () => {
  const source = readFileSync(new URL("./HotelDetailsScreen.tsx", import.meta.url), "utf8");
  const ast = ts.createSourceFile("HotelDetailsScreen.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let effect: ts.CallExpression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === "useEffect" && node.getText(ast).includes(".hotelDetails(")) effect = node;
    ts.forEachChild(node, visit);
  };
  visit(ast); assert.ok(effect);
  const start = source.indexOf("const diagnosticRequestIdRef =");
  assert.ok(start > 0 && start < effect.getStart(ast));
  const executable = source.slice(start, effect.parent.end);
  const calls: Array<{ input: unknown; signal: AbortSignal; diagnosticRequestId: string }> = [];
  let currentRef: { current: unknown } | undefined;
  let previousDependencies: unknown[] | undefined;
  let cleanup: (() => void) | undefined;
  const context: Record<string, unknown> = {
    journeyRequestId: "e920ef92-db0f-4959-9262-1657fd404d23", enrichmentKey: "criteria-1", result: { id: "hotel-1" },
    destination: "test-destination", checkIn: "2026-12-25", checkOut: "2026-12-29", guestCount: 2, roomCount: 1,
    AbortController, setDetailsState: () => {},
    useRef: (value: unknown) => currentRef ??= { current: value },
    useEffect: (callback: () => () => void, dependencies: unknown[]) => {
      if (previousDependencies && dependencies.every((value, index) => Object.is(value, previousDependencies![index]))) return;
      cleanup?.(); previousDependencies = dependencies; cleanup = callback();
    },
    nativeHotelPerformance: () => createNativeHotelPerformance(undefined, { platform: "android", apiBaseUrl: "", operation: "details" }),
    travelApi: { hotelDetails: async (input: unknown, options: { signal: AbortSignal; diagnosticRequestId: string }) => {
      calls.push({ input, ...options }); return { hotel: { id: "hotel-1" } };
    } },
  };
  const render = () => runInNewContext(`(function () { ${executable} })()`, context);
  render(); assert.equal(calls.length, 1);
  context.journeyRequestId = "e4cd32c7-fa37-4e07-85e4-ca4f2ac83e5e";
  render(); assert.equal(calls.length, 1); assert.equal(calls[0].signal.aborted, false);
  context.enrichmentKey = "criteria-2"; context.guestCount = 3;
  render(); assert.equal(calls.length, 2); assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls[1].diagnosticRequestId, context.journeyRequestId);
  cleanup?.(); assert.equal(calls[1].signal.aborted, true);
  await Promise.resolve();
});
