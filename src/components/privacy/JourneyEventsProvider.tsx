"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import { usePathname } from "next/navigation";
import { createPageViewCapture, isCustomerPackageStagePath, isRestrictedWebSignIn } from "@/lib/pageViewCatalog";
import { analyticsConsentAccountKey, analyticsConsentChangedEvent, browserAllowsAnalytics, getConfirmedBrowserAnalyticsProof, getConfirmedBrowserAnalyticsSignal, isAnalyticsConsentStorageEvent, setBrowserAnalyticsAccount, setBrowserAnalyticsConfirmation } from "@/lib/analyticsConsentClient";
import { deliverCustomerActivity } from "@/lib/customerActivityDelivery";
import { createDetailsJourneyOpenings, createJourneyEventSender, forgetJourneySelections, isJourneyResultReference, journeyRequestId } from "@/lib/journeyEventClient";
import { createProviderHandoffMetadata, type ProviderHandoffMetadataReader } from "@/lib/providerHandoffClient";
import type { ClientJourneyDecisionType, JourneyFilterGroup, JourneySortMode, JourneySortChoice, JourneyFilterSelection, JourneyObservedResult, JourneySearchEditField } from "@/lib/search-journey";

type Recorder = {
  resultsViewed: (requestId: string | null) => void;
  observeCommittedPackageStage: (stage: string, pageInstance: string | null) => void;
  offerSelected: (product: "flight" | "hotel" | "car", resultId: string, provider?: string, requestId?: string | null, offerId?: string) => void;
  providerDealSelected: (requestId: string | null, offerId: string, provider: string) => void;
  detailsOpeningHref: (product: "flight" | "hotel", resultId: string, requestId: string | null, href: string, scope?: string) => string;
  commitDetailsOpening: (product: "flight" | "hotel", resultId: string, scope?: string) => void;
  observeDetailsOpening: (product: "flight" | "hotel", resultId: string, detail: { offerId: string; observedResult?: JourneyObservedResult }, scope?: string) => void;
  captureDetailsRequest: (product: "flight" | "hotel", resultId: string, scope?: string) => () => string | null;
  forgetDetailsContext: (product: "flight" | "hotel" | "car", resultId: string) => void;
  prepareHandoff: (product: "flight" | "hotel", resultId: string) => ProviderHandoffMetadataReader;
  interactionRequestId: (product: "flight" | "hotel" | "car", resultId: string, explicit?: string | null, detailsScope?: string) => string | null;
  workflowDecision: (type: ClientJourneyDecisionType, requestId: string | null | undefined, detail?: {
    sourcePage?: string; offerId?: string; filterGroup?: JourneyFilterGroup; sortMode?: JourneySortMode; sortChoice?: JourneySortChoice; filterSelections?: JourneyFilterSelection[]; observedResult?: JourneyObservedResult;
    editFields?: JourneySearchEditField[];
  }) => boolean;
};
const browserActionId = () => crypto.randomUUID();
const quiet: Recorder = { resultsViewed: () => undefined, observeCommittedPackageStage: () => undefined, offerSelected: () => undefined, providerDealSelected: () => undefined, detailsOpeningHref: (_product, _resultId, _requestId, href) => href, commitDetailsOpening: () => undefined, observeDetailsOpening: () => undefined, captureDetailsRequest: () => () => null, forgetDetailsContext: () => undefined, prepareHandoff: () => createProviderHandoffMetadata(() => null, browserActionId), interactionRequestId: () => null, workflowDecision: () => false };
const JourneyEventsContext = createContext<Recorder>(quiet);

function subscribeVisibility(notify: () => void) {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
}
const pageIsVisible = () => document.visibilityState === "visible";
const serverVisibility = () => false;

