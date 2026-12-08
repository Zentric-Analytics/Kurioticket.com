import assert from "node:assert/strict";
import test from "node:test";
import type { AccountAnalyticsChoice, AccountAnalyticsPreference } from "../../../../../src/lib/accountAnalyticsPreference";
import { JourneyEventCoordinator, type JourneyEvent, type JourneyEventResponse } from "./journeyEventCoordinator";
import { journeyResponseContext, rememberJourneyResponseContext } from "./journeyResponseContext";
import { AccountAnalyticsAuthorityRejected, VisitorIdentityCoordinator, type IdentitySession, type StoredVisitorIdentity } from "./visitorIdentityCoordinator";
import type { ActivityDiagnostic } from "../../../../../src/shared/activityDiagnostics";

const firstAccount = { token: "first-session", user: { id: "first-account" } };
const secondAccount = { token: "second-session", user: { id: "second-account" } };
const searchId = "3f9c2c09-c2b2-4bc4-b0bb-a89f02aac11b";
const nextSearchId = "d425eef9-263a-4c89-9fe9-f61ae2f356a8";
const pausedSearchId = "8eb41b53-c8d0-4ca9-b441-dfc65adbca4f";
const startTime = "2026-12-07T00:00:00.000Z";
const sort = { sortMode: "price", sortChoice: "cheapest" } as const;
const turn = () => new Promise<void>(resolve => setImmediate(resolve));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function harness(initialChoice: AccountAnalyticsChoice = "granted") {
  let stored: StoredVisitorIdentity | null = null;
  let session: IdentitySession = null;
  let tokenSequence = 0;
  let eventSequence = 0;
  let now = Date.parse(startTime);
  const preferences = new Map<string, AccountAnalyticsPreference>();
  const nextReads: Array<Error | Promise<AccountAnalyticsPreference>> = [];
  const nextWrites: Error[] = [];
  const nextVerifications: Array<boolean | Error | Promise<boolean>> = [];
  const nextReplies: Array<JourneyEventResponse | Promise<JourneyEventResponse>> = [];
  const requests: { event: JourneyEvent; context: number; signal: AbortSignal; visitor: string }[] = [];
  const timers: { callback: () => void; cancelled: boolean }[] = [];
  const diagnostics: Parameters<ActivityDiagnostic>[] = [];

  function preference(accountId: string): AccountAnalyticsPreference {
    return preferences.get(accountId) ?? {
      accountId, choice: initialChoice, revision: 1, updatedAt: startTime,
      everGranted: initialChoice === "granted",
    };
  }

  const identity = new VisitorIdentityCoordinator({
    reviewVersion: "test-policy",
    read: async () => stored,
    write: async value => { stored = structuredClone(value); },
    verifyVisitor: async () => {
      const nextVerification = nextVerifications.shift();
      if (nextVerification instanceof Error) throw nextVerification;
      return nextVerification ?? true;
    },
    grant: async token => token ?? String(++tokenSequence).padStart(43, "v"),
    merge: async token => ({ merged: true, visitorToken: token }),
    withdraw: async () => undefined,
    now: () => now,
    readAccountPreference: async ({ user }) => {
      const nextRead = nextReads.shift();
      if (nextRead instanceof Error) throw nextRead;
      return nextRead ?? preference(user.id);
    },
    writeAccountPreference: async ({ user }, revision, choice) => {
      const failure = nextWrites.shift();
      if (failure) throw failure;
      const current = preference(user.id);
      if (current.revision !== revision) return { preference: current, conflict: true };
      if (current.choice === choice) return { preference: current, conflict: false };
      const updated = { ...current, choice, revision: revision + 1, everGranted: current.everGranted || choice === "granted" };
      preferences.set(user.id, updated);
      return { preference: updated, conflict: false };
    },
  });
  const journey = new JourneyEventCoordinator({
    context: identity.trackingContext,
    referenceEpoch: identity.journeyReferenceEpoch,
    diagnose: (...outcome) => { diagnostics.push(outcome); },
    createId: () => `7eebc061-7890-4e95-8efa-${String(++eventSequence).padStart(12, "0")}`,
    send: async (event, context, signal) => {
      const headers = await identity.headers("/api/journey/events", session);
      const visitor = headers["x-kt-visitor"];
      if (!visitor || signal.aborted || identity.trackingContextForHeaders(headers) !== context) return { accepted: false };
      requests.push({ event, context, signal, visitor });
      return nextReplies.shift() ?? { accepted: true };
    },
    schedule: callback => {
      const timer = { callback, cancelled: false };
      timers.push(timer);
      return () => { timer.cancelled = true; };
    },
  });
  identity.subscribe(journey.contextChanged);

  return {
    identity, journey, nextReads, nextWrites, nextVerifications, nextReplies, requests, timers, diagnostics, preference, preferences,
    advanceTime(milliseconds: number) { now += milliseconds; },
    async transition(nextSession: IdentitySession) {
      session = nextSession;
      await identity.transition(nextSession);
    },
    async searchResponse(requestId: string) {
      const headers = await identity.headers("/api/cars/search", session);
      const response = { requestId };
      rememberJourneyResponseContext(response, identity.trackingContextForHeaders(headers));
      return response;
    },
    applyResponse(response: { requestId: string }) {
      journey.rememberSearch(response.requestId, journeyResponseContext(response));
    },
  };
}

