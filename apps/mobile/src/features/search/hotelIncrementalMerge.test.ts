import assert from "node:assert/strict";
import test from "node:test";
import { createHotelIncrementalMerge } from "./hotelIncrementalMerge";

function drain<T>(rows: readonly T[], compare: (a: T, b: T) => number, budget = 1) {
  const work = createHotelIncrementalMerge(rows, compare);
  let next = work.step(budget), units = budget;
  while (!next.done) { next = work.step(budget); units += budget; assert.ok(units < 2_000_000); }
  const result = next.value;
  assert.equal(work.step(budget), next);
  work.dispose(); assert.throws(() => work.step(budget), /disposed/);
  return result;
}
test("incremental merge matches stable native ordering including NaN equality and frozen inputs", () => {
  for (const size of [0, 1, 2, 3, 17, 10204]) {
    const rows = Object.freeze(Array.from({ length: size }, (_, index) => Object.freeze({ key: index * 37 % 19, index })));
    for (const compare of [(a: typeof rows[number], b: typeof rows[number]) => a.key - b.key, () => Number.NaN]) {
      const expected = [...rows].sort(compare), actual = drain(rows, compare, 19);
      assert.deepEqual(actual, expected);
      actual.forEach((value, index) => assert.equal(value, expected[index]));
    }
  }
});
test("materialization is lazy and each unit performs at most one iterator read or compare/copy", () => {
  let reads = 0, comparisons = 0, closed = 0;
  const rows = { [Symbol.iterator]() { let index = 0; return {
    next() { reads++; return index < 20 ? { done: false as const, value: 20 - index++ } : { done: true as const, value: undefined }; },
    return() { closed++; return { done: true as const, value: undefined }; },
  }; } };
  const work = createHotelIncrementalMerge<number>(rows, (a, b) => { comparisons++; return a - b; });
  assert.equal(reads, 0);
  const first = work.step(1), second = work.step(1); assert.equal(first, second);
  assert.equal(reads, 2); assert.equal(comparisons, 0);
  for (let i = 2; i < 20; i++) work.step(1);
  for (let i = 0; i < 8; i++) {
    const oldReads: number = reads, oldCompares: number = comparisons; work.step(1);
    assert.ok(reads - oldReads <= 1); assert.ok(comparisons - oldCompares <= 1);
  }
  work.dispose(); work.dispose(); assert.equal(closed, 0, "iterator already exhausted");
  assert.throws(() => work.step(1), /disposed/);
});
test("disposal returns an active iterator once and never clears a published array", () => {
  let returned = 0;
  const source = { [Symbol.iterator]() { return { next: () => ({ done: false as const, value: 1 }), return: () => { returned++; return { done: true as const, value: undefined }; } }; } };
  const active = createHotelIncrementalMerge<number>(source, (a, b) => a - b); active.step(1); active.dispose(); active.dispose(); assert.equal(returned, 1);
  const work = createHotelIncrementalMerge([3, 1, 2], (a, b) => a - b);
  let next = work.step(1); while (!next.done) next = work.step(1);
  const published = next.value; work.dispose(); assert.deepEqual(published, [1, 2, 3]);
});
test("invalid budgets consume no source; comparison failure stays an error and disposes safely", () => {
  let reads = 0;
  const source = { [Symbol.iterator]() { return { next() { reads++; return { done: true as const, value: undefined }; } }; } };
  const work = createHotelIncrementalMerge(source, () => 0);
  for (const budget of [0, -1, 1.1, Number.NaN, Infinity]) assert.throws(() => work.step(budget), RangeError);
  assert.equal(reads, 0); work.dispose();
  const error = Error("comparison failed"), failed = createHotelIncrementalMerge([2, 1], () => { throw error; });
  assert.throws(() => { while (!failed.step(1).done) { /* bounded two-row fixture */ } }, value => value === error);
  failed.dispose(); assert.throws(() => failed.step(1), /disposed/);
});


test("optional materialization predicate charges rejected candidates individually without eager scanning", () => {
  let reads = 0, accepts = 0;
  const input = { [Symbol.iterator]() { let index = 0; return { next() {
    reads++; return index < 100 ? { done: false as const, value: index++ } : { done: true as const, value: undefined };
  } }; } };
  const work = createHotelIncrementalMerge<number>(input, (a, b) => b - a, value => { accepts++; return value % 17 === 0; });
  const pending = work.step(1); assert.equal(reads, 1); assert.equal(accepts, 1);
  assert.equal(work.step(1), pending); assert.equal(reads, 2); assert.equal(accepts, 2);
  for (let count = 2; count < 100; count++) { const previous: number = reads; work.step(1); assert.equal(reads, previous + 1); }
  let next = work.step(1); while (!next.done) next = work.step(1);
  const result = next.value; work.dispose(); assert.deepEqual(result, [85, 68, 51, 34, 17, 0]);
  assert.equal(accepts, 100);
  const rejected = createHotelIncrementalMerge([1, 2, 3], () => 0, () => false);
  for (let count = 0; count < 3; count++) assert.equal(rejected.step(1).done, false);
  assert.deepEqual(rejected.step(1), { done: true, value: [] }); rejected.dispose();
});
