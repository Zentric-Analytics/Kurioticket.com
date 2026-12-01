import assert from "node:assert/strict";
import test from "node:test";
import { buildHotelFilterOptions, createHotelFilterOptionsWork, createHotelPriceEvaluator, type HotelFilterOptionsWork } from "./hotelFilters";
import { hotelWorkFixture } from "./hotelFilterWork.fixture";
import { runHotelFilterOptionsWork, type HotelWorkScheduler } from "./hotelFilterOptionsWorkRunner";

function queuedScheduler() {
  const callbacks = new Map<number, () => void>(); let sequence = 0; let maximum = 0;
  const cancelledCallbacks: (() => void)[] = [];
  const schedule: HotelWorkScheduler = callback => {
    const id = ++sequence; callbacks.set(id, callback); maximum = Math.max(maximum, callbacks.size);
    return () => { if (callbacks.delete(id)) cancelledCallbacks.push(callback); };
  };
  return {
    schedule, pending: () => callbacks.size, maximum: () => maximum, cancelledCallbacks,
    tick() { const entry = callbacks.entries().next().value; assert.ok(entry); callbacks.delete(entry[0]); entry[1](); },
    drain() { let ticks = 0; while (callbacks.size) { assert.ok(ticks++ < 10000, "finite scheduler progress"); this.tick(); } return ticks; },
  };
}

test("queue delay is measured separately from computation with the actual slice clock", () => {
  const scheduler = queuedScheduler(); const events: import("./hotelFilterOptionsWorkRunner").HotelWorkObservation[] = [];
  let time = 10;
  const value = buildHotelFilterOptions([], "Paris");
  runHotelFilterOptionsWork({ work: { step() { time += 3; return { done: true, value }; }, dispose() {} },
    isCurrent: () => true, schedule: scheduler.schedule, now: () => time, observe: event => events.push(event),
    onComplete() {}, onError() { assert.fail("unexpected failure"); } });
  time = 60; scheduler.tick();
  const terminal = events.at(-1)!;
  assert.equal(terminal.schedulerWaitMs, 50); assert.equal(terminal.maximumSchedulerWaitMs, 50);
  assert.equal(terminal.computationMs, 3); assert.equal(terminal.timingValid, true);
});

test("invalid queue clock makes timing unavailable while work still completes", () => {
  const scheduler = queuedScheduler(); const events: import("./hotelFilterOptionsWorkRunner").HotelWorkObservation[] = [];
  let time = 10;
  runHotelFilterOptionsWork({ work: createHotelFilterOptionsWork([], "Paris"), isCurrent: () => true,
    schedule: scheduler.schedule, now: () => time, observe: event => events.push(event),
    onComplete() {}, onError() { assert.fail("unexpected failure"); } });
  time = 5; scheduler.drain();
  const terminal = events.at(-1)!;
  assert.equal(terminal.outcome, "complete"); assert.equal(terminal.timingValid, false);
  assert.equal(terminal.schedulerWaitMs, null); assert.equal(terminal.maximumSchedulerWaitMs, null);
  assert.equal(terminal.computationMs, null);
});

test("failed next-queue clock invalidates previous durations even when cancelled before another tick", () => {
  const scheduler = queuedScheduler(); const events: import("./hotelFilterOptionsWorkRunner").HotelWorkObservation[] = [];
  const readings = [0, 0, 10, 10, NaN];
  const cancel = runHotelFilterOptionsWork({ work: { step() { return { done: false }; }, dispose() {} },
    isCurrent: () => true, schedule: scheduler.schedule, now: () => readings.shift() ?? NaN,
    observe: event => events.push(event), onComplete() { assert.fail("unexpected completion"); }, onError() { assert.fail("unexpected failure"); } });
  scheduler.tick(); cancel();
  const terminal = events.at(-1)!;
  assert.equal(terminal.slices, 1); assert.equal(terminal.timingValid, false);
  for (const duration of [terminal.computationMs, terminal.maximumSliceMs, terminal.schedulerWaitMs, terminal.maximumSchedulerWaitMs]) assert.equal(duration, null);
});

test("observer records pending cancellation once and tolerates late callbacks", () => {
  const scheduler = queuedScheduler(); const events: import("./hotelFilterOptionsWorkRunner").HotelWorkObservation[] = [];
  let disposed = 0;
  const cancel = runHotelFilterOptionsWork({ work: { step() { assert.fail("cancelled work executed"); }, dispose() { disposed++; } },
    isCurrent: () => true, schedule: scheduler.schedule, observe: value => events.push(value),
    onComplete() { assert.fail("unexpected completion"); }, onError() { assert.fail("unexpected error"); } });
  cancel(); cancel(); scheduler.cancelledCallbacks.forEach(callback => callback());
  assert.equal(disposed, 1);
  assert.deepEqual(events.map(event => event.phase), ["started", "scheduled", "terminal"]);
  assert.equal(events[2].outcome, "cancelled"); assert.equal(events[2].callbackPending, true);
  assert.equal(events[2].units, 0); assert.ok(Object.isFrozen(events[2]));
});

