import { createSubmissionResults } from "../../../../src/shared/search/submissionResults";
import { abortTravelRequest, travelAbortReason, describeTransportFailure } from "./travelTransportFailure";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { URL as NodeURL } from "node:url";
import test from "node:test";
import ts from "typescript";
import { createSearchDiagnostics, measureSearchPreparation } from "../../../../src/shared/search/diagnostics";
import { previewSoftwareHeaders } from "../diagnostics/softwareReport";
import { createProviderHandoffMetadata, type ProviderHandoffMetadataReader } from "../../../../src/lib/providerHandoffClient";
import { customerAccountActivityHeader } from "../../../../src/lib/customerAccountActivity";
import * as resultHandoffWire from "../../../../src/lib/resultHandoffAuthorizationWire";
import * as savedMutationWire from "../../../../src/shared/savedMutationProtocol";
import * as priceAlertMutationWire from "../../../../src/shared/priceAlertMutationProtocol";
import { createNativeActivityDelivery } from "../features/privacy/nativeActivityDelivery";
import { createNativeHotelPerformance } from "../../../../src/shared/search/nativeHotelPerformance";
import { JourneyEventCoordinator } from "../features/privacy/journeyEventCoordinator";

const searchId = "78e1de9e-6dfe-494f-9fdb-83726d83bf64";
const otherSearchId = "78e1de9e-6dfe-494f-9fdb-83726d83bf65";
const receipt = "46080b3a-d572-400e-bd8a-7de5d07cb2a5";
const resultProof = "a".repeat(43);
const otherResultProof = "b".repeat(43);
type RedirectOptions = { handoff?: ProviderHandoffMetadataReader; operationalRequestId?: string; nativePackageStaging?: boolean };
type Session = { user: { id: string }; token: string } | null;
type SearchReply = {
  id?: string;
  sessionId?: string;
  sessionRemainingMs?: number;
  proof?: string;
  proofLifetimeMs?: number;
  serverClockOffsetMs?: number;
  authorizationLifetimeMs?: number;
  resultId?: string | null;
  packageContinuity?: boolean;
  wait?: Promise<void>;
  onStart?: () => void;
};

