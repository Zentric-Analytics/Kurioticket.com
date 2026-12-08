import assert from "node:assert/strict";
import test from "node:test";
import { JourneyEventCoordinator, type JourneyEvent } from "../privacy/journeyEventCoordinator";
import { createHotelDetailsNavigation } from "./hotelDetailsNavigation";

type Route = { key: string; name: string; openingId?: unknown; result?: unknown };
const resultsRoute = { key: "hotel-results-1", name: "hotel-results" };

function harness(initialRoute: Route = resultsRoute) {
  let route = initialRoute;
  let focused = true;
  let pushFailure: Error | undefined;
  let onPush: (() => void) | undefined;
  const observers = new Set<() => void>();
  const pushes: Record<string, string>[] = [];
  const scheduled: { callback: () => void; cancelled: boolean }[] = [];
  const commits: string[] = [];
  const navigation = createHotelDetailsNavigation({
    currentRoute: () => route,
    isFocused: () => focused,
    listen: callback => {
      observers.add(callback);
      return () => { observers.delete(callback); };
    },
    push: params => {
      pushes.push(params);
      if (pushFailure) throw pushFailure;
      onPush?.();
    },
    schedule: callback => {
      const item = { callback, cancelled: false };
      scheduled.push(item);
      return () => { item.cancelled = true; };
    },
  });

  function observe(nextRoute: Route) {
    route = nextRoute;
    for (const observer of [...observers]) observer();
  }

  return {
    navigation, pushes, scheduled, commits, observers, observe,
    focus(value: boolean) { focused = value; },
    failPush(error?: Error) { pushFailure = error; },
    duringPush(callback: () => void) { onPush = callback; },
    open(result: string, inherited?: Record<string, string>) {
      navigation.open(() => ({ ...inherited, result }), () => { commits.push(result); });
    },
    destination(key: string, index = pushes.length - 1): Route {
      const openingId = pushes[index]?.hotelDetailsOpeningId;
      assert.ok(openingId, "every opening pushes an application-owned marker");
      return { key, name: "hotel-details", openingId, result: pushes[index].result };
    },
  };
}

test("card and CTA taps acquire one synchronous navigation attempt, and only its route commits", () => {
  const h = harness();
  h.open("hotel-a");
  h.navigation.open(() => {
    assert.fail("a repeated tap must not build another payload while navigation is pending");
  });
  h.open("hotel-b");
  assert.deepEqual(h.pushes.map(params => params.result), ["hotel-a"]);
  assert.equal(h.commits.length, 0);

  h.observe(resultsRoute);
  assert.equal(h.commits.length, 0);
  const observer = [...h.observers][0];
  const details = h.destination("hotel-details-1");
  h.focus(false);
  h.observe(details);
  h.observe(details);
  observer?.();
  assert.deepEqual(h.commits, ["hotel-a"]);
});

test("an observer can commit when navigation changes synchronously during dispatch", () => {
  const h = harness();
  h.duringPush(() => {
    h.focus(false);
    h.observe(h.destination("hotel-details-1"));
  });
  h.open("hotel-a");
  h.open("hotel-b");
  assert.deepEqual(h.commits, ["hotel-a"]);
  assert.equal(h.pushes.length, 1);
  assert.equal(h.observers.size, 0);
  assert.equal(h.scheduled.some(item => !item.cancelled), false);
});

test("Back lets the same result open and commit again with a fresh marker", () => {
  const h = harness();
  h.open("hotel-a");
  const first = h.destination("hotel-details-1");
  h.observe(first);
  h.observe(resultsRoute);
  h.focus(true);

  h.open("hotel-a");
  const second = h.destination("hotel-details-2");
  assert.notEqual(second.openingId, first.openingId);
  assert.deepEqual(h.commits, ["hotel-a"]);
  h.observe(second);
  assert.deepEqual(h.commits, ["hotel-a", "hotel-a"]);
});

test("a related Hotel push replaces the source opening marker and requires a new details route key", () => {
  const source = { key: "hotel-details-parent", name: "hotel-details", openingId: "inherited-opening" };
  const h = harness(source);
  h.open("hotel-related", { hotelDetailsOpeningId: source.openingId, journeyRequestId: "verified-search" });
  const related = h.destination("hotel-details-related");
  assert.notEqual(related.openingId, source.openingId);
  assert.equal(h.pushes[0].journeyRequestId, "verified-search");
  h.observe(source);
  h.observe({ ...related, key: source.key });
  assert.equal(h.commits.length, 0);
  h.observe(related);
  assert.deepEqual(h.commits, ["hotel-related"]);
});

