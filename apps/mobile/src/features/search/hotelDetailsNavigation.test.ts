import assert from "node:assert/strict";
import test from "node:test";
import { JourneyEventCoordinator, type JourneyEvent } from "../privacy/journeyEventCoordinator";
import { createResultDetailsNavigation } from "./resultDetailsNavigation";

type Route = { key: string; name: string; openingId?: unknown; result?: unknown };
type Observer = (route: Route | undefined) => void;
const resultsRoute = { key: "hotel-results-1", name: "hotel-results" };

function harness(initialRoute: Route = resultsRoute) {
  let route = initialRoute;
  let focused = true;
  let pushFailure: Error | undefined;
  let onPush: ((destination: Route) => void) | undefined;
  let dispatchOutcome: "accepted" | "source" | "undefined" = "accepted";
  const observers = new Set<Observer>();
  const pushes: Record<string, string>[] = [];
  const commits: string[] = [];
  const navigation = createResultDetailsNavigation({
    currentRoute: () => route,
    isFocused: () => focused,
    listen: callback => {
      observers.add(callback);
      return () => { observers.delete(callback); };
    },
    push: (params, sourceKey) => {
      assert.equal(sourceKey, route.key);
      pushes.push(params);
      if (pushFailure) throw pushFailure;
      if (dispatchOutcome === "source") return route;
      if (dispatchOutcome === "undefined") return;
      const accepted = destination();
      route = accepted;
      onPush?.(accepted);
      return accepted;
    },
  }, "hotel-details", "hotelDetailsOpeningId", "result");

  function publish(nextRoute: Route | undefined) {
    for (const observer of [...observers]) observer(nextRoute);
  }

  function observe(nextRoute: Route) {
    route = nextRoute;
    publish(nextRoute);
  }

  function destination(index = pushes.length - 1): Route {
    const openingId = pushes[index]?.hotelDetailsOpeningId;
    assert.ok(openingId, "every opening pushes an application-owned marker");
    return { key: `hotel-details-${index + 1}`, name: "hotel-details", openingId, result: pushes[index].result };
  }

  return {
    navigation, pushes, commits, observers, observe, publish, destination,
    focus(value: boolean) { focused = value; },
    failPush(error?: Error) { pushFailure = error; },
    setDispatchOutcome(outcome: typeof dispatchOutcome) { dispatchOutcome = outcome; },
    duringPush(callback: (destination: Route) => void) { onPush = callback; },
    open(result: string, inherited?: Record<string, string>) {
      navigation.open(() => ({ ...inherited, result }), () => { commits.push(result); });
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

  const observer = [...h.observers][0];
  const details = h.destination();
  h.focus(false);
  h.observe(details);
  h.observe(details);
  observer?.(details);
  assert.deepEqual(h.commits, ["hotel-a"]);
});

test("an observer can commit when navigation changes synchronously during dispatch", () => {
  const h = harness();
  h.duringPush(destination => {
    h.focus(false);
    h.publish(destination);
  });
  h.open("hotel-a");
  h.open("hotel-b");
  assert.deepEqual(h.commits, ["hotel-a"]);
  assert.equal(h.pushes.length, 1);
  assert.equal(h.observers.size, 0);
});

test("Back lets the same result open and commit again with a fresh marker", () => {
  const h = harness();
  h.open("hotel-a");
  const first = h.destination();
  h.observe(first);
  h.observe(resultsRoute);
  h.focus(true);

  h.open("hotel-a");
  const second = h.destination();
  assert.notEqual(second.openingId, first.openingId);
  assert.deepEqual(h.commits, ["hotel-a"]);
  h.observe(second);
  assert.deepEqual(h.commits, ["hotel-a", "hotel-a"]);
});

test("a related Hotel push replaces the source opening marker and requires a new details route key", () => {
  const source = { key: "hotel-details-parent", name: "hotel-details", openingId: "inherited-opening" };
  const h = harness(source);
  h.open("hotel-related", { hotelDetailsOpeningId: source.openingId, journeyRequestId: "verified-search" });
  const related = h.destination();
  assert.notEqual(related.openingId, source.openingId);
  assert.equal(h.pushes[0].journeyRequestId, "verified-search");
  h.publish(source);
  h.publish({ ...related, key: source.key });
  assert.equal(h.commits.length, 0);
  h.observe(related);
  assert.deepEqual(h.commits, ["hotel-related"]);
});

test("a route with the wrong key, opening marker or serialized result cannot commit the attempt", () => {
  for (const mismatch of [{ key: "unrelated-key" }, { openingId: "unrelated-opening" }, { result: "different-hotel" }]) {
    const h = harness();
    h.open("hotel-a");
    const expected = h.destination();
    h.observe({ ...expected, ...mismatch });
    h.observe(expected);
    assert.equal(h.commits.length, 0);

    h.observe(resultsRoute);
    h.open("hotel-a");
    h.observe(h.destination());
    assert.deepEqual(h.commits, ["hotel-a"]);
  }
});

test("a successful dispatch is still pending until its state publishes after the former timer", context => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  const h = harness();
  h.open("hotel-a");
  const destination = h.destination();
  assert.equal(h.commits.length, 0, "the accepted stack outcome does not report an opening");
  context.mock.timers.tick(1_999);
  h.open("hotel-a");
  context.mock.timers.tick(1_501);
  h.publish(undefined);
  h.open("hotel-b");
  context.mock.timers.tick(8_000);
  h.open("hotel-c");
  assert.equal(Date.now(), 11_500);
  assert.deepEqual(h.pushes.map(params => params.result), ["hotel-a"]);
  assert.equal(h.observers.size, 1);
  assert.equal(h.commits.length, 0);

  h.publish(destination);
  h.publish(destination);
  assert.deepEqual(h.commits, ["hotel-a"]);
  assert.equal(h.observers.size, 0);
});