function fixture(platform: "ios" | "android" = "ios", { registered = true, analytics = true } = {}) {
  let context: number | null = analytics ? 1 : null;
  let onIdentity: () => void = () => undefined;
  let failRequest = false;
  let now = Date.now();
  let session: Session = registered ? { user: { id: "original-account" }, token: "test-session" } : null;
  let sessionListener: ((next: Session) => void) | undefined;
  const setSession = (next: Session) => { session = next; sessionListener?.(next); };
  const searchReplies: SearchReply[] = [];
  const credential = `v2.78e1de9e-6dfe-494f-9fdb-83726d83bf64.${now + 30 * 60_000}.staging.${platform}.${"a".repeat(43)}`;
  const calls: Array<{ url: string; body: Record<string, unknown>; headers: Record<string, string> }> = [];
  const coordinator = new JourneyEventCoordinator({ context: () => context, referenceEpoch: () => context ?? 0, createId: () => receipt, send: async () => ({ accepted: true }) });
  coordinator.rememberSearch(searchId, coordinator.captureContext());
  const dependencies: Record<string, unknown> = {
    "../diagnostics/nativeHotelPerformance": { nativeHotelPerformance: () => createNativeHotelPerformance(undefined, { platform, apiBaseUrl: "", operation: "request" }) },
    "../../../../src/shared/search/submissionResults": { createSubmissionResults },
    "../../../../src/shared/search/diagnostics": { createSearchDiagnostics, measureSearchPreparation },
    "../diagnostics/softwareReport": { previewSoftwareHeaders },
    "./travelTransportFailure": { abortTravelRequest, travelAbortReason, describeTransportFailure },
    "../config/apiUrl": { getApiBaseUrl: () => ({ ok: true, baseUrl: "https://staging.kurioticket.com" }) },
    "../storage/sessionStorage": { readSession: async () => session, subscribeSession: (listener: typeof sessionListener) => { sessionListener = listener; } },
    "react-native": { Platform: { OS: platform } },
    "expo-constants": { default: { expoConfig: { version: "0.1.0" } } },
    "expo-crypto": { randomUUID: () => receipt },
    "./exploreCatalogueContract": { parseMobileExploreCatalogue: () => null },
    "../features/search/flightSearchDiagnostics": { logFlightSearchCheckpoint: () => undefined },
    "../features/privacy/visitorIdentity": { visitorIdentity: {
      headers: async () => { onIdentity(); return context === null ? {} : { "x-kt-visitor": "test-visitor" }; },
      trackingContext: () => context,
      trackingContextForHeaders: () => context,
      snapshot: () => ({ loaded: true, choice: context === null ? "declined" : "granted", tracking: context !== null }),
    } },
    "../features/privacy/journeyResponseContext": { rememberJourneyResponseContext: () => undefined },
    "../features/privacy/nativeActivityDelivery": { createNativeActivityDelivery },
    "../features/auth/authApi": {},
    "../../../../src/lib/providerHandoffClient": { createProviderHandoffMetadata },
    "../../../../src/lib/customerAccountActivity": { customerAccountActivityHeader },
    "../../../../src/lib/resultHandoffAuthorizationWire": resultHandoffWire,
    "../../../../src/shared/savedMutationProtocol": savedMutationWire,
    "../../../../src/shared/priceAlertMutationProtocol": priceAlertMutationWire,
  };
  const compiled = ts.transpileModule(readFileSync(new NodeURL("./travelApi.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exported: { travelApi?: {
    searchFlights: (body: Record<string, unknown>) => Promise<{ requestId: string }>;
    searchHotels: (body: Record<string, unknown>) => Promise<{ requestId: string }>;
    searchHotelsProgressive: (body: Record<string, unknown>, cursor: string | null, options?: { continuationRequestId: string }) => Promise<{ requestId: string }>;
    searchCars: (body: Record<string, unknown>) => Promise<{ requestId: string }>;
    searchPackages: (body: Record<string, unknown>, options: { requestId: string }) => Promise<{ components: Record<string, Record<string, unknown>> }>;
    flightRedirect: (id: string, options?: RedirectOptions) => Promise<{ url: string }>;
    flightDetails: (id: string) => Promise<unknown>;
    hotelRedirect: (id: string, options?: RedirectOptions) => Promise<{ url: string }>;
    recordCarHandoff: (resultId: string, offerId: string, options: RedirectOptions) => Promise<unknown>;
  } } = {};
  runInNewContext(compiled, {
    exports: exported,
    require: (name: string) => { assert.ok(name in dependencies, `unexpected dependency ${name}`); return dependencies[name]; },
    __DEV__: false, AbortController, setTimeout, clearTimeout, Date: class extends Date { static now() { return now; } }, performance, URLSearchParams, console,
    fetch: async (url: string, init: RequestInit) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body as string) : {}, headers: { ...init.headers } as Record<string, string> });
      if (failRequest) { failRequest = false; throw new Error("network failure"); }
      if (url.endsWith("/search") || url.endsWith("/hotels/progressive")) {
        const reply = searchReplies.shift();
        const serverNow = now + (reply?.serverClockOffsetMs ?? 0);
        const signedSession = reply?.sessionRemainingMs === undefined ? credential
          : `v2.${reply.sessionId ?? searchId}.${serverNow + reply.sessionRemainingMs}.staging.${platform}.${"a".repeat(43)}`;
        const data = {
          requestId: reply?.id ?? searchId, results: reply?.resultId === null ? [] : [{ id: reply?.resultId ?? "result" }],
          ...(reply?.proof ? { correlationProof: reply.proof, correlationProofExpiresAt: serverNow + (reply.proofLifetimeMs ?? 30 * 60_000) } : {}),
          ...(reply?.authorizationLifetimeMs ? {
            resultHandoffAuthorization: `v2.${serverNow + reply.authorizationLifetimeMs}.${resultProof}`,
            resultHandoffAuthorizationExpiresAt: serverNow + reply.authorizationLifetimeMs,
          } : {}),
        };
        reply?.onStart?.();
        await reply?.wait;
        if (url.endsWith("/api/packages/search")) {
          const call = calls.at(-1)!;
          return Response.json({ requestId: call.headers["X-Search-Request-Id"], packageOffers: [],
            components: call.body.stage ? { [String(call.body.stage)]: data } : {} }, { headers: {
            "X-Kt-Search-Session": signedSession,
            ...(reply?.packageContinuity ? { [resultHandoffWire.packageContinuityHeader]: `${"a".repeat(32)}.${serverNow + 45 * 60_000}.${resultProof}` } : {}),
          } });
        }
        return Response.json(data, { headers: {
          "X-Kt-Search-Session": signedSession,
          ...(reply?.serverClockOffsetMs !== undefined ? { Date: new Date(serverNow).toUTCString() } : {}),
        } });
      }
      if (url.includes("/api/flights/details?")) {
        return Response.json({ status: "available", resultHandoffAuthorization: `v2.${now + 30 * 60_000}.${otherResultProof}`,
          resultHandoffAuthorizationExpiresAt: now + 30 * 60_000, resultHandoffAuthorizationResultIds: ["descendant"] });
      }
      if (url.endsWith("/api/cars/handoff")) return Response.json({ accepted: true });
      return Response.json({ url: "https://provider.test/booking" });
    },
  });
  return {
    api: exported.travelApi!, coordinator, calls,
    switchDuringIdentity: (next: number | null) => { onIdentity = () => { context = next; }; },
    failOnce: () => { failRequest = true; },
    advanceTime: (elapsedMs = 30 * 60_000) => { now += elapsedMs; },
    queueSearchReply: (reply: SearchReply) => { searchReplies.push(reply); },
    switchAccount: () => setSession({ user: { id: "replacement-account" }, token: "replacement" }),
    switchAccountDuringIdentity: () => { onIdentity = () => setSession({ user: { id: "replacement-account" }, token: "replacement" }); },
    logOut: () => setSession(null),
  };
}

