import { createProviderHandoffMetadata } from "../../../../../src/lib/providerHandoffClient";
import { changedJourneySearchFields } from "../../../../../src/lib/journeySearchEdit";
import type { ClientJourneyDecisionType, JourneyFilterGroup, JourneySortMode, JourneySortChoice, JourneyFilterSelection, JourneyObservedResult, JourneySearchEditField } from "../../../../../src/lib/search-journey";
import type { ActivityDiagnostic } from "../../../../../src/shared/activityDiagnostics";

type JourneyDecision = {
  filterGroup?: JourneyFilterGroup;
  sortMode?: JourneySortMode;
  sortChoice?: JourneySortChoice;
  filterSelections?: JourneyFilterSelection[];
  observedResult?: JourneyObservedResult;
  editFields?: JourneySearchEditField[];
};
export type JourneyEvent = JourneyDecision & {
  eventId: string;
  type: "RESULTS_VIEWED" | "FLIGHT_DETAILS_VIEWED" | "OFFER_SELECTED" | "PROVIDER_DEAL_SELECTED" | ClientJourneyDecisionType;
  requestId: string;
  provider?: string;
  /** Safe, bounded reference only on explicit new flight interactions. */
  offerId?: string;
  sourcePage: string;
  flightDetailsRouteOpened?: true;
};
export type JourneyEventResponse = { accepted: boolean; retryable?: boolean };

type Dependencies = {
  context: () => number | null;
  referenceEpoch: () => number;
  createId: () => string;
  send: (event: JourneyEvent, context: number, signal: AbortSignal) => Promise<JourneyEventResponse>;
  schedule?: (callback: () => void, delayMs: number) => () => void;
  diagnose?: ActivityDiagnostic;
};
type PendingEvent = {
  event: JourneyEvent;
  context: number;
  controller: AbortController;
  attempts: number;
  cancelRetry?: () => void;
  immediateRetryAllowed?: boolean;
};

const retryDelays = [250, 1000, 3000];
const maximumSearches = 64;
const maximumEvents = 256;

export function journeySourcePath(value: string) {
  const path = value.split(/[?#]/, 1)[0];
  return path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") && path.length <= 240 ? path : undefined;
}

type NativeSearchParams = Record<string, string | string[] | undefined>;
export function nativeChangedJourneySearchFields(product: "FLIGHT" | "HOTEL" | "CAR", before: NativeSearchParams, after: NativeSearchParams) {
  const searchParams = (values: NativeSearchParams) => {
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(values)) {
      const first = Array.isArray(value) ? value[0] : value;
      if (first !== undefined) search.set(name, first);
    }
    return search;
  };
  return changedJourneySearchFields(product, searchParams(before), searchParams(after));
}

function validRequestId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 100 && value.trim() === value;
}

function retryableFailure(error: unknown) {
  const failure = error as { status?: number; code?: string } | null;
  if (failure?.code === "cancelled" || failure?.code === "configuration") return false;
  return failure?.status === undefined || failure.status === 0 || failure.status === 429 || failure.status >= 500;
}

/** Optional, in-memory delivery only: no events survive a refusal or account change. */
export class JourneyEventCoordinator {
  private context: number | null = null;
  private referenceEpoch: number | undefined;
  private searches = new Set<string>();
  private events = new Map<string, PendingEvent | string>();
  private decisionSequence = 0;
  // Only in-memory promises for the current consent/account generation.
  // Never store analytics payloads on disk or transmit them after withdrawal.
  private deliveries = new Map<PendingEvent, Promise<void>>();

  constructor(private readonly dependencies: Dependencies) {}

  captureContext = () => {
    this.contextChanged();
    return this.context;
  };

  contextChanged = () => {
    const next = this.dependencies.context();
    const epoch = this.dependencies.referenceEpoch();
    const authorityChanged = epoch !== this.referenceEpoch;
    if (next === this.context && !authorityChanged) return;
    for (const [key, pending] of this.events) {
      if (typeof pending === "string") continue;
      pending.cancelRetry?.();
      pending.controller.abort();
      // A focus callback may re-observe visible results on recovery. Keep its
      // bounded marker, and drop every queued payload and user action.
      if (!authorityChanged && pending.event.type === "RESULTS_VIEWED") this.events.set(key, pending.event.eventId);
      else this.events.delete(key);
    }
    this.deliveries.clear();
    if (authorityChanged) {
      this.events.clear();
      this.searches.clear();
      this.referenceEpoch = epoch;
    }
    this.context = next;
  };

  /** Register only the actual response ID, under the consent context that started its search. */
  rememberSearch(requestId: unknown, context: number | null) {
    this.contextChanged();
    if (!validRequestId(requestId) || context === null || context !== this.context) return;
    this.searches.add(requestId);
    if (this.searches.size > maximumSearches) this.searches.delete(this.searches.values().next().value!);
  }

  hasSearch(requestId: string | undefined) {
    this.contextChanged();
    return this.context !== null && validRequestId(requestId) && this.searches.has(requestId);
  }

