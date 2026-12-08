import { isDeepStrictEqual } from "node:util";
import type { Prisma } from "@/generated/prisma/client";
import { productionSandboxInventory } from "@/lib/productionSandboxPolicy";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import { readStoredHandoffSearchBinding } from "@/services/handoffSearchBinding";
import { readTravelResultGeneration } from "@/services/travelResultProvenance";
import { hasDisplayOnlyInventory } from "@/shared/presentation/sandboxInventory";

const refreshScope = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const flightCachePublicationSelect = {
  publicResultId: true, normalizedResult: true, searchContext: true, expiresAt: true, createdAt: true,
} satisfies Prisma.FlightResultCacheSelect;

type FlightCacheRow = Prisma.FlightResultCacheGetPayload<{ select: typeof flightCachePublicationSelect }>;
type FlightResultObservation = {
  requestId: string;
  userId: string;
  environment: PublicEnvironment;
  handoffBindingId: string;
  resultId: string;
  occurredAt: Date;
  now: Date;
};

function jsonRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

function authorizedCachePublication(row: FlightCacheRow | null, resultId: string, liveAt: Date) {
  if (!row || row.publicResultId !== resultId || row.expiresAt <= liveAt
    || productionSandboxInventory(row.normalizedResult) || hasDisplayOnlyInventory(row.normalizedResult)) return null;
  const offer = jsonRecord(row.normalizedResult);
  if (offer?.id !== resultId || offer.provider !== "Duffel") return null;
  const context = jsonRecord(row.searchContext);
  const binding = readStoredHandoffSearchBinding(context?.handoffSearchBinding);
  const publication = jsonRecord(context?.flightPublication);
  if (!binding || publication?.version !== 1 || publication.resultId !== resultId || publication.bindingId !== binding.bindingId) return null;
  const generation = readTravelResultGeneration(publication);
  if (!generation) return null;
  const scope = publication.authorizationScope;
  const detailsPublished = publication.savedDetailsPublished === true || (typeof scope === "string" && refreshScope.test(scope));
  if (generation.refreshedFrom ? !detailsPublished : scope !== "search") return null;
  return { binding, generation, createdAt: row.createdAt };
}

/** Saved Flight details use a newly-issued fare ID. Accept only an authorized
 * descendant from the original registered search's exact committed cache. */
export async function hasSavedFlightDetailsPublication(
  tx: Pick<Prisma.TransactionClient, "flightResultCache">,
  { requestId, userId, environment, handoffBindingId, resultId, occurredAt, now }: FlightResultObservation,
): Promise<boolean> {
  // A hashed opaque reference cannot address this cache. Duffel public fare
  // IDs are ordinary bounded literals and can be looked up without decoding.
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(resultId) || occurredAt > now) return false;
  const read = (publicResultId: string) =>
    tx.flightResultCache.findUnique({ where: { publicResultId }, select: flightCachePublicationSelect });
  const child = authorizedCachePublication(await read(resultId), resultId, now);
  const parentReference = child?.generation.refreshedFrom;
  if (!child || !parentReference || parentReference.resultId === resultId || child.createdAt > occurredAt) return false;
  const { binding } = child;
  if (binding.originProduct !== "flight" || binding.requestId !== requestId || binding.bindingId !== handoffBindingId
    || binding.userId !== userId || binding.environment !== environment || binding.expiresAt <= now.getTime()) return false;

  // The source fare had to be valid when the provider published its child.
  // The child and search binding must independently still be live.
  const parent = authorizedCachePublication(await read(parentReference.resultId), parentReference.resultId, child.createdAt);
  return Boolean(parent && parent.createdAt <= child.createdAt && parent.generation.id === parentReference.generationId
    && isDeepStrictEqual(parent.binding, binding));
}