test("native handoff sends the actual original search UUID only in the first-party POST body", async () => {
  const h = fixture();
  const response = await h.api.flightRedirect("alternate-fare", { handoff: h.coordinator.prepareHandoff(searchId) });
  assert.equal(response.url, "https://provider.test/booking");
  assert.deepEqual(h.calls[0].body, { id: "alternate-fare", type: "flight", sourcePage: "native_flight_details", handoffId: receipt, requestId: searchId });
  assert.equal(h.calls[0].url, "https://staging.kurioticket.com/api/redirect");
  assert.equal(h.calls[0].headers["X-Search-Request-Id"], undefined);
  assert.equal(h.calls.length, 1, "the transport never sends optional identity to the provider URL");
});

test("native transport rechecks correlation after session/identity awaits and still returns the provider link", async () => {
  for (const next of [2, null]) {
    const h = fixture();
    const handoff = h.coordinator.prepareHandoff(searchId);
    h.switchDuringIdentity(next);
    assert.equal((await h.api.hotelRedirect("actual-room-rate", { handoff })).url, "https://provider.test/booking");
    assert.equal(h.calls[0].body.requestId, undefined);
    assert.equal(h.calls[0].body.handoffId, receipt);
  }
});

test("retrying a native logical handoff reuses its receipt while context-free actions omit search correlation", async () => {
  const h = fixture();
  const handoff = h.coordinator.prepareHandoff(searchId);
  h.failOnce();
  await assert.rejects(h.api.hotelRedirect("rate", { handoff }));
  await h.api.hotelRedirect("rate", { handoff });
  assert.equal(h.calls[0].body.handoffId, h.calls[1].body.handoffId);
  await h.api.flightRedirect("saved-or-deep-linked-offer");
  assert.equal(h.calls[2].body.requestId, undefined);
  assert.equal(h.calls[2].body.handoffId, receipt);
});

