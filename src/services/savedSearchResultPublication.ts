import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { safeSavedResultReference } from "@/lib/savedActivityMetadata";
import type { PublicEnvironment } from "@/lib/stagingSafety";

export const savedSearchResultPublicationVertical = "saved-search-result-publication-v1";
const lifetimeMs = 30 * 60_000;
const resultLimit = 4096;
const maxBatchIndex = 199;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type SavedResultPublication = {
  results: readonly { id: string }[];
  publishedAt: Date;
  generation?: string;
  batchIndex?: number;
};

export type SavedSearchPublicationScope = {
  searchHistoryId: string;
  requestId: string;
  product: "FLIGHT" | "HOTEL" | "CAR";
  environment: PublicEnvironment;
  userId: string;
  visitorId: string;
};

type Progressive = { generation: string; batches: number[]; finalBatch?: number; finalPublishedAt?: number };
type Publication = { owner: string; members: Record<string, number>; progressive?: Progressive; unfinished?: boolean };

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function ownerKey(scope: SavedSearchPublicationScope) {
  return digest(JSON.stringify([savedSearchResultPublicationVertical, scope.searchHistoryId, scope.requestId,
    scope.product, scope.environment, scope.userId, scope.visitorId]));
}

function rowKey(historyId: string) {
  return `${savedSearchResultPublicationVertical}:${historyId}`;
}

function parsePublication(value: unknown, owner: string): Publication | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entry = value as Publication;
  return entry.owner === owner && entry.members && typeof entry.members === "object" && !Array.isArray(entry.members) ? entry : null;
}

/** Called under the exact history request lock with fresh registered consent.
 * This receives only the results admitted to a particular public response. */
export async function writeSavedSearchResultPublication(
  tx: Prisma.TransactionClient, scope: SavedSearchPublicationScope, publication: SavedResultPublication,
  options: { initialize: boolean; completed: boolean; now: Date },
) {
  const publishedAt = publication.publishedAt.getTime();
  const cutoff = new Date(publishedAt + lifetimeMs);
  if (!Number.isFinite(publishedAt) || publishedAt > options.now.getTime() || cutoff <= options.now
    || !uuid.test(scope.requestId)) return false;

  const { generation, batchIndex } = publication;
  if (generation !== undefined && (scope.product !== "HOTEL" || !uuid.test(generation) || typeof batchIndex !== "number"
    || !Number.isInteger(batchIndex) || batchIndex < 0 || batchIndex > maxBatchIndex)) return false;
  if (generation === undefined && (batchIndex !== undefined || !options.initialize || !publication.results.length)) return false;

  const cacheKey = rowKey(scope.searchHistoryId);
  const owner = ownerKey(scope);
  const row = await tx.providerResultCache.findUnique({ where: { cacheKey }, select: { expiresAt: true, normalizedResult: true } });
  const existing = row ? parsePublication(row.normalizedResult, owner) : null;
  const generationKey = generation === undefined ? undefined : digest(generation);
  if (row && (!generationKey || existing?.progressive?.generation !== generationKey || row.expiresAt <= options.now)) return false;
  if (!row && !options.initialize) return false;

  const members = existing?.members ?? {};
  let count = Object.keys(members).length;
  for (const result of publication.results.slice(0, resultLimit)) {
    const normalized = safeSavedResultReference(result.id);
    if (!normalized) continue;
    const reference = digest(normalized);
    const previous = members[reference];
    if (typeof previous === "number") members[reference] = Math.min(previous, publishedAt);
    else if (count < resultLimit) {
      members[reference] = publishedAt;
      count++;
    }
  }

  const payload: Publication = { owner, members };
  if (generationKey && batchIndex !== undefined) {
    const batches = [...new Set([...(existing?.progressive?.batches ?? []), batchIndex])];
    const previousFinal = existing?.progressive?.finalBatch;
    const finalBatch = options.completed ? Math.max(batchIndex, previousFinal ?? -1) : previousFinal;
    const priorFinalTime = existing?.progressive?.finalPublishedAt;
    const finalPublishedAt = options.completed ? Math.min(publishedAt, priorFinalTime ?? publishedAt) : priorFinalTime;
    payload.progressive = { generation: generationKey, batches,
      ...(finalBatch === undefined ? {} : { finalBatch, finalPublishedAt }) };
    if (finalBatch !== undefined) payload.unfinished = batches.filter(index => index <= finalBatch).length < finalBatch + 1;
  }
  const expiresAt = row && row.expiresAt < cutoff ? row.expiresAt : cutoff;
  const normalizedResult = payload as Prisma.InputJsonValue;
  if (row) await tx.providerResultCache.update({ where: { cacheKey }, data: { expiresAt, normalizedResult } });
  else await tx.providerResultCache.create({ data: {
    cacheKey, vertical: savedSearchResultPublicationVertical, resultId: scope.searchHistoryId, expiresAt, normalizedResult,
  } });
  return true;
}

export async function hasSavedSearchResultPublication(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">, scope: SavedSearchPublicationScope & { resultId: string; occurredAt: Date; now: Date },
): Promise<boolean> {
  const [row] = await tx.$queryRaw<Array<{ publishedAt: number | null }>>`
    SELECT "normalizedResult"->'members'->${digest(scope.resultId)}::text AS "publishedAt"
    FROM "ProviderResultCache"
    WHERE "cacheKey" = ${rowKey(scope.searchHistoryId)} AND "expiresAt" > ${scope.now}
      AND "normalizedResult"->>'owner' = ${ownerKey(scope)}
  `;
  return typeof row?.publishedAt === "number" && row.publishedAt <= scope.occurredAt.getTime();
}

/** An itinerary-wide action needs evidence of displayed inventory without
 * attributing the action to any one of the published results. */
export async function hasSavedSearchPublication(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">, scope: SavedSearchPublicationScope & { occurredAt: Date; now: Date },
): Promise<boolean> {
  const [row] = await tx.$queryRaw<Array<{ published: boolean }>>`
    SELECT jsonb_path_exists("normalizedResult", '$.members.* ? (@ <= $occurredAt)'::jsonpath,
      jsonb_build_object('occurredAt', ${scope.occurredAt.getTime()}::bigint)) AS published
    FROM "ProviderResultCache"
    WHERE "cacheKey" = ${rowKey(scope.searchHistoryId)} AND "expiresAt" > ${scope.now}
      AND "normalizedResult"->>'owner' = ${ownerKey(scope)}
  `;
  return row?.published === true;
}

/** A terminal progressive callback can commit before one of its earlier pages.
 * Only a mutation that preceded the terminal response can wait. */
export async function hasUnfinishedSavedSearchResultPublication(
  tx: Prisma.TransactionClient, scope: SavedSearchPublicationScope & { occurredAt: Date; now: Date },
): Promise<boolean> {
  if (scope.product !== "HOTEL") return false;
  const [row] = await tx.$queryRaw<Array<{ finalPublishedAt: number | null }>>`
    SELECT "normalizedResult"->'progressive'->'finalPublishedAt' AS "finalPublishedAt"
    FROM "ProviderResultCache"
    WHERE "cacheKey" = ${rowKey(scope.searchHistoryId)} AND "expiresAt" > ${scope.now}
      AND "normalizedResult"->>'owner' = ${ownerKey(scope)}
      AND "normalizedResult"->'unfinished' = 'true'::jsonb
  `;
  return typeof row?.finalPublishedAt === "number" && scope.occurredAt.getTime() <= row.finalPublishedAt;
}
