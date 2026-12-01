import assert from "node:assert/strict";
import test from "node:test";
import { nativeTravelApiHarness } from "./testsupport/travelApiHarness";
const id = "e920ef92-db0f-4959-9262-1657fd404d23";
const input = { id: "private-offer", destination: "private-destination", checkIn: "2026-12-25", checkOut: "2026-12-29", guests: 2, rooms: 1 };

test("local details correlation cannot alter URL, headers, body, session or response", async () => {
  const events: Record<string, unknown>[] = [];
  const respond = async () => Response.json({ hotel: { id: input.id } });
  const baseline = nativeTravelApiHarness("android", "0.3.0", undefined, respond);
  const candidate = nativeTravelApiHarness("android", "0.3.0", undefined, respond, { performanceSink: e => events.push(e) });
  assert.deepEqual(await candidate.api.hotelDetails(input, { diagnosticRequestId: id }), await baseline.api.hotelDetails(input));
  assert.equal(candidate.calls[0].url, baseline.calls[0].url);
  assert.deepEqual({ ...candidate.calls[0].init.headers }, { ...baseline.calls[0].init.headers });
  assert.equal(candidate.calls[0].init.body, baseline.calls[0].init.body);
  assert.ok(events.some(e => e.phase === "preparation-complete"));
  assert.ok(events.some(e => e.phase === "fetch-start"));
  assert.ok(events.every(e => e.requestId === id));
  assert.doesNotMatch(JSON.stringify(events), /private|test-session|Bearer|Authorization|2026-12/);
});

test("throwing diagnostic sink preserves successful hotel search and authentication", async () => {
  const candidate = nativeTravelApiHarness("android", "0.3.0", undefined, undefined, { performanceSink: () => { throw Error("sink failed"); } });
  const result = await candidate.api.searchHotelsProgressive({}, null, { requestId: id });
  assert.equal(result.status, "empty"); assert.equal(candidate.calls.length, 1);
  assert.equal((candidate.calls[0].init.headers as Record<string, string>).Authorization, "Bearer test-session");
});

test("production and web hotel requests emit no new performance events", async () => {
  for (const [platform, base] of [["android", "https://kurioticket.com"], ["ios", "https://kurioticket.com"], ["web", "https://staging.kurioticket.com"]]) {
    const events: Record<string, unknown>[] = [];
    const candidate = nativeTravelApiHarness(platform, "0.3.0", base, undefined, { performanceSink: event => events.push(event) });
    await candidate.api.hotelDetails(input, { diagnosticRequestId: id });
    assert.equal(candidate.calls.length, 1);
    assert.equal(events.length, 0);
  }
});