test("a failed account-consent read preserves verified search references across recovery without replay", async () => {
  const h = harness();
  await h.transition(firstAccount);
  const originalGeneration = h.journey.captureContext();
  const originalEpoch = h.identity.journeyReferenceEpoch();
  const originalHeaders = await h.identity.headers("/api/cars/search", firstAccount);
  assert.equal(h.identity.trackingContextForHeaders(originalHeaders), originalGeneration);
  h.applyResponse(await h.searchResponse(searchId));
  const delayedResponse = await h.searchResponse(nextSearchId);
  const handoffBeforeFailure = h.journey.prepareHandoff(searchId);
  const originalHandoff = handoffBeforeFailure();
  assert.equal(originalHandoff.requestId, searchId);

  h.journey.resultsViewed(searchId, "/car-results", 2);
  await turn();
  h.nextReplies.push({ accepted: false, retryable: true });
  h.journey.workflowDecision("SEARCH_SORT_CHANGED", searchId, "/car-results", sort);
  await turn();
  assert.equal(h.timers.length, 1);

  h.nextReads.push(new Error("preference connection failed"));
  await h.identity.refresh();
  assert.equal(h.journey.captureContext(), null);
  assert.equal(h.identity.journeyReferenceEpoch(), originalEpoch);
  assert.equal(h.requests[1].signal.aborted, true);
  assert.equal(h.timers[0].cancelled, true);
  assert.deepEqual(await h.identity.headers("/api/journey/events", firstAccount), {});
  h.journey.workflowDecision("RATE_DETAILS_OPENED", searchId, "/car-details", { offerId: "paused-rate" });
  const handoffWhilePaused = h.journey.prepareHandoff(searchId);
  h.nextReads.push(new Error("preference connection still unavailable"));
  const pausedResponse = await h.searchResponse(pausedSearchId);
  assert.deepEqual(handoffBeforeFailure(), { handoffId: originalHandoff.handoffId });
  assert.equal(handoffWhilePaused().requestId, undefined);

  h.nextVerifications.push(new Error("visitor verification unavailable"));
  await h.identity.refresh();
  assert.equal(h.journey.captureContext(), null);
  assert.equal(h.identity.journeyReferenceEpoch(), originalEpoch);
  const pendingVerification = deferred<boolean>();
  h.nextVerifications.push(pendingVerification.promise);
  const revalidating = h.identity.refresh();
  await turn();
  assert.equal(h.journey.captureContext(), null, "recovering the preference alone does not confirm the Visitor");
  pendingVerification.resolve(true);
  await revalidating;
  const recoveredGeneration = h.journey.captureContext();
  assert.notEqual(recoveredGeneration, null);
  assert.notEqual(recoveredGeneration, originalGeneration);
  assert.equal(h.identity.journeyReferenceEpoch(), originalEpoch);
  assert.equal(h.identity.trackingContextForHeaders(originalHeaders), null);
  h.timers[0].callback();
  h.applyResponse(delayedResponse);
  h.applyResponse(pausedResponse);
  h.journey.resultsViewed(searchId, "/car-results", 2);
  h.journey.workflowDecision("RATE_DETAILS_OPENED", searchId, "/car-results", { offerId: "old-presentation" }, originalGeneration);
  h.journey.workflowDecision("RATE_DETAILS_OPENED", searchId, "/car-results", { offerId: "ineligible-presentation" }, null);
  h.journey.workflowDecision("RATE_DETAILS_OPENED", searchId, "/car-results", { offerId: "unsafe/reference" }, recoveredGeneration);
  h.journey.workflowDecision("SEARCH_SORT_CHANGED", searchId, "/car-results", sort);
  h.journey.workflowDecision("RATE_DETAILS_OPENED", searchId, "/car-details", { offerId: "recovered-rate" });
  await turn();

  assert.equal(handoffBeforeFailure().requestId, undefined);
  assert.equal(handoffWhilePaused().requestId, undefined);
  assert.equal(h.journey.prepareHandoff(searchId)().requestId, searchId);
  assert.equal(h.journey.prepareHandoff(nextSearchId)().requestId, undefined);
  assert.equal(h.journey.prepareHandoff(pausedSearchId)().requestId, undefined);
  assert.deepEqual(h.requests.map(({ event }) => [event.type, event.offerId]), [
    ["RESULTS_VIEWED", undefined], ["SEARCH_SORT_CHANGED", undefined],
    ["SEARCH_SORT_CHANGED", undefined], ["RATE_DETAILS_OPENED", "recovered-rate"],
  ]);
  assert.equal(new Set(h.requests.map(({ event }) => event.eventId)).size, 4);
  assert.deepEqual(h.requests.slice(2).map(request => request.context), [recoveredGeneration, recoveredGeneration]);
  assert.ok(h.diagnostics.some(([outcome, reason]) => outcome === "skipped" && reason === "identity_changed"));
  assert.ok(h.diagnostics.some(([outcome, reason]) => outcome === "skipped" && reason === "identity_unavailable"));
  assert.ok(h.diagnostics.some(([outcome, reason]) => outcome === "skipped" && reason === "result_reference_invalid"));
});

