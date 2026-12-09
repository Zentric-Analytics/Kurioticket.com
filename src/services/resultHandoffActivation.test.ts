import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { operationalSearchTransport } from "@/lib/operationalSearchSession";
import * as wire from "@/lib/resultHandoffAuthorizationWire";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { loadIsolatedModule } from "@/test-support/loadIsolatedModule";

const staging = "https://staging.kurioticket.com";
const production = "https://kurioticket.com";
const protocolHeaders = { [wire.resultHandoffProtocolHeader]: wire.resultHandoffProtocol };

function fixture(t: TestContext) {
  const names = ["NEXT_PUBLIC_APP_URL", "NEXTAUTH_URL", "TRAVEL_PROVIDER_MODE"] as const;
  const previous = names.map(name => process.env[name]);
  t.after(() => names.forEach((name, index) => {
    const value = previous[index];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }));
  function setDeployment(origin: string, mode: string) {
    process.env.NEXT_PUBLIC_APP_URL = origin;
    process.env.NEXTAUTH_URL = origin;
    process.env.TRAVEL_PROVIDER_MODE = mode;
  }
  setDeployment(staging, "staging");
  let enabled = false;
  const reads: string[] = [];
  const activation = loadIsolatedModule<typeof import("./resultHandoffActivation")>("src/services/resultHandoffActivation.ts", {
    "@/lib/feature-controls/service": { isFeatureEnabled: async (key: string) => { reads.push(key); return enabled; } },
    "@/lib/operationalSearchSession": { operationalSearchTransport },
    "@/lib/resultHandoffAuthorizationWire": wire,
    "@/lib/stagingSafety": { getPublicEnvironment },
  });
  const request = (headers: Record<string, string> = {}, origin = staging) => new Request(`${origin}/api/redirect`, { headers });
  return { ...activation, request, reads, setDeployment, setEnabled: (value: boolean) => { enabled = value; } };
}

test("the staging control gates Desktop web, Mobile web, and iOS issuance without revoking their verification scope", async t => {
  const activation = fixture(t);
  const clients = [
    activation.request({ ...protocolHeaders, "sec-fetch-site": "same-origin", "sec-ch-ua-mobile": "?0" }),
    activation.request({ ...protocolHeaders, origin: staging, "user-agent": "Mozilla/5.0 (iPhone) Mobile Safari" }),
    activation.request({ ...protocolHeaders, "x-mobile-platform": "ios" }),
  ];
  for (const enabled of [false, true, false]) {
    activation.setEnabled(enabled);
    for (const request of clients) {
      assert.equal(activation.supportsStagingResultHandoff(request), true);
      assert.equal(await activation.isResultHandoffActivationEnabled(request), enabled);
    }
  }
  assert.deepEqual(activation.reads, Array(9).fill("TRAVEL_RESULT_HANDOFF_V2_ENABLED"));
});

test("Android, legacy clients, invalid transports, and production skip rollout evaluation", async t => {
  const activation = fixture(t);
  activation.setEnabled(true);
  const stagingExcluded = [
    activation.request({ ...protocolHeaders, "x-mobile-platform": "android", "x-kt-search-protocol": "v2" }),
    activation.request({ "x-mobile-platform": "ios" }),
    activation.request({ "sec-fetch-site": "same-origin" }),
    activation.request(protocolHeaders),
    activation.request({ ...protocolHeaders, "x-mobile-platform": "ios", "sec-fetch-site": "same-origin" }),
    activation.request({ ...protocolHeaders, "x-mobile-platform": "ios", origin: staging }),
    activation.request({ ...protocolHeaders, "x-mobile-platform": "unknown", "sec-fetch-site": "same-origin" }),
    activation.request({ ...protocolHeaders, "sec-fetch-site": "cross-site" }),
    activation.request({ ...protocolHeaders, "sec-fetch-site": "same-origin", authorization: "Bearer fixture" }),
    activation.request({ ...protocolHeaders, origin: "https://unrelated.example" }),
  ];
  for (const request of stagingExcluded) {
    assert.equal(activation.supportsStagingResultHandoff(request), false);
    assert.equal(await activation.isResultHandoffActivationEnabled(request), false);
  }
  activation.setDeployment(production, "production");
  const productionTransports: Record<string, string>[] = [{ origin: production }, { "x-mobile-platform": "ios" }];
  for (const headers of productionTransports) {
    const request = activation.request({ ...protocolHeaders, ...headers }, production);
    assert.equal(activation.supportsStagingResultHandoff(request), false);
    assert.equal(await activation.isResultHandoffActivationEnabled(request), false);
  }
  assert.deepEqual(activation.reads, []);
});
