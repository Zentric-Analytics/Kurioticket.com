import type { Prisma } from "@/generated/prisma/client";
import { carPriceAlertOfferSchema, type CarPriceAlertOfferScope } from "@/lib/price-alerts/carPriceAlerts";
import { safeSavedResultReference } from "@/lib/savedActivityMetadata";
import { readStoredHandoffSearchBinding } from "@/services/handoffSearchBinding";
import { hasSavedSearchPublication, hasSavedSearchResultPublication, type SavedSearchPublicationScope } from "@/services/savedSearchResultPublication";

export type PriceAlertResultEvidence = { resultId: string; offerId?: string; providerName?: string };
type Scope = SavedSearchPublicationScope & {
  searchQuery: unknown;
  occurredAt: Date;
  now: Date;
  resultEvidence?: PriceAlertResultEvidence;
  observedResultId?: string | null;
};
type EvidenceDatabase = Pick<Prisma.TransactionClient, "$queryRaw" | "providerResultCache">;

function object(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

function label(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function hasCarOfferPublication(tx: EvidenceDatabase, scope: Scope, selected: CarPriceAlertOfferScope): Promise<boolean> {
  const bindingId = object(scope.searchQuery)?.handoffBindingId;
  if (typeof bindingId !== "string") return false;
  const row = await tx.providerResultCache.findUnique({
    where: { cacheKey: `car:${selected.resultId}` },
    select: { resultId: true, vertical: true, expiresAt: true, createdAt: true, searchContext: true, normalizedResult: true },
  });
  if (!row || row.vertical !== "car" || row.resultId !== selected.resultId || row.expiresAt <= scope.now || row.createdAt > scope.occurredAt) return false;
  // A bound Car cache row's context, expiry and rate set cannot be replaced
  // by another search. Unbound rows and compatible cohorts don't prove this.
  const binding = readStoredHandoffSearchBinding(object(row.searchContext)?.handoffSearchBinding);
  if (!binding || binding.bindingId !== bindingId || binding.requestId !== scope.requestId || binding.originProduct !== "car"
    || binding.userId !== scope.userId || binding.environment !== scope.environment || binding.packageComponent
    || binding.expiresAt <= scope.now.getTime()) return false;
  const result = object(row.normalizedResult);
  if (result?.id !== selected.resultId || !Array.isArray(result.offers)) return false;
  const rates = result.offers.map(object).filter(rate => rate?.id === selected.offerId);
  if (rates.length !== 1) return false;
  const provider = label(rates[0]?.bookingProviderName) || label(rates[0]?.rentalCompanyName);
  return provider.toLowerCase() === selected.providerName.toLowerCase();
}

/** Called only after verifying the exact canonical search and current consent.
 * An alert's itinerary can be valid even if its optional publication proof is absent. */
export async function hasPriceAlertPublicationEvidence(tx: EvidenceDatabase, scope: Scope): Promise<boolean> {
  if (scope.occurredAt > scope.now) return false;
  const { observedResultId: observed, resultEvidence } = scope;
  if (observed != null && safeSavedResultReference(observed) !== observed) return false;
  const expected = resultEvidence && safeSavedResultReference(resultEvidence.resultId);
  if ((resultEvidence && !expected) || (observed != null && expected && observed !== expected)) return false;
  if (scope.product === "FLIGHT" && observed == null && !expected) return hasSavedSearchPublication(tx, scope);
  const resultId = observed ?? expected;
  if (!resultId || (scope.product !== "FLIGHT" && (resultId !== expected || observed == null))) return false;
  if (!await hasSavedSearchResultPublication(tx, { ...scope, resultId })) return false;
  if (scope.product !== "CAR") return true;
  const selected = carPriceAlertOfferSchema.safeParse(resultEvidence);
  return selected.success && hasCarOfferPublication(tx, scope, selected.data);
}