/** Keep valid user-action delivery alive across internal navigation, but never across an account/consent change. */
export function JourneyEventsProvider({ children }: { children: ReactNode }) {
  const { data: session, status } = useSession();
  const actor = analyticsConsentAccountKey(status, session?.user);
  const accountSession = actor && actor !== "guest" ? session?.user?.accountSessionId : undefined;
  const previousActor = useRef(actor);
  const [confirmation, setConfirmation] = useState<{ signal: AbortSignal | null; version: number }>({ signal: null, version: 0 });
  const [restoredVisit, setRestoredVisit] = useState(0);
  const visible = useSyncExternalStore(subscribeVisibility, pageIsVisible, serverVisibility);
  const pageContext = `${confirmation.version}:${restoredVisit}`;
  const pathname = usePathname();
  const [observePage] = useState(() => createPageViewCapture(() => crypto.randomUUID()));
  const [sender] = useState(() => createJourneyEventSender({
    request: (url, init) => fetch(url, init),
    allowed: () => getConfirmedBrowserAnalyticsSignal() !== null,
    confirmationProof: getConfirmedBrowserAnalyticsProof,
    eventId: () => typeof crypto.randomUUID === "function" ? crypto.randomUUID() : "",
  }));
  const [detailsOpenings] = useState(() => createDetailsJourneyOpenings({
    location: () => window.location,
    history: () => window.history,
    consent: getConfirmedBrowserAnalyticsSignal,
    id: browserActionId,
  }));

  useLayoutEffect(() => {
    if (actor && previousActor.current && previousActor.current !== actor) {
      try { forgetJourneySelections(window.sessionStorage); } catch { /* Optional storage. */ }
    }
    if (actor) previousActor.current = actor;
    setBrowserAnalyticsAccount(actor);
    sender.setContext(actor);
    sender.setConsent(false);
    return () => {
      setBrowserAnalyticsAccount(null);
      sender.setContext(null);
    };
  }, [actor, sender]);

  useLayoutEffect(() => () => detailsOpenings.clear(), [actor, accountSession, detailsOpenings]);

  useEffect(() => {
    function setConsent(enabled: boolean, proof?: unknown) {
      if (!browserAllowsAnalytics()) {
        try { forgetJourneySelections(window.sessionStorage); } catch { /* Optional storage. */ }
      }
      const previousSignal = getConfirmedBrowserAnalyticsSignal();
      setBrowserAnalyticsConfirmation(actor, enabled, proof);
      const signal = getConfirmedBrowserAnalyticsSignal();
      if (!signal || (previousSignal && signal !== previousSignal)) {
        detailsOpenings.clear();
        if (previousSignal) sender.setConsent(false);
      }
      sender.setConsent(signal !== null);
      setConfirmation(previous => previous.signal === signal ? previous : { signal, version: previous.version + 1 });
    }
    function changed(event: Event) {
      if (event instanceof CustomEvent && event.detail?.confirmed === true) {
        if (event.detail.accountKey === actor) setConsent(true, event.detail.proof);
      } else setConsent(false);
    }
    function storage(event: StorageEvent) {
      if (!isAnalyticsConsentStorageEvent(event)) return;
      // Another tab's grant still needs this tab's canonical identity synchronization.
      setConsent(false);
    }
    window.addEventListener(analyticsConsentChangedEvent, changed);
    window.addEventListener("storage", storage);
    return () => {
      sender.setConsent(false);
      window.removeEventListener(analyticsConsentChangedEvent, changed);
      window.removeEventListener("storage", storage);
    };
  }, [actor, detailsOpenings, sender]);

  useEffect(() => {
    function restored(event: PageTransitionEvent) {
      if (event.persisted) setRestoredVisit(previous => previous + 1);
    }
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);

  // Observe the currently visible, allowlisted route only after canonical
  // visitor consent is confirmed. Do not replay routes viewed before consent.
  useEffect(() => {
    const signal = getConfirmedBrowserAnalyticsSignal();
    if (typeof crypto.randomUUID !== "function") return;
    // Guided stage content must resolve before the package shell observes it.
    if (isCustomerPackageStagePath(pathname)) return;
    const event = observePage({
      requestId: new URLSearchParams(window.location.search).get("requestId"),
      pathname: isRestrictedWebSignIn(pathname, window.location.search, window.location.origin) ? null : pathname,
      transport: "web", context: signal && signal === confirmation.signal ? pageContext : null, visible,
    });
    if (event && signal) deliverCustomerActivity("/api/activity/page-views", event, signal);
  }, [actor, confirmation.signal, pathname, pageContext, visible, observePage]);

  // Refresh observers after a consent change. A visible result can be observed
  // starting at confirmation. Actions are eligible only when performed after it.
  const recorder: Recorder = !actor ? quiet : {
    observeCommittedPackageStage(stage, pageInstance) {
      const signal = getConfirmedBrowserAnalyticsSignal();
      const currentPath = window.location.pathname;
      if (!signal || signal !== confirmation.signal || pathname !== currentPath || typeof crypto.randomUUID !== "function"
        || !isCustomerPackageStagePath(currentPath, stage)) return;
      const event = observePage({ pathname: currentPath, transport: "web", context: pageContext, visible, pageInstance });
      if (event) deliverCustomerActivity("/api/activity/page-views", event, signal);
    },
    interactionRequestId(product, resultId, explicit, detailsScope) {
      if (!getConfirmedBrowserAnalyticsSignal()) return null;
      return explicit !== undefined ? journeyRequestId(explicit)
        : product === "car" ? null : detailsOpenings.requestId(product, resultId, detailsScope);
    },
    captureDetailsRequest(product, resultId, scope) {
      const context = sender.captureContext();
      const openingId = detailsOpenings.openingId(product, resultId, scope);
      let eligible = context !== null && openingId !== null;
      return () => {
        eligible = eligible && sender.captureContext() === context && openingId === detailsOpenings.openingId(product, resultId, scope);
        return eligible ? detailsOpenings.requestId(product, resultId, scope) : null;
      };
    },
    prepareHandoff(product, resultId) {
      return createProviderHandoffMetadata(recorder.captureDetailsRequest(product, resultId), browserActionId);
    },
    resultsViewed(requestId) {
      const signal = getConfirmedBrowserAnalyticsSignal();
      if (!requestId || !signal || signal !== confirmation.signal || !visible || typeof crypto.randomUUID !== "function") return;
      sender.send({ type: "RESULTS_VIEWED", requestId, sourcePage: window.location.pathname });
      if (isCustomerPackageStagePath(window.location.pathname)) return;
      const event = observePage({ pathname: window.location.pathname, transport: "web", context: pageContext, visible, requestId });
      if (event) deliverCustomerActivity("/api/activity/page-views", event, signal);
    },
    workflowDecision(type, requestId, detail) {
      if (!visible || !getConfirmedBrowserAnalyticsSignal()) return false;
      const verifiedRequestId = journeyRequestId(requestId);
      if (!verifiedRequestId || (detail?.offerId && !isJourneyResultReference(detail.offerId))) return false;
      return sender.send({ type, requestId: verifiedRequestId, sourcePage: detail?.sourcePage ?? window.location.pathname,
        ...(detail?.offerId ? { offerId: detail.offerId } : {}),
        ...(detail?.filterGroup ? { filterGroup: detail.filterGroup } : {}),
        ...(detail?.sortMode ? { sortMode: detail.sortMode } : {}),
        ...(detail?.sortChoice ? { sortChoice: detail.sortChoice } : {}),
        ...(detail?.filterSelections ? { filterSelections: detail.filterSelections } : {}),
        ...(detail?.editFields?.length ? { editFields: detail.editFields } : {}),
        ...(detail?.observedResult ? { observedResult: detail.observedResult } : {}) });
    },
    detailsOpeningHref(product, resultId, requestId, href, scope) {
      return visible ? detailsOpenings.href(product, resultId, requestId, href, scope) : href;
    },
    commitDetailsOpening(product, resultId, scope) {
      // The App Router treats a hash as a scroll target. This temporary hash
      // has no element, so apply normal new-page scroll on its first cleanup.
      if (detailsOpenings.commit(product, resultId, scope)) window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    },
    observeDetailsOpening(product, resultId, detail, scope) {
      detailsOpenings.observe(product, resultId, scope, requestId => recorder.workflowDecision("RESULT_DETAILS_OPENED", requestId, detail));
    },
    forgetDetailsContext(product, resultId) {
      if (product !== "car") detailsOpenings.forget(product, resultId);
    },
    offerSelected(product, resultId, provider, explicitRequestId, offerId) {
      if (!visible || !getConfirmedBrowserAnalyticsSignal()) return;
      const requestId = recorder.interactionRequestId(product, resultId, explicitRequestId);
      if (!requestId || (offerId && !isJourneyResultReference(offerId))) return;
      sender.send({ type: "OFFER_SELECTED", requestId, provider, ...(offerId ? { offerId } : {}), sourcePage: window.location.pathname });
    },
    providerDealSelected(requestId, offerId, provider) {
      if (!visible || !getConfirmedBrowserAnalyticsSignal() || !requestId || !isJourneyResultReference(offerId)) return;
      sender.send({ type: "PROVIDER_DEAL_SELECTED", requestId, offerId, provider, sourcePage: window.location.pathname });
    },
  };

  return <JourneyEventsContext.Provider value={recorder}>{children}</JourneyEventsContext.Provider>;
}

export const useJourneyEvents = () => useContext(JourneyEventsContext);
