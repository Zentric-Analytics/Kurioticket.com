import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { JourneyObservedResult } from "../../../../../src/lib/search-journey";
import type { FlightResult } from "../../api/travelApi";
import { JourneyEventCoordinator, type JourneyEvent } from "../privacy/journeyEventCoordinator";
import { buildFlightDetailParams } from "./flightDetailNavigation";
import { createResultDetailsNavigation, type ResultDetailsRoute } from "./resultDetailsNavigation";

const compiled = ts.transpileModule(readFileSync(new URL("./useFlightDetailsNavigation.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const requestId = "d4a79161-1009-4351-8c83-0ad18fa6eabd";
const flight = { id: "opaque-flight-1" } as FlightResult;
const cardQuote: JourneyObservedResult = {
  label: "Fixture Airline", provider: "Fixture Provider", amount: 125, currency: "USD", priceBasis: "total",
};
const turn = () => new Promise<void>(resolve => setImmediate(resolve));

type Open = (buildParams: () => Record<string, string>, activity: {
  requestId?: string;
  offerId: string;
  provider?: string;
  observedResult?: JourneyObservedResult;
}) => void;

function fixture({ startWithoutReference = false, retryFirst = false } = {}) {
  let context: number | null = 1;
  let epoch = 1;
  let sequence = 0;
  const sent: JourneyEvent[] = [];
  const retries: Array<() => void> = [];
  const source = { key: "flight-results-1", name: "flight-results" };
  let current: ResultDetailsRoute = source;
  let dispatchOutcome: "accepted" | "ignored" | "failed" = "accepted";
  const openings: Array<{ params: Record<string, string>; destination: ResultDetailsRoute }> = [];
  const listeners = new Set<(route: ResultDetailsRoute) => void>();
  function publish(route: ResultDetailsRoute) {
    current = route;
    for (const listener of [...listeners]) listener(route);
  }
  const journey = new JourneyEventCoordinator({
    context: () => context, referenceEpoch: () => epoch,
    createId: () => `aab93f7a-fffb-4a52-959f-${String(++sequence).padStart(12, "0")}`,
    send: async event => {
      sent.push(event);
      return retryFirst && sent.length === 1 ? { accepted: false, retryable: true } : { accepted: true };
    },
    schedule: callback => { retries.push(callback); return () => undefined; },
  });
  const remember = () => journey.rememberSearch(requestId, journey.captureContext());
  if (!startWithoutReference) remember();

  const imports: Record<string, unknown> = {
    react: { useCallback: (callback: Open) => callback },
    "../privacy/journeyEvents": { journeyEvents: journey },
    "./useResultDetailsNavigation": {
      useResultDetailsNavigation(routeName: string, markerParam: string, resultParam: string) {
        assert.deepEqual([routeName, markerParam, resultParam], ["flight-details", "flightDetailsOpeningId", "id"]);
        return createResultDetailsNavigation({
          isFocused: () => current === source,
          currentRoute: () => current,
          listen: listener => {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
          },
          push: (params, sourceKey) => {
            assert.equal(sourceKey, source.key);
            const destination = {
              key: `flight-details-${openings.length + 1}`, name: routeName,
              openingId: params[markerParam], result: params[resultParam],
            };
            openings.push({ params, destination });
            if (dispatchOutcome === "failed") throw new Error("stack unavailable");
            if (dispatchOutcome === "ignored") return source;
            current = destination;
            return destination;
          },
        }, routeName, markerParam, resultParam);
      },
    },
  };
  const adapter: { useFlightDetailsNavigation?: () => Open } = {};
  runInNewContext(compiled, {
    exports: adapter,
    require(name: string) { assert.ok(name in imports, name); return imports[name]; },
  });
  assert.ok(adapter.useFlightDetailsNavigation);
  const open = adapter.useFlightDetailsNavigation();

  return {
    sent,
    openings,
    retries,
    remember,
    publish,
    back: () => publish(source),
    hasSearch: () => journey.hasSearch(requestId),
    setDispatchOutcome(next: typeof dispatchOutcome) { dispatchOutcome = next; },
    setContext(next: number | null, changedAuthority = false) {
      context = next;
      if (changedAuthority) epoch += 1;
      journey.contextChanged();
    },
    start(result = flight, offerId = result.id) {
      open(() => buildFlightDetailParams({
        result, requestId, searchParams: { origin: "SFO", destination: "LHR", result: "stale snapshot", journeyRequestId: "stale reference" },
      }), { requestId, offerId, provider: cardQuote.provider, observedResult: cardQuote });
    },
  };
}

test("Flight only reports a committed opening and keeps the card quote out of route parameters", async () => {
  const h = fixture({ retryFirst: true });
  h.start();
  h.start();
  h.start({ id: "opaque-flight-2" } as FlightResult);
  await turn();
  assert.equal(h.sent.length, 0);
  assert.equal(h.openings.length, 1, "rapid taps across cards share the source guard");
  const { flightDetailsOpeningId, ...travelParams } = h.openings[0].params;
  assert.ok(flightDetailsOpeningId);
  assert.deepEqual(travelParams, { origin: "SFO", destination: "LHR", id: flight.id, journeyRequestId: requestId });

  h.publish(h.openings[0].destination);
  h.publish(h.openings[0].destination);
  await turn();
  assert.equal(h.sent.length, 1);
  const first = h.sent[0];
  assert.equal(first.type, "FLIGHT_DETAILS_VIEWED");
  assert.equal(first.flightDetailsRouteOpened, true);
  assert.equal(first.sourcePage, "/flight-results");
  assert.equal(first.requestId, requestId);
  assert.equal(first.offerId, flight.id);
  assert.deepEqual(first.observedResult, cardQuote);
  assert.equal(h.retries.length, 1);

  h.retries[0]();
  await turn();
  assert.deepEqual(h.sent[1], first, "a transport retry preserves the exact occurrence");
  h.back();
  h.start();
  h.publish(h.openings[1].destination);
  await turn();
  assert.equal(h.sent.length, 3);
  assert.notEqual(h.sent[2].eventId, first.eventId, "a new opening after Back has a fresh occurrence ID");
});

test("Flight ignores failed, unpublished and mismatched route attempts", async () => {
  const h = fixture();
  for (const outcome of ["failed", "ignored"] as const) {
    h.setDispatchOutcome(outcome);
    h.start();
    h.publish(h.openings.at(-1)!.destination);
    h.back();
  }
  h.setDispatchOutcome("accepted");
  h.start();
  const abandoned = h.openings.at(-1)!.destination;
  h.back();
  h.publish(abandoned);
  h.back();
  h.start();
  const mismatched = h.openings.at(-1)!.destination;
  h.publish({ ...mismatched, result: "unrelated-opaque-id" });
  h.publish(mismatched);
  h.back();
  h.start(flight, "unrelated-activity-id");
  h.publish(h.openings.at(-1)!.destination);
  await turn();
  assert.equal(h.sent.length, 0);

  h.back();
  h.start();
  h.publish(h.openings.at(-1)!.destination);
  await turn();
  assert.equal(h.sent.length, 1);
});

test("a delayed Flight opening cannot borrow a newly ready consent generation or request reference", async () => {
  const recovering = fixture();
  recovering.start();
  recovering.setContext(null);
  recovering.setContext(2);
  assert.equal(recovering.hasSearch(), true);
  recovering.publish(recovering.openings[0].destination);

  const newlyRemembered = fixture({ startWithoutReference: true });
  newlyRemembered.start();
  newlyRemembered.remember();
  assert.equal(newlyRemembered.hasSearch(), true);
  newlyRemembered.publish(newlyRemembered.openings[0].destination);

  const switchedAccount = fixture();
  switchedAccount.start();
  switchedAccount.setContext(2, true);
  assert.equal(switchedAccount.hasSearch(), false);
  switchedAccount.publish(switchedAccount.openings[0].destination);

  const refused = fixture();
  refused.setContext(null, true);
  refused.start();
  assert.equal(refused.openings[0].params.journeyRequestId, requestId, "travel navigation keeps its existing operational reference");
  refused.publish(refused.openings[0].destination);

  await turn();
  assert.deepEqual([recovering, newlyRemembered, switchedAccount, refused].map(h => h.sent.length), [0, 0, 0, 0]);

  recovering.back();
  recovering.start();
  recovering.publish(recovering.openings[1].destination);
  await turn();
  assert.equal(recovering.sent.length, 1, "a fresh opening can use the safely retained search reference");
});
