import { AsyncLocalStorage } from "node:async_hooks";
import { createSearchDiagnostics, type SearchDiagnosticProduct, type SearchDiagnosticMetrics } from "@/shared/search/diagnostics";
import { observeNativeSoftware } from "./nativeSoftwareObservation";
const context = new AsyncLocalStorage<ReturnType<typeof createSearchDiagnostics>>();
const cacheContext = new AsyncLocalStorage<Pick<SearchDiagnosticMetrics, "stage" | "required">>();
export function withSearchDiagnosticContext<T>(product: SearchDiagnosticProduct, requestId: string | undefined, task: () => Promise<T>, relatedRequestId?: string, request?: Request): Promise<T> {
  const trace = createSearchDiagnostics(product, requestId, "server", { span: "service" });
  trace("admission");
  observeNativeSoftware(request, { kind: "search", product, requestId });
  if (relatedRequestId && relatedRequestId !== requestId) trace("correlation", { relatedRequestId });
  return context.run(trace, task);
}
export function withCacheDiagnosticStage<T>(stage: "cohort" | "individual-rows" | "cleanup", required: boolean | undefined, task: () => T): T {
  return cacheContext.run({ stage, required }, task);
}
export function currentSearchDiagnostics() {
  const trace = context.getStore();
  const cache = cacheContext.getStore();
  if (!trace || !cache) return trace;
  return ((phase, metrics = {}) => trace(phase, { ...metrics, ...cache })) as ReturnType<typeof createSearchDiagnostics>;
}
