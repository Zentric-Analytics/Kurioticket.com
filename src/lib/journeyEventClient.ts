import { customerJourneySourcePath, isCustomerPackageStagePath } from "./pageViewCatalog";
import { analyticsConfirmationHeader } from "./visitor-consent-constants";
import type { ClientJourneyEventType, JourneyFilterGroup, JourneySortMode, JourneySortChoice, JourneyFilterSelection, JourneyObservedResult, JourneySearchEditField } from "./search-journey";

export type WebJourneyEvent = {
  type: ClientJourneyEventType;
  requestId: string;
  provider?: string;
  sourcePage?: string;
  offerId?: string;
  filterGroup?: JourneyFilterGroup;
  sortMode?: JourneySortMode;
  sortChoice?: JourneySortChoice;
  filterSelections?: JourneyFilterSelection[];
  editFields?: JourneySearchEditField[];
  observedResult?: JourneyObservedResult;
};
type Timer = ReturnType<typeof setTimeout>;
type Dependencies = {
  request: (url: string, init: RequestInit) => Promise<Response>;
  allowed: () => boolean;
  confirmationProof?: () => string | null;
  eventId: () => string;
  schedule?: (callback: () => void, delay: number) => Timer;
  cancel?: (timer: Timer) => void;
};
type Pending = {
  payload: WebJourneyEvent & { eventId: string };
  proof?: string;
  context: string;
  generation: number;
  attempts: number;
  waiting: boolean;
  timer?: Timer;
  controller?: AbortController;
};
const retryDelays = [250, 1000, 3000];
const maximumPendingEvents = 128;
const confirmationWaitMs = 30_000;

export function journeyRequestId(value: unknown): string | null {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) ? value.toLowerCase() : null;
}

export function isJourneyResultReference(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:+~=-]{1,128}$/.test(value);
}

export function journeySourcePath(value: string): string | undefined {
  const path = value.split(/[?#]/, 1)[0];
  return customerJourneySourcePath(path, "web");
}

/** Optional delivery is bounded, never awaited by navigation, and uses only a first-party endpoint. */
export function createJourneyEventSender(dependencies: Dependencies) {
  const schedule = dependencies.schedule ?? setTimeout;
  const cancel = dependencies.cancel ?? clearTimeout;
  const pending = new Set<Pending>();
  // Observations survive suspension and withdrawal. A cached display must not
  // become a new impression merely because consent or the session changed.
  const viewed = new Set<string>();
  let context: string | null = null;
  let consent = false;
  let generation = 0;

  function cancelPending() {
    generation += 1;
    for (const event of pending) {
      if (event.timer !== undefined) cancel(event.timer);
      event.controller?.abort();
    }
    pending.clear();
  }

  const current = (event: Pending) => pending.has(event) && event.generation === generation
    && context === event.context && consent && dependencies.allowed()
    && (!dependencies.confirmationProof || event.proof === dependencies.confirmationProof());

  async function attempt(event: Pending) {
    if (!current(event)) { pending.delete(event); return; }
    event.attempts += 1;
    const controller = new AbortController();
    event.controller = controller;
    const timeout = schedule(() => controller.abort(), 5000);
    let retry = false;
    try {
      const response = await dependencies.request("/api/journey/events", {
        method: "POST", credentials: "same-origin", cache: "no-store", keepalive: true, referrerPolicy: "origin",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", Accept: "application/json", ...(event.proof ? { [analyticsConfirmationHeader]: event.proof } : {}) },
        body: JSON.stringify(event.payload),
      });
      if (response.ok) {
        const body = await response.json() as { accepted?: boolean; retryable?: boolean };
        retry = body.accepted !== true && body.retryable === true;
      } else retry = response.status === 429 || response.status >= 500;
    } catch {
      retry = true;
    } finally {
      cancel(timeout);
      event.controller = undefined;
    }
    if (!current(event)) { pending.delete(event); return; }
    const delay = retryDelays[event.attempts - 1];
    if (retry && delay !== undefined) event.timer = schedule(() => { event.timer = undefined; void attempt(event); }, delay);
    else pending.delete(event);
  }

  return {
    /** Local generation only: never serialized or used as an identity credential. */
    captureContext() {
      return context && consent && dependencies.allowed() ? generation : null;
    },
    setContext(next: string | null) {
      if (next === context) return;
      cancelPending();
      consent = false;
      context = next;
    },
    setConsent(enabled: boolean) {
      const allowed = dependencies.allowed();
      if (!enabled || !allowed) {
        consent = false;
        cancelPending();
        return;
      }
      consent = true;
      for (const event of pending) {
        if (!event.waiting) continue;
        if (event.timer !== undefined) cancel(event.timer);
        event.timer = undefined;
        event.waiting = false;
        void attempt(event);
      }
    },
    send(input: WebJourneyEvent) {
      const requestId = journeyRequestId(input.requestId);
      if (!context || !requestId) return false;
      if (input.type === "RESULTS_VIEWED") {
        if (viewed.has(requestId)) return false;
        while (viewed.size >= 256) viewed.delete(viewed.values().next().value!);
        viewed.add(requestId);
      }
      if (!dependencies.allowed() || pending.size >= maximumPendingEvents) return false;
      const proof = dependencies.confirmationProof?.();
      if (dependencies.confirmationProof && !proof) return false;
      let eventId: string;
      try { eventId = dependencies.eventId(); } catch { return false; }
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(eventId)) return false;
      const sourcePage = input.sourcePage ? journeySourcePath(input.sourcePage) : undefined;
      const provider = input.provider?.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 100) || undefined;
      const event: Pending = {
        payload: { eventId, type: input.type, requestId, ...(provider ? { provider } : {}), ...(sourcePage ? { sourcePage } : {}),
          ...(input.offerId ? { offerId: input.offerId } : {}),
          ...(input.filterGroup ? { filterGroup: input.filterGroup } : {}),
          ...(input.sortMode ? { sortMode: input.sortMode } : {}),
          ...(input.sortChoice ? { sortChoice: input.sortChoice } : {}),
          ...(input.filterSelections ? { filterSelections: input.filterSelections } : {}),
          ...(input.editFields?.length ? { editFields: input.editFields } : {}),
          ...(input.observedResult ? { observedResult: input.observedResult } : {}) },
        context, generation, attempts: 0, waiting: !consent, ...(proof ? { proof } : {}),
      };
      pending.add(event);
      if (consent) void attempt(event);
      else event.timer = schedule(() => { pending.delete(event); }, confirmationWaitMs);
      return true;
    },
  };
}