test("throwing observers preserve completion and its single terminal outcome", () => {
  const scheduler = queuedScheduler(); const events: import("./hotelFilterOptionsWorkRunner").HotelWorkObservation[] = [];
  let completed = 0;
  const cancel = runHotelFilterOptionsWork({ work: createHotelFilterOptionsWork([], "Paris"), isCurrent: () => true,
    schedule: scheduler.schedule, now: () => 0,
    observe(value) { events.push(value); throw new Error("diagnostic failure"); },
    onComplete() { completed++; }, onError() { assert.fail("observer must not fail work"); } });
  scheduler.drain(); cancel();
  assert.equal(completed, 1); assert.equal(events.filter(event => event.phase === "terminal").length, 1);
  assert.equal(events.at(-1)?.outcome, "complete");
});

test("scheduler failure records failed terminal and releases work", () => {
  let disposed = 0, errors = 0; const outcomes: unknown[] = [];
  const cancel = runHotelFilterOptionsWork({ work: { step() { return { done: false }; }, dispose() { disposed++; } },
    isCurrent: () => true, schedule() { throw new Error("host unavailable"); },
    observe(value) { if (value.phase === "terminal") outcomes.push(value.outcome); },
    onComplete() { assert.fail("unexpected completion"); }, onError() { errors++; } });
  cancel(); assert.deepEqual(outcomes, ["failed"]); assert.equal(disposed, 1); assert.equal(errors, 1);
});

test("long-running observation emits fixed milestones and retains its terminal", () => {
  const scheduler = queuedScheduler(); const events: import("./hotelFilterOptionsWorkRunner").HotelWorkObservation[] = [];
  const cancel = runHotelFilterOptionsWork({ work: { step() { return { done: false }; }, dispose() {} },
    isCurrent: () => true, schedule: scheduler.schedule, now: () => 0, observe: value => events.push(value),
    onComplete() { assert.fail("unexpected completion"); }, onError() { assert.fail("unexpected failure"); } });
  for (let i = 0; i < 300; i++) scheduler.tick();
  cancel();
  assert.equal(events.length, 7);
  assert.deepEqual(events.filter(event => event.phase === "progress").map(event => event.slices), [8, 64, 256]);
  assert.equal(events.at(-1)?.outcome, "cancelled");
  assert.equal(events.at(-1)?.units, 300 * 2048);
});

test("work-step failure emits failed terminal even when observer throws", () => {
  const scheduler = queuedScheduler(); let disposed = 0, errors = 0; const outcomes: unknown[] = [];
  const cancel = runHotelFilterOptionsWork({ work: { step() { throw new Error("calculation failed"); }, dispose() { disposed++; } },
    isCurrent: () => true, schedule: scheduler.schedule,
    observe(value) { if (value.phase === "terminal") outcomes.push(value.outcome); throw new Error("observer failed"); },
    onComplete() { assert.fail("unexpected completion"); }, onError() { errors++; } });
  scheduler.tick(); cancel();
  assert.deepEqual(outcomes, ["failed"]); assert.equal(disposed, 1); assert.equal(errors, 1);
});

test("cooperative engine yields throughout accumulation and final stable ordering with exact complete output", () => {
  for (const count of [0, 8, 3710, 3805, 10204]) {
    const hotels = hotelWorkFixture(count), rates = { USD: 1, EUR: 0.8 };
    const expected = buildHotelFilterOptions(hotels, "Paris", rates);
    const work = createHotelFilterOptionsWork(hotels, "Paris", rates); let calls = 0;
    for (;;) {
      const next = work.step(113); calls++;
      if (!next.done) { assert.equal("value" in next, false, "no partial options publication"); continue; }
      assert.deepEqual({ ...next.value, price: null }, { ...expected, price: null });
      assert.equal(next.value.price?.maximum, expected.price?.maximum);
      assert.deepEqual(hotels.map(hotel => next.value.price?.valueForResult(hotel)), hotels.map(hotel => expected.price?.valueForResult(hotel)));
      break;
    }
    if (count >= 3710) assert.ok(calls > 100, "large jobs must genuinely split work");
    work.dispose(); assert.throws(() => work.step(1), /disposed/);
  }
});