test("native Essential handoff uses an actual operational search response without analytics consent", async () => {
  const h = fixture();
  h.switchDuringIdentity(null);
  await h.api.searchFlights({});
  const handoff = h.coordinator.prepareHandoff(searchId);
  await h.api.flightRedirect("fare", { handoff, operationalRequestId: searchId });
  assert.equal(h.calls[1].body.operationalRequestId, searchId);
  assert.equal(h.calls[1].body.requestId, undefined, "no optional journey correlation");
  assert.equal(h.calls[1].headers["x-kt-visitor"], undefined);
  assert.ok(h.calls[1].headers["X-Kt-Search-Session"]);
  assert.equal(h.calls[1].url, "https://staging.kurioticket.com/api/redirect");
});
test("unknown or expired guest context omits the operational selector; a different account receives no old credential", async () => {
  for (const scenario of ["unknown", "expired", "account-switch"] as const) {
    const h = fixture("ios", { registered: scenario === "account-switch" });
    if (scenario !== "unknown") await h.api.searchHotels({});
    if (scenario === "expired") h.advanceTime();
    if (scenario === "account-switch") h.switchAccount();
    await h.api.hotelRedirect("rate", { operationalRequestId: searchId });
    assert.equal(h.calls.at(-1)?.body.operationalRequestId, scenario === "account-switch" ? searchId : undefined);
    assert.equal(h.calls.at(-1)?.headers["X-Kt-Search-Session"], undefined);
  }
});

test("native account change during identity restoration cannot send the previous operational reference", async () => {
  const h = fixture();
  await h.api.searchFlights({});
  h.switchAccountDuringIdentity();
  await h.api.flightRedirect("fare", { operationalRequestId: searchId, handoff: h.coordinator.prepareHandoff(searchId) });
  assert.equal(h.calls.at(-1)?.body.operationalRequestId, undefined);
  assert.equal(h.calls.at(-1)?.body.requestId, undefined);
  assert.equal(h.calls.at(-1)?.headers["X-Kt-Search-Session"], undefined);
  assert.equal(h.calls.at(-1)?.headers["x-kt-visitor"], undefined);
  assert.equal(h.calls.at(-1)?.headers.Authorization, undefined);
});

test("iOS and Android car handoffs send one operational request independently of Analytics", async () => {
  for (const platform of ["ios", "android"] as const) {
    const h = fixture(platform);
    h.switchDuringIdentity(null);
    await h.api.searchCars({});
    await h.api.recordCarHandoff("cached-car", "seller-offer", {
      handoff: h.coordinator.prepareHandoff(searchId), operationalRequestId: searchId,
    });
    const [search, handoff] = h.calls;
    assert.equal(handoff.url, "https://staging.kurioticket.com/api/cars/handoff");
    assert.deepEqual(handoff.body, {
      resultId: "cached-car", offerId: "seller-offer", handoffId: receipt, operationalRequestId: searchId,
    });
    assert.equal(handoff.headers["X-Mobile-Platform"], platform);
    assert.equal(handoff.headers["X-Kt-Search-Protocol"], "v2");
    assert.equal(handoff.headers["x-kt-visitor"], undefined);
    assert.equal(search.headers["X-Kt-Search-Session"], undefined);
    assert.ok(handoff.headers["X-Kt-Search-Session"]);
  }
});

test("native staged Package rolls over with private original possession and discards it at actor boundaries", async () => {
  const { nativePackageProtocolHeader, nativePackageOriginalSessionHeader, packageContinuityHeader } = resultHandoffWire;
  for (const platform of ["ios", "android"] as const) {
    const h = fixture(platform, { registered: false, analytics: false });
    h.queueSearchReply({ sessionRemainingMs: 60_000, packageContinuity: true, authorizationLifetimeMs: 15 * 60_000 });
    const first = await h.api.searchPackages({ journey: "staged", stage: "flight" }, { requestId: searchId });
    assert.equal(first.components.flight.resultHandoffAuthorization, undefined);
    assert.equal(h.calls[0].headers[nativePackageProtocolHeader], "v1");
    assert.equal(h.calls[0].headers[packageContinuityHeader], undefined);
    h.advanceTime(61_000);
    h.queueSearchReply({ id: otherSearchId, sessionId: otherSearchId, sessionRemainingMs: 30 * 60_000 });
    await h.api.searchPackages({ journey: "staged", stage: "hotel" }, { requestId: searchId });
    const rollover = h.calls[1];
    assert.equal(rollover.headers["X-Kt-Search-Session"], undefined, "the old session is sent only as a Package possession factor");
    assert.match(rollover.headers[nativePackageOriginalSessionHeader], new RegExp(`^v2\\.${searchId}\\..+\\.staging\\.${platform}\\.`));
    assert.match(rollover.headers[packageContinuityHeader], resultHandoffWire.packageContinuityPattern);
    assert.equal(Object.hasOwn(rollover.body, packageContinuityHeader), false);
    await h.api.searchPackages({ journey: "staged", stage: "car" }, { requestId: otherSearchId });
    assert.equal(h.calls[2].headers[packageContinuityHeader], undefined);
    await h.api.searchPackages({}, { requestId: searchId });
    assert.equal(h.calls[3].headers[nativePackageProtocolHeader], undefined);
    assert.equal(h.calls[3].headers[nativePackageOriginalSessionHeader], undefined);
    await h.api.flightRedirect("result", { operationalRequestId: searchId, nativePackageStaging: true });
    assert.equal(h.calls[4].headers[nativePackageProtocolHeader], "v1");
    assert.equal(h.calls[4].headers[packageContinuityHeader], undefined);
    assert.equal(h.calls[4].body.nativePackageStaging, true);
    assert.match(String(h.calls[4].body.resultHandoffAuthorization), /^v2\./);
    h.switchAccount();
    await h.api.searchPackages({ journey: "staged", stage: "car" }, { requestId: searchId });
    assert.equal(h.calls[5].headers[packageContinuityHeader], undefined);
    assert.equal(h.calls[5].headers[nativePackageOriginalSessionHeader], undefined);
  }
});

