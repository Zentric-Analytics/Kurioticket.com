import type { PrismaClient } from "@/generated/prisma/client";
import type { OperationalSessionReference } from "@/lib/operationalSearchSession";
import { getOptionalPrisma } from "@/lib/prisma";
import { readStoredHandoffSearchBinding, type HandoffSearchBinding } from "@/services/handoffSearchBinding";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const snapshotUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ttlMs = 30 * 60_000;
// Progressive cursors can return new rates near the end of their bounded
// continuation window. The exact rate cache is still checked at click time.
const progressivePublicationGraceMs = 5 * 60_000;
// Deliberately outside the public hotel/car cache key spaces. Ordinary details
// lookups cannot retrieve this row as inventory. Existing expiry cleanup covers it.
const vertical = "hotel-operational-binding-v1";
function bindingKey(snapshot: string) { return vertical + ":staging:" + snapshot; }

/** Only server-generated KAYAK snapshot IDs, never criteria or supplier row IDs. */
export function kayakHotelSnapshot(result: { id: string; provider: string }): string | undefined {
  if (result.provider !== "KAYAK sandbox" || typeof result.id !== "string" || result.id.length > 4096) return undefined;
  const match = /^kayak-sandbox:([^:]+):[^\s]+$/.exec(result.id);
  return match && snapshotUuid.test(match[1]) ? match[1] : undefined;
}

export function returnedKayakHotelSnapshot(results: ReadonlyArray<{ id: string; provider: string }>): string | undefined {
  const snapshots = new Set<string>();
  for (const result of results) {
    if (result.provider !== "KAYAK sandbox") continue;
    const id = kayakHotelSnapshot(result);
    if (!id) return undefined; // ambiguous/malformed provider inventory
    snapshots.add(id);
  }
  return snapshots.size === 1 ? snapshots.values().next().value : undefined;
}

export type HotelSnapshotHandoffOrigin = {
  binding: HandoffSearchBinding;
  legacyExpiresAt: number;
};

export function readHotelSnapshotHandoffOrigin(value: unknown, snapshot: string): HotelSnapshotHandoffOrigin | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value) || !("snapshot" in value) ||
      value.snapshot !== snapshot || !("binding" in value) || !("legacyExpiresAt" in value)) return;
  const binding = readStoredHandoffSearchBinding(value.binding);
  const legacyExpiresAt = value.legacyExpiresAt;
  if (binding?.originProduct !== "hotel" || binding.environment !== "staging" ||
      typeof legacyExpiresAt !== "number" || !Number.isSafeInteger(legacyExpiresAt) ||
      legacyExpiresAt <= 0 || legacyExpiresAt > binding.expiresAt) return;
  return { binding, legacyExpiresAt };
}