  resultsViewed(requestId: string | undefined, sourcePage: string, displayedCount: number) {
    if (displayedCount <= 0) return;
    return this.enqueue("RESULTS_VIEWED", requestId, sourcePage);
  }

  offerSelected(requestId: string | undefined, offerId: string, provider: string | undefined, sourcePage: string) {
    if (!offerId) return;
    return this.enqueue("OFFER_SELECTED", requestId, sourcePage, offerId, provider);
  }

  carDetailOfferSelected(requestId: string | undefined, offerId: string, provider?: string) {
    return this.enqueue("OFFER_SELECTED", requestId, "/car-details", offerId, provider, true);
  }

  /** Each committed opening is distinct; the observed quote belongs to the Results card. */
  flightDetailsOpened(requestId: string | undefined, offerId: string, provider: string | undefined,
    occurrenceContext: number | null, observedResult?: JourneyObservedResult) {
    if (!this.matchesOccurrenceContext(occurrenceContext)) return;
    return this.enqueue("FLIGHT_DETAILS_VIEWED", requestId, "/flight-results", offerId, provider, true, { observedResult }, true);
  }

  /** Explicit change to the fare choice, not an automatic initial selection. */
  flightFareSelected(requestId: string | undefined, offerId: string, provider?: string) {
    return this.enqueue("OFFER_SELECTED", requestId, "/flight-details", offerId, provider, true);
  }

  /** Explicit provider option selection, distinct from a View deal handoff. */
  providerDealSelected(requestId: string | undefined, offerId: string, provider?: string) {
    return this.enqueue("PROVIDER_DEAL_SELECTED", requestId, "/flight-details", offerId, provider, true);
  }

  /** Each committed action is distinct; retries keep the same eventId. */
  workflowDecision(type: ClientJourneyDecisionType, requestId: string | undefined, sourcePage: string,
    detail: JourneyDecision & { offerId?: string } = {}, occurrenceContext?: number | null) {
    if (occurrenceContext !== undefined && !this.matchesOccurrenceContext(occurrenceContext)) return;
    const requiresReference = type === "RESULT_DETAILS_OPENED" || type === "RATE_DETAILS_OPENED";
    const invalidFilter = type === "SEARCH_FILTER_APPLIED" ? !detail.filterGroup : Boolean(detail.filterGroup);
    const invalidSort = type === "SEARCH_SORT_CHANGED" ? !detail.sortMode : Boolean(detail.sortMode);
    if (invalidFilter || invalidSort || (type !== "SEARCH_EDIT_APPLIED" && detail.editFields)) {
      this.dependencies.diagnose?.("skipped", "invalid_request");
      return;
    }
    return this.enqueue(type, requestId, sourcePage, detail.offerId ?? "", undefined, requiresReference, detail, true);
  }

  private matchesOccurrenceContext(context: number | null) {
    if (context !== null && context === this.captureContext()) return true;
    this.dependencies.diagnose?.("skipped", context === null ? "identity_unavailable" : "identity_changed");
    return false;
  }

  prepareHandoff(requestId: string | undefined) {
    const context = this.captureContext();
    const epoch = this.referenceEpoch;
    let reportedUnavailable = false;
    return createProviderHandoffMetadata(() => {
      this.contextChanged();
      if (context !== null && context === this.context && epoch === this.referenceEpoch
        && validRequestId(requestId) && this.searches.has(requestId)) return requestId;
      if (!reportedUnavailable) {
        reportedUnavailable = true;
        this.dependencies.diagnose?.("unavailable", this.context === null ? "identity_unavailable" : "search_reference_unavailable");
      }
      return null;
    }, this.dependencies.createId);
  }

  private enqueue(type: JourneyEvent["type"], requestId: string | undefined, sourcePage: string,
    offerId = "", provider?: string, includeOfferReference = false,
    decision: JourneyDecision = {}, allowRepeat = false) {
    this.contextChanged();
    const sourcePath = journeySourcePath(sourcePage);
    if (this.context === null) {
      this.dependencies.diagnose?.("skipped", "identity_unavailable");
      return;
    }
    if (!validRequestId(requestId) || !this.searches.has(requestId)) {
      this.dependencies.diagnose?.("unavailable", "search_reference_unavailable");
      return;
    }
    if (!sourcePath || (includeOfferReference && !/^[A-Za-z0-9._:+~=-]{1,128}$/.test(offerId))) {
      this.dependencies.diagnose?.("skipped", sourcePath ? "result_reference_invalid" : "invalid_request");
      return;
    }
    // Re-renders, reopening cached details and repeated presses on the same offer
    // do not create duplicate funnel steps. Delivery retries retain this UUID.
    const key = JSON.stringify([type, requestId, sourcePath, offerId, provider ?? null, allowRepeat ? ++this.decisionSequence : null]);
    const existing = this.events.get(key);
    if (existing) return typeof existing === "string" ? existing : existing.event.eventId;
    let eventId: string;
    try { eventId = this.dependencies.createId(); }
    catch { return; }
    const pending: PendingEvent = {
      event: {
        eventId, type, requestId, sourcePage: sourcePath,
        ...(type === "FLIGHT_DETAILS_VIEWED" ? { flightDetailsRouteOpened: true } : {}),
        ...(provider?.trim() ? { provider: provider.trim().slice(0, 100) } : {}),
        ...(includeOfferReference ? { offerId } : {}),
        ...(decision.filterGroup ? { filterGroup: decision.filterGroup } : {}),
        ...(decision.sortMode ? { sortMode: decision.sortMode } : {}),
        ...(decision.sortChoice ? { sortChoice: decision.sortChoice } : {}),
        ...(decision.filterSelections ? { filterSelections: decision.filterSelections } : {}),
        ...(decision.observedResult ? { observedResult: decision.observedResult } : {}),
        ...(decision.editFields?.length ? { editFields: decision.editFields } : {}),
      },
      context: this.context,
      controller: new AbortController(),
      attempts: 0,
    };
    this.events.set(key, pending);
    if (this.events.size > maximumEvents) {
      const oldest = this.events.entries().next().value!;
      if (typeof oldest[1] !== "string") {
        oldest[1].cancelRetry?.();
        oldest[1].controller.abort();
      }
      this.events.delete(oldest[0]);
    }
    this.startDelivery(pending);
    return pending.event.eventId;
  }