test("native car tracking cancels changed search context and keeps a logical replay ID", async () => {
  const h = fixture("ios", { registered: false });
  await assert.rejects(h.api.recordCarHandoff("cached-car", "seller-offer", { operationalRequestId: searchId }), { code: "cancelled" });
  assert.equal(h.calls.length, 0);
  await h.api.searchCars({});
  const options = { handoff: h.coordinator.prepareHandoff(searchId), operationalRequestId: searchId };
  h.failOnce();
  await assert.rejects(h.api.recordCarHandoff("cached-car", "seller-offer", options));
  await h.api.recordCarHandoff("cached-car", "seller-offer", options);
  assert.equal(h.calls[1].body.handoffId, h.calls[2].body.handoffId);
  assert.equal(h.calls[2].body.requestId, searchId);
  h.switchAccountDuringIdentity();
  await assert.rejects(h.api.recordCarHandoff("cached-car", "seller-offer", options), { code: "cancelled" });
  assert.equal(h.calls.length, 3);
});

test("iOS and Android dispatch only result-bound evidence for actual returned results", async () => {
  for (const platform of ["ios", "android"] as const) {
    const h = fixture(platform, { registered: false, analytics: false });
    h.queueSearchReply({ sessionRemainingMs: 1000, proof: resultProof, proofLifetimeMs: 2000, authorizationLifetimeMs: 120_000, serverClockOffsetMs: 15_000 });
    const response = await h.api.searchFlights({});
    assert.equal("resultHandoffAuthorization" in response, false, "grant does not enter the results presentation model");
    h.advanceTime(10_000);
    await h.api.flightRedirect("result", { operationalRequestId: searchId });
    const actual = h.calls.at(-1)!;
    assert.match(String(actual.body.resultHandoffAuthorization), /^v2\./);
    assert.equal(actual.body.correlationProof, undefined);
    assert.equal(actual.headers["X-Kt-Search-Session"], undefined);
    await h.api.flightRedirect("other-result", { operationalRequestId: searchId });
    assert.equal(h.calls.at(-1)?.body.resultHandoffAuthorization, undefined);
    h.switchAccount();
    h.logOut();
    await h.api.flightRedirect("result", { operationalRequestId: searchId });
    assert.equal(h.calls.at(-1)?.body.resultHandoffAuthorization, undefined);
  }
});

test("Flight details reissues a grant only to returned descendant IDs and never in URL or presentation", async () => {
  const h = fixture("ios", { registered: false, analytics: false });
  h.queueSearchReply({ authorizationLifetimeMs: 10_000, sessionRemainingMs: 1000 });
  await h.api.searchFlights({});
  h.advanceTime(1000);
  const details = await h.api.flightDetails("result") as Record<string, unknown>;
  const request = h.calls.at(-1)!;
  const source = request.headers[resultHandoffWire.resultHandoffAuthorizationHeader];
  assert.ok(source);
  assert.ok(!request.url.includes(source));
  assert.equal(details.resultHandoffAuthorization, undefined);
  h.advanceTime(10_000);
  await h.api.flightRedirect("descendant", { operationalRequestId: searchId });
  assert.match(String(h.calls.at(-1)?.body.resultHandoffAuthorization), new RegExp(`${otherResultProof}$`));
  await h.api.flightRedirect("result", { operationalRequestId: searchId });
  assert.equal(h.calls.at(-1)?.body.resultHandoffAuthorization, undefined);
});

