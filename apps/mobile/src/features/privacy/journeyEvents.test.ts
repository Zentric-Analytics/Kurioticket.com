import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { ActivityDiagnostic } from "../../../../../src/shared/activityDiagnostics";

const staging = "https://staging.kurioticket.com";
const production = "https://kurioticket.com";
const compiled = ts.transpileModule(readFileSync(new URL("./journeyEvents.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

function configure(variant: "preview" | "production", configuredOrigin: string, actualOrigin: string, dev?: boolean) {
  const authority = { trackingContext: () => 3, journeyReferenceEpoch: () => 5, subscribe: () => undefined };
  let diagnostics: ActivityDiagnostic | undefined;
  const imports: Record<string, unknown> = {
    "expo-crypto": { randomUUID: () => "fixture-event" },
    "react-native": { Platform: { OS: "android" } },
    "../../../../../src/shared/activityDiagnostics": { createActivityDiagnostics: () => () => undefined },
    "../../api/travelApi": { travelApi: {} },
    "../../config/apiUrl": { getApiBaseUrl: () => ({ ok: true, baseUrl: actualOrigin }) },
    "../../config/environment": { getRuntimeEnvironment: () => ({ variant, channel: variant, apiBaseUrl: configuredOrigin }) },
    "./visitorIdentity": { visitorIdentity: authority },
    "./journeyEventCoordinator": {
      JourneyEventCoordinator: class {
        constructor(options: { referenceEpoch: () => number; diagnose?: ActivityDiagnostic }) {
          assert.equal(options.referenceEpoch, authority.journeyReferenceEpoch);
          diagnostics = options.diagnose;
        }
      },
    },
  };
  runInNewContext(compiled, {
    exports: {},
    require(name: string) { assert.ok(name in imports, name); return imports[name]; },
    ...(dev === undefined ? {} : { __DEV__: dev }),
  });
  return diagnostics;
}

test("native journey diagnostics only attach in development or a Preview build targeting staging", () => {
  assert.equal(configure("production", production, production), undefined);
  assert.equal(configure("preview", staging, production), undefined);
  assert.equal(configure("production", production, staging), undefined);
  assert.equal(typeof configure("preview", staging, staging, false), "function");
  assert.equal(typeof configure("production", production, production, true), "function");
});