test("high cardinality finalization stays incremental and preserves late options beyond cache admission", () => {
  const hotels = hotelWorkFixture(4098, true), work = createHotelFilterOptionsWork(hotels, "Paris");
  let steps = 0;
  for (;;) {
    const next = work.step(31); steps++;
    if (next.done) {
      assert.deepEqual({ ...next.value, price: null }, { ...buildHotelFilterOptions(hotels, "Paris"), price: null });
      assert.equal(next.value.facilities.find(option => option.value === "wifi")?.count, hotels.length);
      assert.ok(next.value.facilities.some(option => option.value === "generic-terrace 4097")); break;
    }
  }
  assert.ok(steps > 9000); work.dispose();
});

test("large nested amenities and structured collections yield within a single rate", () => {
  const hotels = hotelWorkFixture(2);
  hotels[0].amenities = Array.from({ length: 10000 }, (_, index) => `Facility ${index}`);
  const work = createHotelFilterOptionsWork(hotels, "Paris");
  for (let index = 0; index < 100; index++) assert.equal(work.step(1).done, false);
  work.dispose(); assert.throws(() => work.step(1), /disposed/);
});

test("invalid budgets do not consume or publish work", () => {
  const work = createHotelFilterOptionsWork([], "Paris");
  for (const budget of [0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => work.step(budget), RangeError);
  assert.equal(work.step(100).done, true); work.dispose();
});

test("both execution modes read deeply frozen inventory and FX without mutating their producer snapshots", () => {
  const hotels = hotelWorkFixture(20), rates = { USD: 1, EUR: 0.8 };
  function freeze(value: unknown) {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  freeze(hotels); freeze(rates);
  const before = JSON.stringify(hotels), expected = buildHotelFilterOptions(hotels, "Paris", rates);
  const work = createHotelFilterOptionsWork(hotels, "Paris", rates);
  for (;;) { const next = work.step(3); if (next.done) { assert.deepEqual({ ...next.value, price: null }, { ...expected, price: null }); break; } }
  assert.equal(JSON.stringify(hotels), before); assert.deepEqual(rates, { USD: 1, EUR: 0.8 }); work.dispose();
});

test("current price evaluation requires no facet construction and respects independent FX snapshots", () => {
  const hotels = hotelWorkFixture(2), first = createHotelPriceEvaluator({ USD: 1, EUR: 0.8 });
  const second = createHotelPriceEvaluator({ USD: 1, EUR: 0.5 });
  assert.equal(first(hotels[1]), 501.25); assert.equal(second(hotels[1]), 802);
  const invalid = hotelWorkFixture(1)[0]; invalid.totalPrice = NaN;
  assert.equal(first(invalid), null);
});

test("locale captured for a cooperative generation preserves Unicode and output parity", () => {
  const hotels = hotelWorkFixture(4); hotels[0].neighbourhood = "İSTANBUL – Central";
  hotels[0].amenities = ["İIıi", " E\u0301 ", "GROSSẞ Σ"];
  const locale = Intl.Collator().resolvedOptions().locale;
  const work = createHotelFilterOptionsWork(hotels, "İstanbul", {}, locale);
  for (;;) { const next = work.step(7); if (next.done) {
    assert.deepEqual({ ...next.value, price: null }, { ...buildHotelFilterOptions(hotels, "İstanbul"), price: null }); break;
  } }
});

test("runner permits unrelated callbacks between slices and owns only one scheduled continuation", () => {
  const scheduler = queuedScheduler(), hotels = hotelWorkFixture(10204); let completed = 0, unrelated = 0;
  let metrics: { slices: number; units: number } | undefined;
  runHotelFilterOptionsWork({ work: createHotelFilterOptionsWork(hotels, "Paris"), isCurrent: () => true,
    schedule: scheduler.schedule, now: () => 0,
    onComplete(value, measured) { completed++; metrics = measured; assert.equal(value.starCounts[0], hotels.length); }, onError() { assert.fail("unexpected error"); } });
  assert.equal(completed, 0); scheduler.tick(); unrelated++;
  assert.equal(completed, 0); assert.equal(unrelated, 1); assert.equal(scheduler.pending(), 1);
  scheduler.drain(); assert.equal(completed, 1); assert.equal(scheduler.maximum(), 1);
  assert.ok(metrics && metrics.slices > 100 && metrics.units > 100000);
});

test("elapsed budget yields before the work cap; missing/backwards clocks still finish finitely", () => {
  for (const clock of [() => NaN, () => { throw Error("clock unavailable"); }, (() => { let time = 0; return () => --time; })()]) {
    const scheduler = queuedScheduler(); let completed = false;
    runHotelFilterOptionsWork({ work: createHotelFilterOptionsWork(hotelWorkFixture(8), "Paris"), isCurrent: () => true,
      schedule: scheduler.schedule, now: clock, onComplete(_value, metrics) { completed = true; assert.equal(metrics.maximumSliceMs, null); assert.equal(metrics.computationMs, null); }, onError() { assert.fail(); } });
    scheduler.drain(); assert.equal(completed, true);
  }
  const scheduler = queuedScheduler(); let units = 0, time = 0;
  const cancel = runHotelFilterOptionsWork({ work: { step() { units++; return { done: false }; }, dispose() {} }, isCurrent: () => true,
    schedule: scheduler.schedule, now: () => time += 4, onComplete() { assert.fail(); }, onError() { assert.fail(); } });
  scheduler.tick(); assert.ok(units <= 2); assert.equal(scheduler.pending(), 1); cancel();
});

test("supersession and cancellation suppress success/error including late cancelled callbacks", () => {
  const scheduler = queuedScheduler(); let current = true, disposed = 0, completed = 0, errors = 0;
  const work: HotelFilterOptionsWork = { step() { current = false; return { done: true, value: buildHotelFilterOptions([], "Paris") }; }, dispose() { disposed++; } };
  const cancel = runHotelFilterOptionsWork({ work, isCurrent: () => current, schedule: scheduler.schedule,
    onComplete() { completed++; }, onError() { errors++; } });
  scheduler.tick(); cancel(); assert.equal(disposed, 1); assert.equal(completed, 0); assert.equal(errors, 0);
  const cancelSecond = runHotelFilterOptionsWork({ work: createHotelFilterOptionsWork(hotelWorkFixture(8), "Paris"), isCurrent: () => true,
    schedule: scheduler.schedule, onComplete() { completed++; }, onError() { errors++; } });
  cancelSecond(); for (const callback of scheduler.cancelledCallbacks) callback();
  assert.equal(scheduler.pending(), 0); assert.equal(completed, 0); assert.equal(errors, 0);
});

test("local calculation/scheduling failures release work and report only the current generation", () => {
  const scheduler = queuedScheduler(); let disposed = 0, errors = 0;
  runHotelFilterOptionsWork({ work: { step() { throw Error("synthetic private detail"); }, dispose() { disposed++; } },
    isCurrent: () => true, schedule: scheduler.schedule, onComplete() { assert.fail(); }, onError(...args) { assert.equal(args.length, 0); errors++; } });
  scheduler.drain(); assert.equal(disposed, 1); assert.equal(errors, 1);
  runHotelFilterOptionsWork({ work: { step() { assert.fail(); }, dispose() { disposed++; } }, isCurrent: () => true,
    schedule() { throw Error("scheduler unavailable"); }, onComplete() { assert.fail(); }, onError() { errors++; } });
  assert.equal(disposed, 2); assert.equal(errors, 2);
});

test("stale startup and throwing cancellation adapters cannot publish errors or retain owned work", () => {
  for (const isCurrent of [() => false, () => { throw Error("stale owner"); }]) {
    let disposed = 0;
    runHotelFilterOptionsWork({ work: { step() { assert.fail(); }, dispose() { disposed++; } }, isCurrent,
      schedule() { throw Error("unavailable scheduler"); }, onComplete() { assert.fail(); }, onError() { assert.fail("stale startup error"); } });
    assert.equal(disposed, 1);
  }
  let disposed = 0, delayed: (() => void) | undefined;
  const cancel = runHotelFilterOptionsWork({ work: { step() { assert.fail(); }, dispose() { disposed++; } }, isCurrent: () => true,
    schedule(callback) { delayed = callback; return () => { throw Error("host cleanup failed"); }; }, onComplete() { assert.fail(); }, onError() { assert.fail(); } });
  assert.doesNotThrow(cancel); assert.equal(disposed, 1); assert.doesNotThrow(() => delayed?.()); assert.equal(disposed, 1);
});

test("clock regressions above slice start and between slices make duration metrics unavailable", () => {
  for (const betweenSlices of [false, true]) {
    const scheduler = queuedScheduler(); let readings = 0, units = 0, completed = false;
    const options = buildHotelFilterOptions([], "Paris");
    runHotelFilterOptionsWork({ work: {
      step() { return ++units >= (betweenSlices ? 2051 : 2) ? { done: true, value: options } : { done: false }; }, dispose() {},
    }, isCurrent: () => true, schedule: scheduler.schedule,
      now: () => betweenSlices ? (++readings <= 2050 ? 100 : 99) : [100, 105, 103][readings++] ?? 108,
      onComplete(_value, metrics) { completed = true; assert.equal(metrics.maximumSliceMs, null); assert.equal(metrics.computationMs, null); }, onError() { assert.fail(); },
    });
    scheduler.drain(); assert.equal(completed, true);
  }
});
