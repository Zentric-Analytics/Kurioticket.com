import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("car save state delegates to the account-backed canonical repository", () => {
  const source = readFileSync("src/features/search/carSavedState.ts", "utf8");
  assert.match(source, /useSavedSelection/);
  assert.doesNotMatch(source, /useSavedAccountRefresh|\.refresh\(/);
  assert.match(source, /carSavedSignature\(result, searchParams\)/);
  assert.match(source, /value\.cars\.has\(signature\)/);
  assert.match(source, /toggleCar\(result, searchParams, journeyRequestId/);
  assert.match(source, /typeof searchParams\.journeyRequestId === "string"/);
  assert.doesNotMatch(source, /new Set/);
});