test("Flight details drops the original account credentials if identity changes during preparation", async () => {
  const h = fixture("ios", { registered: true });
  h.queueSearchReply({ authorizationLifetimeMs: 60_000 });
  await h.api.searchFlights({});
  h.switchAccountDuringIdentity();
  await h.api.flightDetails("result");
  const headers = h.calls.at(-1)!.headers;
  assert.equal(headers.Authorization, undefined);
  assert.equal(headers["x-kt-visitor"], undefined);
  assert.equal(headers[resultHandoffWire.resultHandoffAuthorizationHeader], undefined);
});

test("an empty final Android Hotel page renews the certified snapshot's previous results", async () => {
  const h = fixture("android", { registered: false, analytics: false });
  h.queueSearchReply({ authorizationLifetimeMs: 2000, sessionRemainingMs: 10_000 });
  await h.api.searchHotelsProgressive({}, null);
  h.advanceTime(1000);
  h.queueSearchReply({ authorizationLifetimeMs: 60_000, resultId: null });
  await h.api.searchHotelsProgressive({}, "final-page", { continuationRequestId: searchId });
  h.advanceTime(2000);
  await h.api.hotelRedirect("result", { operationalRequestId: searchId });
  assert.match(String(h.calls.at(-1)?.body.resultHandoffAuthorization), /^v2\./);
  assert.equal(h.calls.at(-1)?.body.operationalRequestId, searchId);
});

test("iOS and Android preserve original flight, hotel and car results through session expiry with every consent and identity combination", async () => {
  for (const platform of ["ios", "android"] as const) {
    for (const registered of [true, false]) {
      for (const analytics of [false, true]) {
        for (const product of ["flight", "hotel", "car"] as const) {
          const h = fixture(platform, { registered, analytics });
          h.queueSearchReply({ sessionRemainingMs: 12_295, proof: resultProof });
          const searched = await (product === "flight" ? h.api.searchFlights({})
            : product === "hotel" ? h.api.searchHotels({}) : h.api.searchCars({}));
          assert.equal(searched.requestId, searchId);
          h.advanceTime(16_991);
          const options = { handoff: h.coordinator.prepareHandoff(searchId), operationalRequestId: searchId };
          if (product === "flight") await h.api.flightRedirect("alternate-fare", options);
          else if (product === "hotel") await h.api.hotelRedirect("alternate-rate", options);
          else await h.api.recordCarHandoff("car-result", "seller-offer", options);
          const handoff = h.calls[1];
          assert.match(handoff.url, /https:\/\/staging\.kurioticket\.com\/api\/(redirect|cars\/handoff)$/);
          assert.equal(handoff.body.operationalRequestId, searchId, "the first-party handoff still identifies its exact search after expiry");
          assert.equal(handoff.body.correlationProof, resultProof);
          assert.equal("correlationProof" in searched, false, "no proof in persisted or optional response consumers");
          assert.equal(handoff.body.requestId, analytics ? searchId : undefined);
          assert.equal(handoff.headers["X-Kt-Search-Session"], undefined, "never send expired session");
          assert.equal(handoff.headers["x-kt-visitor"], analytics ? "test-visitor" : undefined);
          assert.equal(handoff.headers.Authorization, registered ? "Bearer test-session" : undefined);
        }
      }
    }
  }
});

