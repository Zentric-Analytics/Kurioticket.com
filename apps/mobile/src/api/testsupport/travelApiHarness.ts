import { abortTravelRequest, travelAbortReason, describeTransportFailure } from "../travelTransportFailure";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {URL as NodeURL} from "node:url";
import ts from "typescript";
import { createSubmissionResults } from "../../../../../src/shared/search/submissionResults";
import { createSearchDiagnostics, measureSearchPreparation } from "../../../../../src/shared/search/diagnostics";
import { previewSoftwareHeaders } from "../../diagnostics/softwareReport";
import { customerAccountActivityHeader } from "../../../../../src/lib/customerAccountActivity";
import * as resultHandoffWire from "../../../../../src/lib/resultHandoffAuthorizationWire";
import { createNativeHotelPerformance } from "../../../../../src/shared/search/nativeHotelPerformance";
export function nativeTravelApiHarness(platform = "android", version = "0.3.0", baseUrl = "https://staging.kurioticket.com", respond?: (url:string,init:RequestInit)=>Promise<Response>,options:{registered?:boolean;canonicalGuest?:()=>Promise<string|null>;signedSearchCredential?:string;abortController?:typeof AbortController;beforeSessionRead?:()=>Promise<void>;performanceSink?:(event:Record<string,unknown>)=>void;visitor?:{headers: (path: string) => Promise<Record<string, string>>;trackingContext: () => number | null;snapshot?: () => {loaded:boolean;choice:"unknown"|"declined"|"granted";tracking:boolean}}}={}) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const journeyResponses:unknown[]=[];
  const journeyContexts: Array<number | null> = [];
  const diagnostics: Record<string, unknown>[] = [];
  type HarnessSession = { user: { id: string }; token: string } | null;
  let session: HarnessSession = options.registered === false ? null : { user: { id: "test-user" }, token: "test-session" };
  const sessionListeners = new Set<(next: HarnessSession) => void>();
  const dependencies: Record<string, unknown> = {
    "../diagnostics/nativeHotelPerformance": { nativeHotelPerformance: (requestId: string, operation: "results" | "details" | "request", signal?: AbortSignal) => createNativeHotelPerformance(requestId, { platform, apiBaseUrl: baseUrl, operation, active: Boolean(options.performanceSink), sink: options.performanceSink, signal }) },
    "../diagnostics/softwareReport": { previewSoftwareHeaders },
    "../../../../src/shared/search/submissionResults": { createSubmissionResults },
    "../../../../src/shared/search/diagnostics": { measureSearchPreparation, createSearchDiagnostics: (...args: Parameters<typeof createSearchDiagnostics>) => createSearchDiagnostics(args[0],args[1],args[2],{...args[3],sink:event=>{diagnostics.push(event);if(args[3]?.sink)args[3].sink(event);else console.info("[search:lifecycle]",JSON.stringify(event));}}) },
    "./travelTransportFailure": { abortTravelRequest, travelAbortReason, describeTransportFailure },
    "../config/apiUrl": { getApiBaseUrl: () => ({ ok: true, baseUrl }) },
    "../storage/canonicalGuestIdentity": {
      nativeCanonicalGuestEnabled: (base: string) => base === "https://staging.kurioticket.com" && !!options.canonicalGuest,
      ensureNativeCanonicalGuest: options.canonicalGuest ?? (async () => null),
    },
    "../storage/sessionStorage": { readSession: async () => { await options.beforeSessionRead?.(); return session; }, subscribeSession: (listener: (next: HarnessSession) => void) => {
      sessionListeners.add(listener); return () => { sessionListeners.delete(listener); };
    } },
    "react-native": { Platform: { OS: platform } },
    "expo-constants": { default: { expoConfig: { version } } },
    "expo-crypto": { randomUUID: () => "00000000-0000-4000-8000-000000000001" },
    "./exploreCatalogueContract": { parseMobileExploreCatalogue: () => null },
    "../features/search/flightSearchDiagnostics": { logFlightSearchCheckpoint: () => {} },
    "../features/privacy/visitorIdentity": { visitorIdentity: { headers: async () => ({}), trackingContext: () => null, snapshot: () => ({ loaded: false, choice: "unknown", tracking: false }), ...options.visitor } },
    "../features/privacy/journeyResponseContext": { rememberJourneyResponseContext: (data:unknown, context: number | null) => {
      journeyResponses.push(data);
      journeyContexts.push(context);
    } },
    "../features/auth/authApi": {},
    "../../../../src/lib/providerHandoffClient": { createProviderHandoffMetadata: () => () => ({}) },
    "../../../../src/lib/customerAccountActivity": { customerAccountActivityHeader },
    "../../../../src/lib/resultHandoffAuthorizationWire": resultHandoffWire,
  };
  const compiled = ts.transpileModule(readFileSync(new NodeURL("../travelApi.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exported: any = {};
  runInNewContext(compiled, { exports: exported, require: (name: string) => { assert.ok(name in dependencies, name); return dependencies[name]; }, __DEV__: false, AbortController: options.abortController ?? AbortController, setTimeout, clearTimeout, Date, performance, URLSearchParams, console,
    fetch: async (url: string, init: RequestInit) => { calls.push({ url, init }); return respond ? respond(url,init) : Response.json({ results: [], status: "empty" },{headers:options.signedSearchCredential?{"X-Kt-Search-Session":options.signedSearchCredential}:{}}); },
  });
  return { api: exported.travelApi, captureAccountActivity: exported.captureNativeAccountActivity, headers: exported.carSearchClientHeaders as (platform: string, version?: string) => Record<string,string>, calls,journeyResponses,journeyContexts,diagnostics,
    existingOperationalCredential: exported.readExistingGuestOperationalSearchCredential as () => string | null,
    existingConsentCredential: exported.readExistingGuestConsentCredential as () => string | null,
    subscribeOperationalCredential: exported.subscribeOperationalSearchCredential as (listener: () => void) => () => void,
    setSession: (next: HarnessSession) => { session = next; sessionListeners.forEach(listener => listener(next)); },
  };
}