  private startDelivery(pending: PendingEvent) {
    const task = Promise.resolve().then(() => this.deliver(pending)).catch(() => undefined);
    this.deliveries.set(pending, task);
    void task.then(() => {
      if (this.deliveries.get(pending) === task) this.deliveries.delete(pending);
    });
  }

  /**
   * When iOS opens an external provider, the app may be suspended before
   * optional, already-enqueued result/offer events finish their POST.
   * Give only this search's in-memory deliveries a brief chance to complete.
   * Never delay the provider when consent is absent or tracking is unlinked.
   * A retryable history race may be retried immediately with its original UUID.
   */
  async settleBeforeExternalHandoff(requestId: string | undefined, maxWaitMs = 500): Promise<void> {
    this.contextChanged();
    if (this.context === null || !validRequestId(requestId) || !this.searches.has(requestId)) return;
    const current = this.context;
    // Preserve one absolute bound across *all* retries, rather than resetting
    // the 500ms budget for each attempt.
    const deadline = Date.now() + Math.max(0, Math.min(maxWaitMs, 500));
    while (this.context === current && Date.now() < deadline) {
      for (const pending of this.events.values()) {
        if (typeof pending === "string" || pending.context !== current || pending.event.requestId !== requestId
          || !pending.cancelRetry || !pending.immediateRetryAllowed) continue;
        pending.cancelRetry();
        pending.cancelRetry = undefined;
        pending.immediateRetryAllowed = false;
        this.startDelivery(pending);
      }
      const active = [...this.deliveries.entries()]
        .filter(([pending]) => pending.context === current && pending.event.requestId === requestId)
        .map(([, task]) => task);
      if (!active.length) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.allSettled(active).then(() => undefined),
          new Promise<void>(resolve => { timer = setTimeout(resolve, Math.max(0, deadline - Date.now())); }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
      // An active attempt may have returned "retryable" *while we waited*.
      // Recheck the newly scheduled retry before allowing external navigation.
    }
  }

  private async deliver(pending: PendingEvent) {
    this.contextChanged();
    if (pending.controller.signal.aborted || this.context !== pending.context) return;
    pending.attempts += 1;
    let retryReason: "retryable_response" | "network_error" | "rate_limited" | undefined;
    pending.immediateRetryAllowed = false;
    try {
      const response = await this.dependencies.send(pending.event, pending.context, pending.controller.signal);
      if (!response.accepted && response.retryable === true) retryReason = "retryable_response";
      else if (!response.accepted) this.dependencies.diagnose?.("rejected", "response_rejected");
      // The server explicitly requested a retry (usually a deferred
      // SearchHistory write); it is safe to expedite once before clickout.
      pending.immediateRetryAllowed = retryReason !== undefined;
    } catch (error) {
      // Retain normal backoff for rate limiting, outages and network errors.
      const failure = error as { status?: number; code?: string } | null;
      if (retryableFailure(error)) retryReason = failure?.status === 429 ? "rate_limited" : "network_error";
      else this.dependencies.diagnose?.("rejected", failure?.code === "cancelled" ? "identity_changed" : "invalid_request");
    }
    this.contextChanged();
    const delay = retryDelays[pending.attempts - 1];
    if (!retryReason || pending.controller.signal.aborted || this.context !== pending.context) return;
    if (delay === undefined) {
      this.dependencies.diagnose?.("rejected", "retry_exhausted");
      return;
    }
    this.dependencies.diagnose?.("retry", retryReason);
    const schedule = this.dependencies.schedule ?? ((callback: () => void, delayMs: number) => {
      const timer = setTimeout(callback, delayMs);
      return () => clearTimeout(timer);
    });
    pending.cancelRetry = schedule(() => { pending.cancelRetry = undefined; pending.immediateRetryAllowed = false; this.startDelivery(pending); }, delay);
  }
}