test("a confirmed same-choice grant keeps the existing search available for new actions", async () => {
  const h = harness();
  await h.transition(firstAccount);
  h.applyResponse(await h.searchResponse(searchId));
  const epoch = h.identity.journeyReferenceEpoch();
  const revision = h.preference(firstAccount.user.id).revision;

  await h.identity.choose(true);
  assert.equal(h.identity.journeyReferenceEpoch(), epoch);
  assert.equal(h.preference(firstAccount.user.id).revision, revision);
  assert.equal(h.journey.prepareHandoff(searchId)().requestId, searchId);
  h.journey.workflowDecision("SEARCH_SORT_CHANGED", searchId, "/car-results", sort);
  h.journey.workflowDecision("RATE_DETAILS_OPENED", searchId, "/car-details", { offerId: "rate-1" });
  await turn();
  assert.deepEqual(h.requests.map(({ event }) => event.type), ["SEARCH_SORT_CHANGED", "RATE_DETAILS_OPENED"]);
});

test("an explicit refusal during an offline preference refresh discards the former authority immediately", async () => {
  const h = harness();
  await h.transition(firstAccount);
  h.applyResponse(await h.searchResponse(searchId));
  const epoch = h.identity.journeyReferenceEpoch();
  h.nextReads.push(new Error("offline"));
  await h.identity.refresh();
  h.nextWrites.push(new Error("offline"));
  await assert.rejects(h.identity.choose(false), /offline/);
  assert.notEqual(h.identity.journeyReferenceEpoch(), epoch);
  assert.equal(h.journey.captureContext(), null);

  await h.identity.refresh();
  assert.equal(h.preference(firstAccount.user.id).choice, "declined");
  assert.equal(h.journey.captureContext(), null);
  await h.identity.choose(true);
  assert.ok(h.journey.captureContext() !== null);
  assert.equal(h.journey.hasSearch(searchId), false);
});

test("a rejected account authority and an older preference response cannot restore the previous search", async () => {
  const h = harness();
  await h.transition(firstAccount);
  h.applyResponse(await h.searchResponse(searchId));
  const epoch = h.identity.journeyReferenceEpoch();
  const preference = h.preference(firstAccount.user.id);
  h.nextReads.push(new AccountAnalyticsAuthorityRejected());
  await h.identity.refresh();
  assert.notEqual(h.identity.journeyReferenceEpoch(), epoch);
  assert.equal(h.journey.captureContext(), null);

  h.nextReads.push(Promise.resolve({ ...preference, revision: 0, choice: null, updatedAt: null }));
  await h.identity.refresh();
  assert.equal(h.journey.captureContext(), null);
  await h.identity.refresh();
  assert.ok(h.journey.captureContext() !== null);
  assert.equal(h.journey.hasSearch(searchId), false);
});