test("a route with the wrong opening marker or serialized result cannot commit the attempt", () => {
  for (const mismatch of [{ openingId: "unrelated-opening" }, { result: "different-hotel" }]) {
    const h = harness();
    h.open("hotel-a");
    const expected = h.destination("hotel-details-1");
    h.observe({ ...expected, ...mismatch });
    h.observe(expected);
    assert.equal(h.commits.length, 0);

    h.observe(resultsRoute);
    h.open("hotel-a");
    h.observe(h.destination("hotel-details-2"));
    assert.deepEqual(h.commits, ["hotel-a"]);
  }
});

test("a push that does nothing times out and a deliberate retry can commit", () => {
  const h = harness();
  h.open("hotel-a");
  const abandoned = h.destination("hotel-details-abandoned");
  const timeout = h.scheduled.find(item => !item.cancelled);
  assert.ok(timeout);
  timeout.callback();
  assert.equal(h.commits.length, 0);

  h.observe(abandoned);
  assert.equal(h.commits.length, 0);
  h.observe(resultsRoute);
  h.open("hotel-a");
  const retried = h.destination("hotel-details-retried");
  assert.notEqual(retried.openingId, abandoned.openingId);
  h.observe(retried);
  assert.deepEqual(h.commits, ["hotel-a"]);
});

test("a thrown dispatch releases the pending guard without recording an opening", () => {
  const h = harness();
  h.failPush(new Error("navigation is unavailable"));
  assert.doesNotThrow(() => h.open("hotel-a"));
  assert.equal(h.commits.length, 0);

  h.failPush();
  h.open("hotel-b");
  assert.equal(h.pushes.at(-1)?.result, "hotel-b");
  h.observe(h.destination("hotel-details-2"));
  assert.deepEqual(h.commits, ["hotel-b"]);
});

test("canceling an opening and leaving for an unrelated route discard any later marker", () => {
  const h = harness();
  h.open("hotel-a");
  const opened = h.destination("hotel-details-cancelled");
  const observer = [...h.observers][0];
  h.navigation.cancel();
  h.observe(opened);
  observer?.();
  assert.equal(h.commits.length, 0);

  h.observe(resultsRoute);
  h.open("hotel-b");
  const abandoned = h.destination("hotel-details-abandoned");
  h.observe({ key: "account-1", name: "profile" });
  h.observe(abandoned);
  assert.equal(h.commits.length, 0);
  h.observe(resultsRoute);
  h.open("hotel-c");
  h.observe(h.destination("hotel-details-3"));
  assert.deepEqual(h.commits, ["hotel-c"]);
});

test("an unfocused source cannot request an opening", () => {
  const h = harness();
  h.focus(false);
  h.open("hotel-a");
  assert.equal(h.pushes.length, 0);
  assert.equal(h.commits.length, 0);
  h.focus(true);
  h.open("hotel-a");
  h.observe(h.destination("hotel-details-1"));
  assert.deepEqual(h.commits, ["hotel-a"]);
});

test("navigation still commits across a consent pause, but only a fresh opening can send activity", async () => {
  const h = harness();
  let context: number | null = 1;
  let count = 0;
  const sent: JourneyEvent[] = [];
  const retries: (() => void)[] = [];
  const journey = new JourneyEventCoordinator({
    context: () => context,
    referenceEpoch: () => 1,
    createId: () => `aab93f7a-fffb-4a52-959f-${String(++count).padStart(12, "0")}`,
    send: async event => {
      sent.push(event);
      return sent.length === 1 ? { accepted: false, retryable: true } : { accepted: true };
    },
    schedule: callback => {
      retries.push(callback);
      return () => undefined;
    },
  });
  const requestId = "305d2dcc-6844-4427-be72-5899322e4e71";
  journey.rememberSearch(requestId, journey.captureContext());

  function open(result: string) {
    const occurrenceContext = journey.captureContext();
    const search = journey.hasSearch(requestId) ? requestId : undefined;
    h.navigation.open(() => ({ result }), () => {
      h.commits.push(result);
      journey.workflowDecision("RESULT_DETAILS_OPENED", search, "/hotel-results", { offerId: result }, occurrenceContext);
    });
  }

  open("hotel-a");
  context = null;
  journey.contextChanged();
  context = 2;
  journey.contextChanged();
  assert.equal(journey.hasSearch(requestId), true);
  h.observe(h.destination("hotel-details-1"));
  assert.deepEqual(h.commits, ["hotel-a"]);
  assert.equal(sent.length, 0);

  h.observe(resultsRoute);
  open("hotel-a");
  h.observe(h.destination("hotel-details-2"));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(h.commits, ["hotel-a", "hotel-a"]);
  assert.deepEqual(sent.map(event => [event.type, event.requestId, event.offerId]), [["RESULT_DETAILS_OPENED", requestId, "hotel-a"]]);
  assert.equal(retries.length, 1);
  retries[0]();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].eventId, sent[0].eventId);
});