test("a stale source publication keeps an opening pending while its accepted route is still active", () => {
  const h = harness();
  h.open("hotel-a");
  const accepted = h.destination();
  h.publish(resultsRoute);
  h.open("hotel-b");
  assert.equal(h.commits.length, 0);
  assert.equal(h.observers.size, 1);
  assert.equal(h.pushes.length, 1);

  h.publish(accepted);
  assert.deepEqual(h.commits, ["hotel-a"]);
});

test("returning to the source before the accepted route publishes allows a new opening", () => {
  const h = harness();
  h.open("hotel-a");
  const abandoned = h.destination();
  const observer = [...h.observers][0];
  h.observe(resultsRoute);
  assert.equal(h.observers.size, 0);
  assert.equal(h.commits.length, 0);

  h.open("hotel-b");
  observer?.(abandoned);
  assert.equal(h.commits.length, 0);
  h.publish(h.destination());
  assert.deepEqual(h.commits, ["hotel-b"]);
});

test("a dispatch that returns the source or no route allows an immediate deliberate retry", () => {
  for (const outcome of ["source", "undefined"] as const) {
    const h = harness();
    h.setDispatchOutcome(outcome);
    h.open("hotel-a");
    const abandoned = h.destination();
    assert.equal(h.observers.size, 0);
    h.publish(abandoned);
    assert.equal(h.commits.length, 0);

    h.setDispatchOutcome("accepted");
    h.open("hotel-a");
    const retried = h.destination();
    assert.notEqual(retried.openingId, abandoned.openingId);
    h.observe(retried);
    assert.deepEqual(h.commits, ["hotel-a"]);
  }
});

test("a thrown dispatch releases the pending guard without recording an opening", () => {
  const h = harness();
  h.failPush(new Error("navigation is unavailable"));
  assert.doesNotThrow(() => h.open("hotel-a"));
  assert.equal(h.commits.length, 0);

  h.failPush();
  h.open("hotel-b");
  assert.equal(h.pushes.at(-1)?.result, "hotel-b");
  h.observe(h.destination());
  assert.deepEqual(h.commits, ["hotel-b"]);
});

