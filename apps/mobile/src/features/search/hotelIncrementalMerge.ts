export type HotelIncrementalWork<T> = {
  step: (maximumUnits: number) => { done: false } | { done: true; value: T };
  dispose: () => void;
};
const pending = Object.freeze({ done: false as const });
export function validateHotelWorkBudget(maximumUnits: number) {
  if (!Number.isSafeInteger(maximumUnits) || maximumUnits < 1) throw new RangeError("Hotel work budget must be a positive safe integer.");
}

/** Stable, lazy materialization and bottom-up merge. One comparison plus its copy per unit.
 * Disposal drops ownership; it never clears an array already returned to a consumer. */
export function createHotelIncrementalMerge<T>(input: Iterable<T>, compare: (a: T, b: T) => number, accept: (entry: T) => boolean = () => true): HotelIncrementalWork<T[]> {
  let iterable: Iterable<T> | null = input, iterator: Iterator<T> | null = null;
  let comparator: typeof compare | null = compare, admission: typeof accept | null = accept;
  let source: T[] = [], target: T[] = [];
  let materializing = true, disposed = false;
  let width = 1, start = 0, middle = 0, end = 0, left = 0, right = 0, out = 0;
  let completed: { done: true; value: T[] } | undefined;
  function complete() {
    completed = { done: true, value: source };
    iterable = null; iterator = null; comparator = null; admission = null; target = [];
    return completed;
  }
  return {
    step(maximumUnits) {
      validateHotelWorkBudget(maximumUnits);
      if (disposed) throw new Error("Hotel merge work has been disposed.");
      if (completed) return completed;
      for (let unit = 0; unit < maximumUnits; unit++) {
        if (materializing) {
          if (!iterator) { iterator = iterable![Symbol.iterator](); iterable = null; }
          const next = iterator.next();
          if (!next.done) { if (admission!(next.value)) source.push(next.value); continue; }
          iterator = null; materializing = false;
          if (source.length < 2) return complete();
        } else {
          if (out >= end) {
            start = end;
            if (start >= source.length) {
              const previous = source; source = target; target = previous;
              width *= 2; start = 0;
              if (width >= source.length) return complete();
            }
          }
        }
        if (out >= end || end === 0) {
          middle = Math.min(start + width, source.length); end = Math.min(start + width * 2, source.length);
          left = start; right = middle; out = start;
        }
        let takeLeft = right >= end;
        if (left < middle && right < end) {
          const order = comparator!(source[left], source[right]);
          takeLeft = Number.isNaN(order) || order <= 0;
        }
        target[out++] = takeLeft ? source[left++] : source[right++];
      }
      return pending;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const ownedIterator = iterator;
      iterator = null; iterable = null; comparator = null; admission = null; source = []; target = []; completed = undefined;
      ownedIterator?.return?.();
    },
  };
}