test("temporary ordinary session storage unavailability fails closed and permits later verified actions", async () => {
  const h = harness();
  await h.transition(firstAccount);
  h.applyResponse(await h.searchResponse(searchId));
  const beforeFailure = h.journey.captureContext();
  h.identity.sessionUnavailable();
  assert.equal(h.journey.captureContext(), null);
  assert.equal(h.journey.prepareHandoff(searchId)().requestId, undefined);
  h.journey.workflowDecision("RATE_DETAILS_OPENED", searchId, "/car-details", { offerId: "blocked-rate" });

  await h.transition(firstAccount);
  assert.notEqual(h.journey.captureContext(), beforeFailure);
  assert.equal(h.journey.prepareHandoff(searchId)().requestId, searchId);
  h.journey.workflowDecision("RATE_DETAILS_OPENED", searchId, "/car-details", { offerId: "verified-rate" });
  await turn();
  assert.deepEqual(h.requests.map(({ event }) => event.offerId), ["verified-rate"]);
});

test("a replacement Visitor during revalidation invalidates the previous search references", async () => {
  const h = harness();
  await h.transition(firstAccount);
  const priorResponse = await h.searchResponse(searchId);
  h.applyResponse(priorResponse);
  const priorEpoch = h.identity.journeyReferenceEpoch();
  const priorHandoff = h.journey.prepareHandoff(searchId);
  assert.equal(priorHandoff().requestId, searchId);

  h.nextReads.push(new Error("preference connection failed"));
  await h.identity.refresh();
  h.nextVerifications.push(false);
  await h.identity.refresh();
  assert.notEqual(h.identity.journeyReferenceEpoch(), priorEpoch);
  h.applyResponse(priorResponse);
  h.journey.workflowDecision("RATE_DETAILS_OPENED", searchId, "/car-details", { offerId: "former-visitor-rate" });
  assert.equal(priorHandoff().requestId, undefined);
  assert.equal(h.journey.prepareHandoff(searchId)().requestId, undefined);

  h.applyResponse(await h.searchResponse(nextSearchId));
  h.journey.workflowDecision("RATE_DETAILS_OPENED", nextSearchId, "/car-details", { offerId: "new-visitor-rate" });
  await turn();
  assert.deepEqual(h.requests.map(({ event }) => event.offerId), ["new-visitor-rate"]);
});

test("a newer confirmed grant revision cannot retain the earlier search context", async () => {
  const h = harness();
  await h.transition(firstAccount);
  const priorResponse = await h.searchResponse(searchId);
  h.applyResponse(priorResponse);
  const priorEpoch = h.identity.journeyReferenceEpoch();

  const oldPreference = h.preference(firstAccount.user.id);
  h.preferences.set(firstAccount.user.id, { ...oldPreference, revision: oldPreference.revision + 2 });
  await h.identity.refresh();

  assert.notEqual(h.identity.journeyReferenceEpoch(), priorEpoch);
  h.applyResponse(priorResponse);
  assert.equal(h.journey.prepareHandoff(searchId)().requestId, undefined);
  h.journey.workflowDecision("SEARCH_SORT_CHANGED", searchId, "/car-results", sort);
  await turn();
  assert.equal(h.requests.length, 0);
});

test("refusal and withdrawal purge prior search context, and regrant only tracks new searches", async () => {
  const h = harness("declined");
  await h.transition(firstAccount);
  const refusedResponse = await h.searchResponse(searchId);
  h.applyResponse(refusedResponse);
  h.journey.workflowDecision("SEARCH_SORT_CHANGED", searchId, "/car-results", sort);
  assert.equal(h.journey.prepareHandoff(searchId)().requestId, undefined);

  await h.identity.choose(true);
  h.applyResponse(refusedResponse);
  h.journey.workflowDecision("RATE_DETAILS_OPENED", searchId, "/car-details", { offerId: "refused-rate" });
  await turn();
  assert.equal(h.requests.length, 0);

  const consentedResponse = await h.searchResponse(nextSearchId);
  h.applyResponse(consentedResponse);
  const prepared = h.journey.prepareHandoff(nextSearchId);
  const handoffId = prepared().handoffId;
  assert.equal(prepared().requestId, nextSearchId);
  h.nextReplies.push({ accepted: false, retryable: true });
  h.journey.workflowDecision("SEARCH_SORT_CHANGED", nextSearchId, "/car-results", sort);
  await turn();
  assert.equal(h.requests.length, 1);
  assert.equal(h.timers.length, 1);

  await h.identity.choose(false);
  assert.equal(h.requests[0].signal.aborted, true);
  assert.equal(h.timers[0].cancelled, true);
  assert.deepEqual(prepared(), { handoffId });
  await h.identity.choose(true);
  h.applyResponse(consentedResponse);
  h.journey.workflowDecision("RATE_DETAILS_OPENED", nextSearchId, "/car-details", { offerId: "withdrawn-rate" });
  await turn();
  assert.equal(h.requests.length, 1);
  assert.deepEqual(prepared(), { handoffId });
});