test("canceling an opening and leaving for an unrelated route discard any later marker", () => {
  const h = harness();
  h.open("hotel-a");
  const opened = h.destination();
  const observer = [...h.observers][0];
  h.navigation.cancel();
  h.observe(opened);
  observer?.(opened);
  assert.equal(h.commits.length, 0);

  h.observe(resultsRoute);
  h.open("hotel-b");
  const abandoned = h.destination();
  h.observe({ key: "account-1", name: "profile" });
  h.observe(abandoned);
  assert.equal(h.commits.length, 0);
  h.observe(resultsRoute);
  h.open("hotel-c");
  observer?.(h.destination());
  assert.equal(h.commits.length, 0);
  h.observe(h.destination());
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
  h.observe(h.destination());
  assert.deepEqual(h.commits, ["hotel-a"]);
});

function activityHarness(retryFirstEvent = false) {
  const h = harness();
  let context: number | null = 1;
  let epoch = 1;
  let count = 0;
  const sent: JourneyEvent[] = [];
  const retries: (() => void)[] = [];
  const journey = new JourneyEventCoordinator({
    context: () => context,
    referenceEpoch: () => epoch,
    createId: () => `aab93f7a-fffb-4a52-959f-${String(++count).padStart(12, "0")}`,
    send: async event => {
      sent.push(event);
      return retryFirstEvent && sent.length === 1 ? { accepted: false, retryable: true } : { accepted: true };
    },
    schedule: callback => {
      retries.push(callback);
      return () => undefined;
    },
  });
  const requestId = "305d2dcc-6844-4427-be72-5899322e4e71";
  journey.rememberSearch(requestId, journey.captureContext());

  function openWithActivity(result: string) {
    const occurrenceContext = journey.captureContext();
    const search = journey.hasSearch(requestId) ? requestId : undefined;
    h.navigation.open(() => ({ result }), () => {
      h.commits.push(result);
      journey.workflowDecision("RESULT_DETAILS_OPENED", search, "/hotel-results", { offerId: result }, occurrenceContext);
    });
  }

  return {
    ...h, journey, requestId, sent, retries, openWithActivity,
    setContext(next: number | null, authorityChanged = false) {
      context = next;
      if (authorityChanged) epoch++;
      journey.contextChanged();
    },
  };
}

test("delayed navigation commits across a consent pause, but only a fresh opening can send activity", async context => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  const h = activityHarness(true);
  h.openWithActivity("hotel-a");
  context.mock.timers.tick(2_500);
  h.setContext(null);
  h.setContext(2);
  assert.equal(h.journey.hasSearch(h.requestId), true);
  context.mock.timers.tick(4_500);
  h.observe(h.destination());
  assert.deepEqual(h.commits, ["hotel-a"]);
  assert.equal(h.sent.length, 0);

  h.observe(resultsRoute);
  h.openWithActivity("hotel-a");
  h.observe(h.destination());
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(h.commits, ["hotel-a", "hotel-a"]);
  assert.deepEqual(h.sent.map(event => [event.type, event.requestId, event.offerId]), [["RESULT_DETAILS_OPENED", h.requestId, "hotel-a"]]);
  assert.equal(h.retries.length, 1);
  h.retries[0]();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[1].eventId, h.sent[0].eventId);
});

test("delayed committed navigation does not emit after withdrawal, account change or search reference eviction", async context => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  for (const invalidation of ["withdrawal", "account change", "search eviction"] as const) {
    const h = activityHarness();
    h.openWithActivity("hotel-a");
    context.mock.timers.tick(4_000);
    if (invalidation === "withdrawal") h.setContext(null, true);
    else if (invalidation === "account change") h.setContext(2, true);
    else {
      const eligibleContext = h.journey.captureContext();
      for (let index = 0; index < 65; index++) h.journey.rememberSearch(`another-search-${index}`, eligibleContext);
    }
    assert.equal(h.journey.hasSearch(h.requestId), false);
    h.observe(h.destination());
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(h.commits, ["hotel-a"]);
    assert.equal(h.sent.length, 0, invalidation);
  }
});