type Database = Pick<PrismaClient, "$transaction">;
export function createHotelOperationalBindingStore(getDatabase: () => Database | null, now = Date.now) {
  function eligible(snapshot: string, session: OperationalSessionReference | null | undefined, at: number): session is OperationalSessionReference {
    return Boolean(snapshotUuid.test(snapshot) && session && session.environment === "staging" &&
      snapshotUuid.test(session.id) && Number.isFinite(session.expiresAt.getTime()) && session.expiresAt.getTime() > at);
  }
  async function remember(snapshot: string, requestId: string, session: OperationalSessionReference | null | undefined, userId: string | null,
    binding?: HandoffSearchBinding, options: { progressive?: boolean; onRemembered?: (expiresAt: number) => void } = {}): Promise<boolean> {
    const at = now();
    if (!snapshotUuid.test(snapshot) || !session || session.environment !== "staging" ||
        !snapshotUuid.test(session.id) || !Number.isFinite(session.expiresAt.getTime()) || !uuid.test(requestId)) return false;
    const resultBinding = binding?.originProduct === "hotel" && binding.requestId === requestId &&
      binding.userId === userId && binding.sessionId === session.id && binding.environment === session.environment &&
      binding.expiresAt > at ? binding : undefined;
    if (binding && !resultBinding) return false;
    if (!resultBinding && !eligible(snapshot, session, at)) return false;
    try {
      const db = getDatabase();
      if (!db) return false;
      const retentionMs = ttlMs + (resultBinding && options.progressive ? progressivePublicationGraceMs : 0);
      const expiresAt = new Date(Math.min(at + retentionMs, resultBinding?.expiresAt ?? session.expiresAt.getTime()));
      // One immutable row per snapshot. Result evidence lives as long as the
      // inventory while the legacy session check keeps its original deadline.
      const inserted = await db.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '750ms'`;
        if (now() >= expiresAt.getTime()) return { count: 0 };
        return tx.providerResultCache.createMany({ data: [{
          cacheKey: bindingKey(snapshot), vertical, resultId: "staging:" + snapshot,
          normalizedResult: { requestId, operationalSessionId: session.id, userId, ...(resultBinding ? {
            operationalSessionExpiresAtMs: session.expiresAt.getTime(), handoffSearchBinding: resultBinding,
          } : {}) },
          expiresAt,
        }], skipDuplicates: true });
      }, { maxWait: 500, timeout: 1000 });
      if (inserted.count !== 1) return false;
      options.onRemembered?.(expiresAt.getTime());
      return true;
    } catch {
      // Cache unavailability must not block valid search inventory.
      return false;
    }
  }
  async function read(snapshot: string, at = now()) {
    if (!snapshotUuid.test(snapshot)) return undefined;
    try {
      const db = getDatabase();
      if (!db) return undefined;
      const row = await db.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '750ms'`;
        return tx.providerResultCache.findUnique({ where: { cacheKey: bindingKey(snapshot) } });
      }, { maxWait: 500, timeout: 1000 });
      if (!row || row.vertical !== vertical || row.resultId !== "staging:" + snapshot) return undefined;
      const expiresAt = row.expiresAt.getTime();
      if (expiresAt <= at) return undefined;
      const value = row.normalizedResult;
      if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
      const binding = readStoredHandoffSearchBinding(value.handoffSearchBinding);
      const handoffSearchBinding = binding?.originProduct === "hotel" && binding.environment === "staging" &&
        binding.expiresAt > at && binding.requestId === value.requestId && binding.sessionId === value.operationalSessionId &&
        binding.userId === value.userId ? binding : undefined;
      return { value, handoffSearchBinding, expiresAt };
    } catch {
      return undefined;
    }
  }
  async function resolveProgressive(snapshot: string, session: OperationalSessionReference | null | undefined, userId: string | null) {
    if (!eligible(snapshot, session, now())) return undefined;
    const row = await read(snapshot);
    const at = now();
    if (!row || row.expiresAt <= at || !eligible(snapshot, session, at)) return undefined;
    const { value, handoffSearchBinding } = row;
    if (value.operationalSessionId !== session.id || value.userId !== userId || typeof value.requestId !== "string" || !uuid.test(value.requestId)) return undefined;
    if (value.operationalSessionExpiresAtMs !== undefined &&
        (typeof value.operationalSessionExpiresAtMs !== "number" || value.operationalSessionExpiresAtMs <= at)) return undefined;
    return { requestId: value.requestId, handoffSearchBinding, expiresAt: row.expiresAt };
  }
  async function resolve(snapshot: string, session: OperationalSessionReference | null | undefined, userId: string | null) {
    return (await resolveProgressive(snapshot, session, userId))?.requestId;
  }
  async function readResultEvidence(result: { id: string; provider: string }, at = now()) {
    const snapshot = kayakHotelSnapshot(result);
    const row = snapshot ? await read(snapshot, at) : undefined;
    return row?.handoffSearchBinding ? { binding: row.handoffSearchBinding, expiresAt: row.expiresAt } : undefined;
  }
  return { remember, resolve, resolveProgressive, readResultEvidence };
}
const bindingStore = createHotelOperationalBindingStore(getOptionalPrisma);
export const rememberHotelOperationalBinding = bindingStore.remember;
export const resolveHotelOperationalBinding = bindingStore.resolve;
export const resolveProgressiveHotelOperationalBinding = bindingStore.resolveProgressive;
export const readHotelHandoffSearchEvidence = bindingStore.readResultEvidence;

/** Bind the existing private compatibility row before embedding its exact cutoff in a publication. */
export async function rememberHotelSnapshotHandoffOrigin(
  snapshot: string, binding: HandoffSearchBinding, session: OperationalSessionReference, progressive = false,
): Promise<HotelSnapshotHandoffOrigin | undefined> {
  let legacyExpiresAt: number | undefined;
  const bound = await rememberHotelOperationalBinding(snapshot, binding.requestId, session, binding.userId, binding, {
    progressive, onRemembered: (expiresAt) => { legacyExpiresAt = expiresAt; },
  });
  return bound && legacyExpiresAt !== undefined ? { binding, legacyExpiresAt } : undefined;
}