test("switching accounts invalidates late search, consent, and delivery responses", async () => {
  const h = harness();
  await h.transition(firstAccount);
  const firstResponse = await h.searchResponse(searchId);
  h.applyResponse(firstResponse);
  const prepared = h.journey.prepareHandoff(searchId);
  const pendingDelivery = deferred<JourneyEventResponse>();
  h.nextReplies.push(pendingDelivery.promise);
  h.journey.workflowDecision("SEARCH_SORT_CHANGED", searchId, "/car-results", sort);
  await turn();
  assert.equal(h.requests.length, 1);

  const pendingPreference = deferred<AccountAnalyticsPreference>();
  h.nextReads.push(pendingPreference.promise);
  const refreshing = h.identity.refresh();
  await turn();
  const switching = h.transition(secondAccount);
  await turn();
  pendingPreference.resolve(h.preference(firstAccount.user.id));
  await Promise.all([refreshing, switching]);
  pendingDelivery.resolve({ accepted: false, retryable: true });
  h.applyResponse(firstResponse);
  h.journey.workflowDecision("RATE_DETAILS_OPENED", searchId, "/car-details", { offerId: "former-account-rate" });
  assert.equal(prepared().requestId, undefined);
  h.applyResponse(await h.searchResponse(nextSearchId));
  h.journey.workflowDecision("RATE_DETAILS_OPENED", nextSearchId, "/car-details", { offerId: "current-account-rate" });
  await turn();

  assert.equal(h.requests[0].signal.aborted, true);
  assert.deepEqual(h.timers, []);
  assert.deepEqual(h.requests.map(request => request.event.requestId), [searchId, nextSearchId]);
  assert.notEqual(h.requests[0].visitor, h.requests[1].visitor);
});

test("session expiry invalidates optional search activity even if the same account returns", async () => {
  const h = harness();
  await h.transition({ ...firstAccount, expires: "2026-12-07T00:00:10.000Z" });
  const originalResponse = await h.searchResponse(searchId);
  h.applyResponse(originalResponse);
  const prepared = h.journey.prepareHandoff(searchId);
  assert.equal(prepared().requestId, searchId);

  h.advanceTime(10_001);
  assert.equal(h.journey.captureContext(), null);
  assert.equal(prepared().requestId, undefined);
  h.journey.workflowDecision("SEARCH_SORT_CHANGED", searchId, "/car-results", sort);
  await h.transition({ ...firstAccount, token: "new-session" });
  h.applyResponse(originalResponse);
  h.journey.workflowDecision("RATE_DETAILS_OPENED", searchId, "/car-details", { offerId: "expired-session-rate" });
  await turn();
  assert.equal(h.requests.length, 0);
  assert.equal(prepared().requestId, undefined);
});

test("a guest grant cannot relabel an earlier unconsented search", async () => {
  const h = harness();
  await h.transition(null);
  await h.identity.choose(false);
  const refusedResponse = await h.searchResponse(searchId);
  h.applyResponse(refusedResponse);
  h.journey.workflowDecision("SEARCH_SORT_CHANGED", searchId, "/car-results", sort);
  assert.equal(h.journey.prepareHandoff(searchId)().requestId, undefined);

  await h.identity.choose(true);
  h.applyResponse(refusedResponse);
  assert.equal(h.journey.prepareHandoff(searchId)().requestId, undefined);
  h.applyResponse(await h.searchResponse(nextSearchId));
  assert.equal(h.journey.prepareHandoff(nextSearchId)().requestId, nextSearchId);
  h.journey.workflowDecision("SEARCH_SORT_CHANGED", nextSearchId, "/car-results", sort);
  await turn();
  assert.deepEqual(h.requests.map(({ event }) => event.requestId), [nextSearchId]);
});
