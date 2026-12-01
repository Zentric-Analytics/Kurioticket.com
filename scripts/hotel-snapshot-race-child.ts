import assert from "node:assert/strict";
import { getPrisma } from "../src/lib/prisma";
import { rememberHotelSearchCohort } from "../src/services/travel/providerResultCache";
import { HotelSnapshotPublicationError } from "../src/services/travel/hotelSnapshotPublication";
import type { HotelSearchParams, NormalizedHotelResult } from "../src/lib/types";

// Test-only child: a separate cache gate models a separate serving process.
assert.ok(process.env.CI === "true" && process.env.GITHUB_ACTIONS === "true", "Only isolated CI is permitted");
assert.ok(process.env.DATABASE_URL === "postgresql://postgres:postgres@127.0.0.1:5432/kurioticket_cache_test", "Only the disposable cache test database is permitted");
assert.ok(process.send && process.connected, "The controlled parent IPC channel is required");

type Input = { key: string; results: NormalizedHotelResult[]; search: HotelSearchParams };
let resume!: () => void;
const resumed = new Promise<void>(resolve => { resume = resolve; });
let input!: (value: Input) => void;
const initialized = new Promise<Input>(resolve => { input = resolve; });
process.on("message", (message: { kind?: string; value?: Input }) => {
  if (message.kind === "init" && message.value) input(message.value);
  if (message.kind === "resume") resume();
});
const watchdog = setTimeout(() => { process.exitCode = 1; process.disconnect(); }, 20_000);

void (async () => {
  const setup = await initialized;
  const db = getPrisma();
  let paused = false;
  const instrumented = db.$extends({ query: { providerResultCache: {
    async findUnique({ args, query }) {
      const row = await query(args);
      if (!paused && args.where.cacheKey === setup.key) {
        paused = true;
        process.send!({ kind: "captured" });
        await resumed;
      }
      return row;
    },
  } } });
  (globalThis as unknown as { kurioticketPrisma: ReturnType<typeof getPrisma> }).kurioticketPrisma = instrumented as unknown as ReturnType<typeof getPrisma>;
  try {
    await rememberHotelSearchCohort(setup.results, setup.search);
    process.send!({ kind: "completed", rejected: false });
  } catch (error) {
    process.send!({ kind: "completed", rejected: error instanceof HotelSnapshotPublicationError });
    if (!(error instanceof HotelSnapshotPublicationError)) process.exitCode = 1;
  } finally {
    await db.$disconnect();
    clearTimeout(watchdog);
    process.disconnect();
  }
})().catch(() => { clearTimeout(watchdog); process.exitCode = 1; if (process.connected) process.disconnect(); });