export function displayedJourneyRequest(input: {
  response: { searchKey: string; requestId: string | null } | null;
  currentSearchKey: string;
  loading: boolean;
  error: string;
  visibleCount: number;
}) {
  return !input.loading && !input.error && input.visibleCount > 0
    && input.response?.searchKey === input.currentSearchKey ? input.response.requestId : null;
}

type DetailsProduct = "flight" | "hotel";
const detailsOpeningFragment = "#kt-opening-";
const detailsOpeningHistoryKey = "kurioticketDetailsOpening";
const detailsOpeningLifetime = 30 * 60_000;
const maximumDetailsOpenings = 64;

export function shareableDetailsUrl(href: string) {
  const url = new URL(href);
  if (url.hash.startsWith(detailsOpeningFragment) && journeyRequestId(url.hash.slice(detailsOpeningFragment.length))) url.hash = "";
  return url.href;
}

type DetailsOpening = {
  requestId: string;
  product: DetailsProduct;
  resultId: string;
  scope?: string;
  destination: string;
  consent: AbortSignal;
  expiresAt: number;
  committed: boolean;
  observed: boolean;
};

/** Keep an optional receipt in this document for each actual detail entry. The
 * temporary fragment identifies the exact navigation without sending Analytics
 * data to Next or the address reached by sharing a committed detail. */
