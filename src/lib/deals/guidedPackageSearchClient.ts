"use client";

import { createSubmissionResults } from "@/shared/search/submissionResults";
import type { CanonicalPackageSearchResponse } from "@/services/travel/packageOrchestrator";
import { journeyRequestId } from "@/lib/journeyEventClient";
import { resolveSearchRequestId } from "@/lib/search-journey";
import { packageContinuityHeader, readResultHandoffAuthorization, resultHandoffProtocol, resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import { buildDealsSearchFingerprint } from "./dealsTripPlan";
import type { DealsProduct, DealsSearch } from "./dealsSearchParams";
import { activePackageContinuity, packageContinuityGeneration } from "./packageContinuityClient";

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
  const query = { ...search };
  delete query.submissionId;
  const scope = stage ?? (hotelOnly ? "hotel-only" : "all");
  const generation = packageContinuityGeneration();
  return results.get(`${generation}:${id}:${scope}`, async () => {
    const continuation = stage ? activePackageContinuity(id) : undefined;
    const response = await fetch("/api/packages/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-search-request-id": id,
        ...(stage || hotelOnly ? { "x-sandbox-results-policy": "1" } : {}),
        ...(stage ? { [resultHandoffProtocolHeader]: resultHandoffProtocol } : {}),
        ...(continuation ? { [packageContinuityHeader]: continuation } : {}),
      },
      body: JSON.stringify(stage || hotelOnly ? { ...query, journey: "staged", stage } : query),
      signal: AbortSignal.timeout(60_000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(response.status === 429 ? "rate" : data.error || "Package search unavailable");
    if (generation !== packageContinuityGeneration()) throw new Error("Package search ownership changed");
    if (stage && response.headers.has(packageContinuityHeader)) activePackageContinuity(id, response.headers.get(packageContinuityHeader));
    return data as PackageResponse;
  }, () => true, retry);
}

export function guidedPackageStage(search: DealsSearch, product: DealsProduct, retry = false) {
  return loadPackageSearch(search, product, retry).then(data => {
    const component = data.components[product];
    const ok = component && component.status !== "unavailable";
    const componentId = journeyRequestId(component?.requestId);
    const parentId = journeyRequestId(data.requestId);
    const hasProof = typeof component?.correlationProof === "string" && component.correlationProof.length > 0
      || readResultHandoffAuthorization(component) !== undefined;
    // The parent accounts for the Package search. Shared results surfaces use
    // this response only for activities belonging to the exact component.
    const requestId = ok && hasProof && parentId && componentId !== parentId ? componentId : null;
    return Response.json({ ...component, requestId }, { status: ok ? 200 : 503 });
  });
}

export function guidedPackageDetailsScope(search: DealsSearch) {
  return `package:${journeyRequestId(search.submissionId) ?? "direct"}`;
}

export function transferPackageHandoff(product: DealsProduct, id: string, href: string, authorization: string) {
  try {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = "/api/packages/handoff-transfer";
    form.target = "_blank";
    form.rel = "noopener noreferrer";
    form.hidden = true;
    for (const [name, value] of Object.entries({ product, id, href, authorization, attempt: crypto.randomUUID() })) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      form.append(input);
    }
    document.body.append(form);
    try { form.submit(); }
    finally { form.remove(); }
    return true;
  } catch { return false; }
}
