"use client";

import { createSubmissionResults } from "@/shared/search/submissionResults";
import type { CanonicalPackageSearchResponse } from "@/services/travel/packageOrchestrator";
import { resolveSearchRequestId } from "@/lib/search-journey";
import { buildDealsSearchFingerprint } from "./dealsTripPlan";
import type { DealsProduct, DealsSearch } from "./dealsSearchParams";

type PackageResponse = CanonicalPackageSearchResponse & { requestId: string };
const results = createSubmissionResults<PackageResponse>(5 * 60_000);
const directSubmissions = new Map<string, string>();

function packageSubmissionId(search: DealsSearch, staged: boolean) {
  if (search.submissionId) return search.submissionId;
  // Old links omit the submission ID. Keep their results together in this tab.
  const key = `${staged ? "staged" : "all"}:${buildDealsSearchFingerprint(search)}`;
  const existing = directSubmissions.get(key);
  if (existing) return existing;
  const id = resolveSearchRequestId(null);
  if (directSubmissions.size >= 16) directSubmissions.delete(directSubmissions.keys().next().value!);
  directSubmissions.set(key, id);
  return id;
}

export function loadPackageSearch(search: DealsSearch, stage?: DealsProduct, retry = false, hotelOnly = false) {
  const id = packageSubmissionId(search, Boolean(stage || hotelOnly));
  const { submissionId: _submissionId, ...query } = search;
  const scope = stage ?? (hotelOnly ? "hotel-only" : "all");
  return results.get(`${id}:${scope}`, async () => {
    const response = await fetch("/api/packages/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-search-request-id": id, ...(stage || hotelOnly ? { "x-sandbox-results-policy": "1" } : {}) },
      body: JSON.stringify(stage || hotelOnly ? { ...query, journey: "staged", stage } : query),
      signal: AbortSignal.timeout(60_000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(response.status === 429 ? "rate" : data.error || "Package search unavailable");
    return data as PackageResponse;
  }, () => true, retry);
}

export function guidedPackageStage(search: DealsSearch, product: DealsProduct, retry = false) {
  return loadPackageSearch(search, product, retry).then(data => {
    const component = data.components[product];
    const ok = component && component.status !== "unavailable";
    return Response.json({ ...component, requestId: component?.correlationProof ? component.requestId : data.requestId }, { status: ok ? 200 : 503 });
  });
}
