import assert from "node:assert/strict";
import test from "node:test";
import { assertHotelSnapshotExtension, HotelSnapshotPublicationError, isHotelSnapshotResultId, certifiedHotelSnapshotContext,
  hasHotelSnapshotCertificate, hotelBusinessSearchContext, HOTEL_SNAPSHOT_CERTIFICATE_KEY, HOTEL_SNAPSHOT_CERTIFICATE } from "./hotelSnapshotPublication";

const first = { id: "kayak-sandbox:00000000-0000-4000-8000-000000000001:a", totalPrice: 301, rate: { room: "King", cancellation: "Free", breakdown: [390, 38, 39] } };
const second = { ...first, id: first.id.replace(":a", ":b"), totalPrice: 522 };
test("a continuation preserves every exact immutable rate while growing", () => {
  assert.doesNotThrow(() => assertHotelSnapshotExtension([first, second], [first]));
  assert.doesNotThrow(() => assertHotelSnapshotExtension([{ rate: first.rate, totalPrice: 301, id: first.id, optional: undefined }], [first]));
});
test("an old subset, changed terms, or duplicate ID cannot certify a replacement", () => {
  for (const [candidate, previous] of [
    [[first], [first, second]],
    [[{ ...first, totalPrice: 302 }], [first]],
    [[{ ...first, rate: { ...first.rate, cancellation: "Nonrefundable" } }], [first]],
    [[first, first], []],
    [[{ ...first, id: "caller-chosen" }], []],
  ] as Array<[unknown[], unknown[]]>) assert.throws(() => assertHotelSnapshotExtension(candidate, previous), HotelSnapshotPublicationError);
});
test("snapshot recognition excludes legacy and caller-looking identifiers", () => {
  assert.equal(isHotelSnapshotResultId(first.id), true);
  for (const id of ["legacy-offer", "kayak-sandbox:missing:a", "kayak-sandbox:00000000-0000-4000-8000-000000000001:"]) assert.equal(isHotelSnapshotResultId(id), false);
});
test("server certificates overwrite reserved input and never enter business criteria", () => {
  const search = { destination: "Synthetic", [HOTEL_SNAPSHOT_CERTIFICATE_KEY]: false };
  const marked = certifiedHotelSnapshotContext(search);
  assert.equal(marked[HOTEL_SNAPSHOT_CERTIFICATE_KEY], HOTEL_SNAPSHOT_CERTIFICATE);
  assert.deepEqual(hotelBusinessSearchContext(marked), { destination: "Synthetic" });
  assert.equal(search[HOTEL_SNAPSHOT_CERTIFICATE_KEY], false);
  for (const value of [null, false, "malformed", HOTEL_SNAPSHOT_CERTIFICATE]) {
    const context = { destination: "Synthetic", [HOTEL_SNAPSHOT_CERTIFICATE_KEY]: value };
    assert.equal(hasHotelSnapshotCertificate(context), true, "a malformed marker cannot restore legacy-only serving");
    assert.deepEqual(hotelBusinessSearchContext(context), { destination: "Synthetic" });
  }
});