export function createDetailsJourneyOpenings({
  location, history, consent, id, now = Date.now,
}: {
  location: () => Pick<Location, "href" | "pathname" | "search" | "hash">;
  history: () => Pick<History, "state" | "replaceState">;
  consent: () => AbortSignal | null;
  id: () => string;
  now?: () => number;
}) {
  const openings = new Map<string, DetailsOpening>();
  const destinationOf = (url: Pick<URL, "pathname" | "search">) => url.pathname + url.search;
  const usable = (opening: DetailsOpening | undefined): opening is DetailsOpening => Boolean(
    opening && opening.expiresAt > now() && opening.consent === consent() && !opening.consent.aborted,
  );
  const matches = (opening: DetailsOpening, product: DetailsProduct, resultId: string, scope?: string) =>
    opening.product === product && opening.resultId === resultId && opening.scope === scope
    && opening.destination === destinationOf(location());

  function active(product: DetailsProduct, resultId: string, scope?: string) {
    const openingId: unknown = history().state?.[detailsOpeningHistoryKey];
    if (typeof openingId !== "string" || location().hash.startsWith(detailsOpeningFragment)) return null;
    const opening = openings.get(openingId);
    return usable(opening) && opening.committed && matches(opening, product, resultId, scope)
      ? { openingId, opening } : null;
  }

  return {
    clear() { openings.clear(); },
    href(product: DetailsProduct, resultId: string, requestId: string | null, href: string, scope?: string) {
      const reference = journeyRequestId(requestId);
      const signal = consent();
      if (!reference || !signal || signal.aborted || !resultId || resultId.length > 4096 || /[\u0000-\u001f\u007f]/.test(resultId)) return href;
      try {
        const from = location();
        const target = new URL(href, from.href);
        if (target.origin !== new URL(from.href).origin || target.hash) return href;
        if (scope === undefined) {
          const prefix = `/${product}s`;
          if (from.pathname !== `${prefix}/results` || !target.pathname.startsWith(`${prefix}/details/`)) return href;
        } else {
          const sourceSubmission = new URL(from.href).searchParams.get("submissionId");
          const destinationSubmission = target.searchParams.get("submissionId");
          const expected = scope.startsWith("package:") && journeyRequestId(scope.slice("package:".length));
          if (!isCustomerPackageStagePath(from.pathname, `${product}-results`)
            || !isCustomerPackageStagePath(target.pathname, `${product}-details`)
            || (scope === "package:direct" ? sourceSubmission !== null || destinationSubmission !== null
              : !expected || journeyRequestId(sourceSubmission) !== expected || journeyRequestId(destinationSubmission) !== expected)) return href;
        }
        const openingId = journeyRequestId(id());
        if (!openingId || openings.has(openingId)) return href;
        for (const [key, opening] of openings) if (!usable(opening)) openings.delete(key);
        if (openings.size >= maximumDetailsOpenings) {
          const oldest = openings.keys().next().value;
          if (oldest) openings.delete(oldest);
        }
        const destination = destinationOf(target);
        openings.set(openingId, { requestId: reference, product, resultId, scope, destination, consent: signal,
          expiresAt: now() + detailsOpeningLifetime, committed: false, observed: false });
        return destination + detailsOpeningFragment + openingId;
      } catch {
        return href;
      }
    },
    commit(product: DetailsProduct, resultId: string, scope?: string) {
      const current = location();
      if (!current.hash.startsWith(detailsOpeningFragment)) return;
      const openingId = journeyRequestId(current.hash.slice(detailsOpeningFragment.length));
      if (!openingId) return;
      const opening = openings.get(openingId);
      if (usable(opening) && !opening.committed && !matches(opening, product, resultId, scope)) return;
      try {
        const entry = history();
        const alreadyCommittedHere = entry.state?.[detailsOpeningHistoryKey] === openingId;
        const state = { ...entry.state };
        // Let the App Router's History API integration synchronize the clean
        // URL and carry its own current router state into the replaced entry.
        delete state.__NA;
        delete state._N;
        delete state.__PRIVATE_NEXTJS_INTERNALS_TREE;
        delete state[detailsOpeningHistoryKey];
        if (usable(opening) && !opening.committed) {
          entry.replaceState({ ...state, [detailsOpeningHistoryKey]: openingId }, "", destinationOf(current));
          opening.committed = true;
          return true;
        } else if (alreadyCommittedHere && usable(opening) && opening.committed
          && matches(opening, product, resultId, scope)) {
          // The router may repeat its own canonical URL after the same commit.
          entry.replaceState({ ...state, [detailsOpeningHistoryKey]: openingId }, "", destinationOf(current));
        } else {
          entry.replaceState(state, "", destinationOf(current));
          return !alreadyCommittedHere;
        }
      } catch { /* An optional history receipt must not obstruct details. */ }
    },
    requestId(product: DetailsProduct, resultId: string, scope?: string) {
      return active(product, resultId, scope)?.opening.requestId ?? null;
    },
    openingId(product: DetailsProduct, resultId: string, scope?: string) {
      return active(product, resultId, scope)?.openingId ?? null;
    },
    observe(product: DetailsProduct, resultId: string, scope: string | undefined, send: (requestId: string) => boolean) {
      const opened = active(product, resultId, scope)?.opening;
      if (opened && !opened.observed && send(opened.requestId)) opened.observed = true;
    },
    forget(product: DetailsProduct, resultId: string, scope?: string) {
      const opened = active(product, resultId, scope);
      if (opened) openings.delete(opened.openingId);
    },
  };
}

const selectedContextPrefix = "kurioticket:journey-selection:";

/** Remove historical per-result context left by an earlier web bundle. */
export function forgetJourneySelections(storage: Pick<Storage, "length" | "key" | "removeItem">) {
  try {
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const key = storage.key(index);
      if (key?.startsWith(selectedContextPrefix)) storage.removeItem(key);
    }
  } catch { /* Unavailable optional storage cannot affect account or consent changes. */ }
}