test("native concurrent same-route searches keep separate proofs through renewed sessions and return navigation", async () => {
  const h = fixture("ios", { registered: true, analytics: false });
  let releaseEarlier!: () => void;
  let startEarlier!: () => void;
  const wait = new Promise<void>(resolve => { releaseEarlier = resolve; });
  const started = new Promise<void>(resolve => { startEarlier = resolve; });
  h.queueSearchReply({ sessionRemainingMs: 15_000, proof: resultProof, wait, onStart: startEarlier });
  h.queueSearchReply({ id: otherSearchId, sessionId: otherSearchId, sessionRemainingMs: 600_000, proof: otherResultProof });
  const route = { origin: "LOS", destination: "LHR" };
  const earlier = h.api.searchFlights(route);
  await started;
  const later = await h.api.searchFlights(route);
  releaseEarlier();
  assert.equal((await earlier).requestId, searchId);
  assert.equal(later.requestId, otherSearchId);
  h.advanceTime(16_000);
  await h.api.flightRedirect("earlier", { operationalRequestId: searchId });
  await h.api.flightRedirect("later", { operationalRequestId: otherSearchId });
  assert.equal(h.calls[2].body.correlationProof, resultProof);
  assert.equal(h.calls[2].headers["X-Kt-Search-Session"], undefined);
  assert.equal(h.calls[3].body.correlationProof, otherResultProof);
  assert.match(h.calls[3].headers["X-Kt-Search-Session"], new RegExp(otherSearchId));
  await h.api.hotelRedirect("unrelated-hotel", { operationalRequestId: searchId });
  assert.equal(h.calls[4].body.correlationProof, undefined, "a flight proof never accompanies a hotel click");
});

test("a native handoff with missing exact evidence never borrows another search's live replacement session", async () => {
  const h = fixture("ios", { registered: false, analytics: false });
  h.queueSearchReply({ sessionRemainingMs: 10_000 });
  await h.api.searchFlights({});
  h.advanceTime(11_000);
  h.queueSearchReply({ id: otherSearchId, sessionId: otherSearchId, sessionRemainingMs: 600_000, proof: otherResultProof });
  await h.api.searchCars({});
  await h.api.flightRedirect("earlier-flight", { operationalRequestId: searchId });
  assert.equal(h.calls[2].body.operationalRequestId, undefined);
  assert.equal(h.calls[2].body.correlationProof, undefined);
  assert.equal(h.calls[2].headers["X-Kt-Search-Session"], undefined);
  await h.api.recordCarHandoff("car-result", "seller-offer", { operationalRequestId: otherSearchId });
  assert.match(h.calls[3].headers["X-Kt-Search-Session"], new RegExp(otherSearchId));
});

test("Android progressive hotel continuation keeps its original proof across renewal and optional consent changes", async () => {
  const h = fixture("android", { registered: false, analytics: true });
  h.queueSearchReply({ sessionRemainingMs: 10_000, proof: resultProof });
  h.queueSearchReply({ id: otherSearchId, sessionId: otherSearchId, sessionRemainingMs: 600_000 });
  await h.api.searchHotelsProgressive({}, null);
  await h.api.searchFlights({});
  await h.api.searchHotelsProgressive({}, "page-two", { continuationRequestId: searchId });
  assert.match(h.calls[2].headers["X-Kt-Search-Session"], new RegExp(searchId), "still-valid original session remains usable for its cursor");
  h.advanceTime(11_000);
  h.switchDuringIdentity(null);
  await h.api.searchHotelsProgressive({}, "page-three", { continuationRequestId: searchId });
  assert.equal(h.calls[3].headers["X-Kt-Search-Session"], undefined, "a cursor cannot borrow the renewed session");
  await h.api.hotelRedirect("later-rate", { handoff: h.coordinator.prepareHandoff(searchId), operationalRequestId: searchId });
  assert.equal(h.calls[4].body.correlationProof, resultProof);
  assert.equal(h.calls[4].headers["X-Kt-Search-Session"], undefined);
  assert.equal(h.calls[4].headers["x-kt-visitor"], undefined);
  assert.equal(h.calls[4].body.requestId, undefined);
  h.switchDuringIdentity(2);
  await h.api.hotelRedirect("different-rate", { handoff: h.coordinator.prepareHandoff(searchId), operationalRequestId: searchId });
  assert.equal(h.calls[5].body.correlationProof, resultProof);
  assert.equal(h.calls[5].body.requestId, undefined, "reenabling analytics does not retag earlier activity");
});

