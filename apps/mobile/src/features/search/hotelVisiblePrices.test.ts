import assert from "node:assert/strict";
import test from "node:test";
import type { HotelResult } from "../../api/travelApi";
import { createHotelVisiblePriceWork, hotelVisiblePrices } from "./hotelVisiblePrices";

const hotel = (id: string, amount = 100) => ({ id, pricePerNight: amount, totalPrice: amount * 7, currency: "USD" }) as HotelResult;

test("large progressive inventory does no price-presentation work outside the reveal window", () => {
  const visible = Array.from({ length: 24 }, (_, index) => hotel(String(index)));
  const hidden = Array.from({ length: 20_000 }, (_, index) => ({
    id: `hidden-${index}`,
    get pricePerNight(): number { throw new Error("Unrevealed price must not be formatted"); },
  } as HotelResult));
  const inventory = [...visible, ...hidden];
  const prices = hotelVisiblePrices(inventory, 24, "USD", {});
  assert.equal(prices.size, 24);
  assert.equal(prices.get("0")?.nightly?.amount, 100);
  assert.equal(prices.has("hidden-0"), false);
  assert.equal(inventory.length, 20_024);
});

test("revealing, reordering and changing currency produce prices for the current visible hotels", () => {
  const inventory = [hotel("first"), hotel("second", 200), hotel("third", 300)];
  assert.deepEqual([...hotelVisiblePrices(inventory, 1, "USD", {}).keys()], ["first"]);
  assert.deepEqual([...hotelVisiblePrices(inventory, 2, "USD", {}).keys()], ["first", "second"]);
  const reordered = hotelVisiblePrices([...inventory].reverse(), 1, "GBP", { USD: 1, GBP: 0.8 });
  assert.deepEqual([...reordered.keys()], ["third"]);
  assert.equal(reordered.get("third")?.nightly?.amount, 240);
  assert.equal(reordered.get("third")?.total?.amount, 1680);
  assert.equal(reordered.get("third")?.nightly?.currency, "GBP");
  assert.equal(hotelVisiblePrices(inventory, 0, "USD", {}).size, 0);
});


test("direct visible-price cursor is lazy bounded to reveal and leaves published/cached Maps intact on disposal", () => {
  const rows = Object.freeze([hotel("duplicate", 100), hotel("duplicate", 200), hotel("third", 300), {
    id: "hidden", get pricePerNight(): number { throw Error("hidden row accessed"); },
  } as HotelResult]);
  const expected = hotelVisiblePrices(rows, 3, "USD", {});
  const work = createHotelVisiblePriceWork(rows, 3, "USD", {}, expected);
  assert.equal(work.step(1).done, false);
  assert.equal(work.step(1).done, false);
  let next = work.step(1); while (!next.done) next = work.step(1);
  const published = next.value; assert.deepEqual(published, expected); assert.notEqual(published, expected);
  work.dispose(); assert.deepEqual(published, expected); assert.equal(expected.size, 2);
  assert.equal(published.get("duplicate")?.nightly?.amount, 200);
  assert.throws(() => work.step(1), /disposed/);
});
test("visible-price invalid budgets and cancellation do not process later rows", () => {
  const rows = [hotel("first"), { id: "later", get pricePerNight(): number { throw Error("cancelled row accessed"); } } as HotelResult];
  const work = createHotelVisiblePriceWork(rows, 2, "USD", {});
  for (const budget of [0, -1, 0.5, Infinity, NaN]) assert.throws(() => work.step(budget), RangeError);
  const pending = work.step(1); assert.equal(pending.done, false);
  work.dispose(); work.dispose(); assert.throws(() => work.step(1), /disposed/);
});