test("only a direct guest sign-in may submit the original still-valid session with a guest proof", async () => {
  const h = fixture("ios", { registered: false, analytics: false });
  h.queueSearchReply({ sessionRemainingMs: 20_000, proof: resultProof });
  await h.api.searchFlights({});
  h.switchAccount();
  await h.api.flightRedirect("guest-fare", { operationalRequestId: searchId });
  assert.equal(h.calls[1].body.correlationProof, resultProof);
  assert.match(h.calls[1].headers["X-Kt-Search-Session"], new RegExp(searchId));
  assert.equal(h.calls[1].headers.Authorization, "Bearer replacement");
  h.logOut();
  await h.api.flightRedirect("guest-fare", { operationalRequestId: searchId });
  assert.equal(h.calls[2].body.correlationProof, undefined, "a subsequent logout clears the inherited proof");
});

test("native proof is withheld on registered logout, takeover during handoff preparation, malformed response and expiry", async () => {
  for (const scenario of ["account-switch", "logout", "during-preparation", "malformed", "expired"] as const) {
    const h = fixture("ios", { registered: true, analytics: false });
    h.queueSearchReply({
      sessionRemainingMs: 10_000,
      proof: scenario === "malformed" ? "wrong format" : resultProof,
      proofLifetimeMs: scenario === "expired" ? 15_000 : undefined,
    });
    await h.api.searchFlights({});
    if (scenario === "account-switch") h.switchAccount();
    if (scenario === "logout") h.logOut();
    if (scenario === "during-preparation") h.switchAccountDuringIdentity();
    h.advanceTime(16_000);
    await h.api.flightRedirect("fare", { operationalRequestId: searchId });
    assert.equal(h.calls[1].body.correlationProof, undefined, scenario);
    assert.equal(h.calls[1].headers["X-Kt-Search-Session"], undefined, scenario);
  }
});

test("native proof retention is bounded and device clock skew does not discard the server's result proof", async () => {
  const h = fixture("ios", { registered: false, analytics: false });
  h.queueSearchReply({ sessionRemainingMs: 12_000, proof: resultProof, proofLifetimeMs: 60 * 60_000, serverClockOffsetMs: 300_000 });
  await h.api.searchFlights({});
  h.advanceTime(400_000);
  await h.api.flightRedirect("fare", { operationalRequestId: searchId });
  assert.equal(h.calls[1].body.correlationProof, resultProof);
  h.advanceTime(60 * 60_000 - 400_000);
  await h.api.flightRedirect("fare", { operationalRequestId: searchId });
  assert.equal(h.calls[2].body.correlationProof, undefined);
});

test("a restored native car result can ask the server to verify the exact cached result for the current registered owner", async () => {
  const h = fixture("ios", { registered: true, analytics: false });
  await h.api.recordCarHandoff("restored-result", "seller-offer", { operationalRequestId: searchId });
  assert.equal(h.calls[0].body.operationalRequestId, searchId);
  assert.equal(h.calls[0].body.correlationProof, undefined);
  assert.equal(h.calls[0].headers["X-Kt-Search-Session"], undefined);
  assert.equal(h.calls[0].headers.Authorization, "Bearer test-session");
});

test("one native proof supports different intentional handoffs and an identical receipt for a retry", async () => {
  const h = fixture("ios", { registered: false, analytics: false });
  h.queueSearchReply({ sessionRemainingMs: 10_000, proof: resultProof });
  await h.api.searchFlights({});
  h.advanceTime(11_000);
  const first = createProviderHandoffMetadata(() => null, () => receipt);
  const secondReceipt = "46080b3a-d572-400e-bd8a-7de5d07cb2a6";
  const second = createProviderHandoffMetadata(() => null, () => secondReceipt);
  h.failOnce();
  await assert.rejects(h.api.flightRedirect("first-fare", { handoff: first, operationalRequestId: searchId }));
  await h.api.flightRedirect("first-fare", { handoff: first, operationalRequestId: searchId });
  await h.api.flightRedirect("second-fare", { handoff: second, operationalRequestId: searchId });
  assert.deepEqual(h.calls.slice(1).map(call => call.body.handoffId), [receipt, receipt, secondReceipt]);
  for (const call of h.calls.slice(1)) assert.equal(call.body.correlationProof, resultProof);
});
