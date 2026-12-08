import assert from "node:assert/strict";
import test, {beforeEach,afterEach} from "node:test";
import { createHmac } from "node:crypto";
import { loadIsolatedModule } from "../test-support/loadIsolatedModule";
import { createGuestCountryResolver, type resolveGuestLiveCountry } from "./guestLiveCountry";
import type { NetworkLocationEvidence } from "./networkLocationResolution";
import { isWebsiteOnlinePresenceRoute } from "./onlinePresence";
import { createOnlinePresenceHandler, type OnlinePresenceHeartbeat } from "./onlinePresenceRoute";
import { hasConsistentWebsitePresenceOrigin, renewPresenceCredential } from "./onlinePresenceCredential";
import type { GuestPresenceActivityIdentity } from "./guestPresenceActivityIdentity";
import { getPublicEnvironment } from "./stagingSafety";

const now = new Date("2026-11-18T12:00:00Z");
const secret = "qa-only-operational-presence-signing-material";
const automationSecret = "qa-only-trusted-edge-automation-signing-material";
const tokenHeader = "x-kt-presence-session";
const webPath = "/api/identity/online-presence";
const nativePath = "/api/mobile/v1/presence";
const origin = "https://kurioticket.example";
let savedPublicUrl:string|undefined,savedAuthUrl:string|undefined;
beforeEach(()=>{savedPublicUrl=process.env.NEXT_PUBLIC_APP_URL;savedAuthUrl=process.env.NEXTAUTH_URL;process.env.NEXT_PUBLIC_APP_URL=origin;process.env.NEXTAUTH_URL=origin;});
afterEach(()=>{if(savedPublicUrl===undefined)delete process.env.NEXT_PUBLIC_APP_URL;else process.env.NEXT_PUBLIC_APP_URL=savedPublicUrl;if(savedAuthUrl===undefined)delete process.env.NEXTAUTH_URL;else process.env.NEXTAUTH_URL=savedAuthUrl;});

function fixture(resolveGuestCountry?: typeof resolveGuestLiveCountry, clock = () => now) {
  const records: OnlinePresenceHeartbeat[] = [];
  const handler = (transport: "web" | "native", environment: "staging" | "production" = "production") =>
    createOnlinePresenceHandler(transport, {
      environment: () => environment,
      secret: () => secret,
      automationSecret: () => automationSecret,
      now: clock,
      authenticate: async () => ({ id: "canonical-session", platform: transport === "native" ? "ios" : null }),
      admit: () => true,
      resolveGuestCountry,
      record: async (record) => { records.push(record); },
    });
  return { handler, records };
}

function web(headers: HeadersInit = {}, path = webPath) {
  return new Request(origin + path, { method: "POST", headers: { origin, "sec-fetch-site": "same-origin", ...headers } });
}

function native(headers: HeadersInit = {}) {
  return new Request(origin + nativePath, { method: "POST", headers: { "x-mobile-platform": "android", ...headers } });
}

test("deferred location only follows an accepted authenticated heartbeat or independently enabled staging guest", async () => {
  const savedFlag = process.env.ADMIN_LIVE_GUEST_NETWORK_ENABLED;
  try {
    const cases = [
      { transport: "web", platform: "desktop_web", environment: "production", registered: true, enabled: false, accepted: true, scheduled: true },
      { transport: "web", platform: "mobile_web", environment: "staging", registered: true, enabled: false, accepted: true, scheduled: true },
      { transport: "native", platform: "ios", environment: "production", registered: true, enabled: false, accepted: true, scheduled: true },
      { transport: "native", platform: "android", environment: "staging", registered: true, enabled: false, accepted: true, scheduled: true },
      { transport: "native", platform: "android", environment: "production", registered: true, enabled: false, accepted: false, scheduled: false },
      { transport: "native", platform: "android", environment: "production", registered: false, enabled: true, accepted: true, scheduled: false },
      { transport: "native", platform: "android", environment: "staging", registered: false, enabled: false, accepted: true, scheduled: false },
      { transport: "native", platform: "android", environment: "staging", registered: false, enabled: true, accepted: true, scheduled: true },
    ] as const;
    for (const { transport, platform, environment, registered, enabled, accepted, scheduled } of cases) {
      process.env.ADMIN_LIVE_GUEST_NETWORK_ENABLED = String(enabled);
      const deferred: Array<() => Promise<void>> = [];
      const published: Array<{ platform: string; observedAt: string }> = [];
      const handler = createOnlinePresenceHandler(transport, {
        environment: () => environment, secret: () => secret, automationSecret: () => undefined,
        now: () => now, admit: () => true,
        authenticate: async () => ({ id: "verified-account-session", platform }),
        record: async heartbeat => {
          assert.equal(heartbeat.accountSessionId !== null, registered);
          assert.equal(heartbeat.platform, platform);
          return accepted;
        },
        deferLocation: task => deferred.push(task),
        recordNetworkLocation: async (heartbeat, evidence) => {
          published.push({ platform: heartbeat.platform, observedAt: evidence.observedAt });
          throw new Error("synthetic optional provider outage");
        },
      });
      const request = (credential?: string) => {
        const token: Record<string, string> = credential ? { [tokenHeader]: credential } : {};
        return transport === "native" ? native({ ...token, "x-mobile-platform": platform,
          ...(registered ? { authorization: "Bearer fixture" } : {}) }) : web({ ...token,
          "sec-ch-ua-mobile": platform === "mobile_web" ? "?1" : "?0",
          ...(registered ? { cookie: "next-auth.session-token=fixture" } : {}) });
      };
      const bootstrap = await handler(request());
      assert.equal(bootstrap.status, 202);
      assert.equal(deferred.length, 0);
      const heartbeat = await handler(request(bootstrap.headers.get(tokenHeader)!));
      assert.equal(heartbeat.status, 204);
      assert.equal(deferred.length, scheduled ? 1 : 0);
      assert.equal(published.length, 0, "optional location never starts before response");
      await deferred[0]?.();
      assert.deepEqual(published, scheduled ? [{ platform, observedAt: now.toISOString() }] : []);
    }
  } finally {
    if (savedFlag === undefined) delete process.env.ADMIN_LIVE_GUEST_NETWORK_ENABLED;
    else process.env.ADMIN_LIVE_GUEST_NETWORK_ENABLED = savedFlag;
  }
});

test("deferred live location binds to the guest proof rechecked by canonical heartbeat storage", async () => {
  const flag = process.env.ADMIN_LIVE_GUEST_NETWORK_ENABLED;
  process.env.ADMIN_LIVE_GUEST_NETWORK_ENABLED = "true";
  const deferred: Array<() => Promise<void>> = [];
  const locationOwners: Array<OnlinePresenceHeartbeat["guestActivity"]> = [];
  const candidate: GuestPresenceActivityIdentity = { kind: "visitor", id: "guest-fixture", expiresAt: new Date(+now + 60_000) };
  try {
    const handler = createOnlinePresenceHandler("web", {
      environment: () => "staging", secret: () => secret, automationSecret: () => undefined,
      now: () => now, admit: () => true, authenticate: async () => null,
      resolveGuestActivity: async () => candidate,
      record: async heartbeat => {
        assert.equal(heartbeat.guestActivity, candidate);
        return { guestActivity: null };
      },
      deferLocation: task => { deferred.push(task); },
      recordNetworkLocation: async heartbeat => { locationOwners.push(heartbeat.guestActivity); },
    });
    const bootstrap = await handler(web());
    assert.equal((await handler(web({ [tokenHeader]: bootstrap.headers.get(tokenHeader)! }))).status, 204);
    assert.equal(deferred.length, 1);
    await deferred[0]();
    assert.deepEqual(locationOwners, [null]);
  } finally {
    if (flag === undefined) delete process.env.ADMIN_LIVE_GUEST_NETWORK_ENABLED;
    else process.env.ADMIN_LIVE_GUEST_NETWORK_ENABLED = flag;
  }
});

test("existing guest ownership is resolved only for accepted anonymous staging heartbeats", async () => {
  const records: OnlinePresenceHeartbeat[] = [];
  const calls: string[] = [];
  let owner: GuestPresenceActivityIdentity | null = {
    kind: "operational", id: "b9ab6aa4-e28f-4daf-9b10-b1bb5616f6ef", expiresAt: new Date(+now + 60_000),
  };
  let fail = false;
  const handler = (transport: "web" | "native", environment: "staging" | "production" = "staging") => createOnlinePresenceHandler(transport, {
    environment: () => environment, secret: () => secret, automationSecret: () => undefined,
    now: () => now, admit: () => true,
    authenticate: async () => ({ id: "account-session", platform: "android" }),
    resolveGuestActivity: async (_request, platform, env, at) => {
      calls.push(platform); assert.equal(env, "staging"); assert.equal(at, now);
      if (fail) throw new Error("optional lookup unavailable");
      return owner;
    },
    record: async value => { records.push(value); },
  });
  for (const platform of ["desktop_web", "mobile_web", "ios", "android"] as const) {
    const isWeb = platform.endsWith("_web");
    const post = handler(isWeb ? "web" : "native");
    const request = (credential?: string) => isWeb
      ? web({ "sec-ch-ua-mobile": platform === "mobile_web" ? "?1" : "?0", ...(credential ? { [tokenHeader]: credential } : {}) })
      : native({ "x-mobile-platform": platform, ...(credential ? { [tokenHeader]: credential } : {}) });
    const before = calls.length;
    const bootstrap = await post(request());
    assert.equal(bootstrap.status, 202);
    assert.equal(calls.length, before, "bootstrap neither resolves nor creates an owner");
    const credential = bootstrap.headers.get(tokenHeader)!;
    assert.equal((await post(request(credential))).status, 204);
    assert.equal(records.at(-1)?.guestActivity, owner);
    assert.equal(calls.at(-1), platform);
  }
  const post = handler("web");
  const credential = (await post(web())).headers.get(tokenHeader)!;
  const before = calls.length;
  assert.equal((await post(web({ [tokenHeader]: credential, cookie: "next-auth.session-token=valid" }))).status, 204);
  assert.equal(calls.length, before, "account heartbeat cannot resolve anonymous history");
  assert.equal(records.at(-1)?.guestActivity, null);
  owner = null;
  await post(web({ [tokenHeader]: credential }));
  assert.equal(records.at(-1)?.guestActivity, null, "missing ownership clears rather than retaining prior history");
  fail = true;
  assert.equal((await post(web({ [tokenHeader]: credential }))).status, 204);
  assert.equal(records.at(-1)?.guestActivity, null, "optional lookup failure preserves presence without an owner");
  const production = handler("web", "production");
  const prodCredential = (await production(web())).headers.get(tokenHeader)!;
  const productionBefore = calls.length;
  assert.equal((await production(web({ [tokenHeader]: prodCredential }))).status, 204);
  assert.equal(calls.length, productionBefore);
  assert.equal(records.at(-1)?.guestActivity, undefined);
});

test("a guest uses a memory-only signed web credential independently of optional analytics consent", async () => {
  const { handler, records } = fixture();
  const post = handler("web");
  const first = await post(web({ cookie: "kt_analytics_consent=declined", "sec-ch-ua-mobile": "?1" }));
  assert.equal(first.status, 202);
  assert.equal(records.length, 0);
  assert.equal((await post(web())).status, 202);
  assert.equal(records.length, 0, "an unreturned credential cannot contribute a guest");
  assert.equal(first.headers.get("set-cookie"), null, "presence must not create a new browser cookie");
  assert.match(first.headers.get("cache-control") ?? "", /no-store/);
  const credential = first.headers.get(tokenHeader);
  assert.ok(credential);
  assert.equal((await post(web({ [tokenHeader]: credential, "sec-ch-ua-mobile": "?1" }))).status, 204);
  const second = await post(web({ [tokenHeader]: credential, cookie: "__Secure-next-auth.session-token.0=jwt" }));
  assert.equal(second.status, 204);
  assert.equal(second.headers.get("set-cookie"), null);
  assert.equal(records[0].platform, "mobile_web");
  assert.equal(records[0].sourceId, records[1].sourceId);
  assert.deepEqual(records.map(record => record.accountSessionId), [null, "canonical-session"]);
  assert.equal(records[0].device, undefined, "anonymous activity never acquires a device identity");
  assert.equal(records[1].device?.deviceLabel, "Desktop device");
  assert.ok(records[1].device && !("locationLabel" in records[1].device));

});

test("staging preview observes only verified guest access, never production or authenticated access", async () => {
  const prior = process.env.GUEST_FIRST_ACCESS_PREVIEW;
  const edge = process.env.RENDER;
  try {
    process.env.GUEST_FIRST_ACCESS_PREVIEW = "true";
    process.env.RENDER = "true";
    const { handler, records } = fixture();
    const post = handler("web", "staging");
    const headers = {cookie:"kt_analytics_consent=declined","cf-ipcountry":"NG",
      "user-agent":"Mozilla/5.0 (Windows NT 10.0) Chrome/140.0.0.0"};
    const first = await post(web(headers));
    assert.equal(first.status,202);
    assert.equal(records.length,0);
    const token = first.headers.get(tokenHeader);
    assert.ok(token);
    const response = await post(web({...headers,[tokenHeader]:token}));
    assert.equal(response.status,204);
    assert.equal(response.headers.get("set-cookie"),null);
    assert.deepEqual(records[0].guestAccess,{countryCode:null,deviceLabel:"Windows computer",browser:"Chrome 140",os:"Windows"});
    await post(web({[tokenHeader]:token,cookie:"__Secure-next-auth.session-token.0=jwt"}));
    assert.equal(records[1].guestAccess,undefined);
    const production = handler("web","production");
    const prodToken = (await production(web(headers))).headers.get(tokenHeader);
    assert.ok(prodToken);
    await production(web({...headers,[tokenHeader]:prodToken}));
    assert.equal(records[2].guestAccess,undefined);
  } finally {
    if (prior === undefined) delete process.env.GUEST_FIRST_ACCESS_PREVIEW;
    else process.env.GUEST_FIRST_ACCESS_PREVIEW = prior;
    if (edge === undefined) delete process.env.RENDER; else process.env.RENDER = edge;
  }
});

test("native guest credentials are transport and environment bound and transition to verified account sessions", async () => {
  const { handler, records } = fixture();
  const post = handler("native");
  const first = await post(native());
  assert.equal(first.status, 202);
  const token = first.headers.get(tokenHeader);
  assert.ok(token);
  assert.equal(records.length, 0);
  assert.equal(first.headers.get("set-cookie"), null);
  assert.equal((await post(native({ [tokenHeader]: token }))).status, 204);
  assert.equal((await post(native({ [tokenHeader]: token, authorization: "Bearer valid" }))).status, 204);
  const staging = handler("native", "staging");
  const staged = await staging(native({ [tokenHeader]: token }));
  assert.equal(staged.status, 202);
  const stagingToken = staged.headers.get(tokenHeader);
  assert.ok(stagingToken);
  assert.equal((await staging(native({ [tokenHeader]: stagingToken }))).status, 204);
  const website = handler("web");
  const issued = await website(web({ [tokenHeader]: token }));
  assert.equal(issued.status, 202);
  const webCredential = issued.headers.get(tokenHeader);
  assert.ok(webCredential);
  assert.equal(issued.headers.get("set-cookie"), null);
  assert.equal((await website(web({ [tokenHeader]: webCredential }))).status, 204);
  assert.equal(records[0].platform, "android");
  assert.equal(records[1].platform, "ios");
  assert.equal(records[0].sourceId, records[1].sourceId);
  assert.equal(records[1].accountSessionId, "canonical-session");
  assert.equal(new Set(records.map(record => record.sourceId)).size, 3);
});

test("a temporary credential renews the source before expiration and cannot be tampered with or replayed after expiry", () => {
  const input = { environment: "production", transport: "web", secret } as const;
  const first = renewPresenceCredential(null, { ...input, now: now.getTime() });
  const renewal = renewPresenceCredential(first.token, { ...input, now: now.getTime() + 26 * 60_000 });
  assert.equal(renewal.sourceId, first.sourceId);
  assert.notEqual(renewal.token, first.token);
  const expired = renewPresenceCredential(first.token, { ...input, now: now.getTime() + 30 * 60_000 });
  assert.notEqual(expired.sourceId, first.sourceId);
  const tampered = renewPresenceCredential(first.token.slice(0, -2) + "AB", { ...input, now: now.getTime() });
  assert.notEqual(tampered.sourceId, first.sourceId);
});

test("transport guards reject cross-site web requests and native requests with browser metadata", async () => {
  const { handler, records } = fixture();
  assert.equal((await handler("web")(web({ origin: "https://foreign.example" }))).status, 403);
  assert.equal((await handler("web")(web({ "sec-fetch-site": "cross-site" }))).status, 403);
  assert.equal((await handler("native")(native({ origin }))).status, 403);
  assert.equal((await handler("native")(native({ "x-mobile-platform": "web" }))).status, 403);
  assert.equal(records.length, 0);
});

test("only authenticated ingress automation evidence suppresses an otherwise eligible heartbeat", async () => {
  const { handler, records } = fixture();
  const stamp = String(now.getTime());
  const sign = (timestamp: string) =>
    timestamp + "." + createHmac("sha256", automationSecret).update(["verified-automation-v1", "production", webPath, timestamp].join("\n")).digest("base64url");
  const post = handler("web");
  const verified = await post(web({ "x-kt-verified-automation": sign(stamp) }));
  assert.equal(verified.status, 204);
  assert.equal(verified.headers.get(tokenHeader), null);
  assert.equal(verified.headers.get("set-cookie"), null);
  assert.equal(records.length, 0);
  const token = (await post(web())).headers.get(tokenHeader);
  assert.ok(token);
  const untrusted = await post(web({ [tokenHeader]: token, "user-agent": "Googlebot", "cf-verified-bot": "true", "x-kt-verified-automation": stamp + ".spoofer" }));
  assert.equal(untrusted.status, 204);
  await post(web({ [tokenHeader]: token, "x-kt-verified-automation": sign(String(now.getTime() - 61_000)) }));
  assert.equal(records.length, 2);
});

test("invalid authorization is not counted as a guest and storage failures never return success", async () => {
  const never = () => { throw new Error("must not run"); };
  const failures: string[] = [];
  const deps = { environment: () => "production" as const, now: () => now, secret: () => secret,
    automationSecret: () => undefined, admit: () => true, authenticate: async () => null, record: async () => {},
    onFailure: (environment: string) => failures.push(environment) };
  const invalid = createOnlinePresenceHandler("native", { ...deps, record: never });
  assert.equal((await invalid(native({ authorization: "Bearer invalid" }))).status, 401);
  const invalidWeb = createOnlinePresenceHandler("web", { ...deps, record: never });
  assert.equal((await invalidWeb(web({ cookie: "next-auth.session-token=expired" }))).status, 401);
  const down = createOnlinePresenceHandler("native", { ...deps, record: never });
  const credential = (await down(native())).headers.get(tokenHeader);
  assert.ok(credential);
  const unavailable = await down(native({ [tokenHeader]: credential }));
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get(tokenHeader), null);
  const limited = createOnlinePresenceHandler("native", { ...deps, admit: () => false, record: never });
  assert.equal((await limited(native())).status, 429);

  const disabled = createOnlinePresenceHandler("web", { ...deps, enabled: () => false, record: never });
  const disabledResponse = await disabled(web());
  assert.equal(disabledResponse.status, 503);
  assert.equal(disabledResponse.headers.get(tokenHeader), null);
  assert.deepEqual(failures, ["production"], "expected rejections do not signal an outage");
});

test("signed-in administrators contribute web presence; blocked admin guests never do", () => {
  for (const path of ["/", "/flights", "/hotels", "/cars", "/admin-guide"]) {
    assert.equal(isWebsiteOnlinePresenceRoute(path, false), true);
    assert.equal(isWebsiteOnlinePresenceRoute(path, true), true);
  }
  for (const path of ["/admin", "/admin/users", "/admin/platforms/devices", "/admin/platform-health"]) {
    assert.equal(isWebsiteOnlinePresenceRoute(path, false), false);
    assert.equal(isWebsiteOnlinePresenceRoute(path, true), true);
  }
  for (const path of ["/api", "/api/admin", "/mobile", "/mobile/legal", null]) {
    assert.equal(isWebsiteOnlinePresenceRoute(path, true), false);
    assert.equal(isWebsiteOnlinePresenceRoute(path, false), false);
  }
});

test("website monitoring detects invalid or conflicting public origins", () => {
  assert.equal(hasConsistentWebsitePresenceOrigin(), true);
  assert.equal(hasConsistentWebsitePresenceOrigin(undefined, "http://localhost:3000"), true);
  assert.equal(hasConsistentWebsitePresenceOrigin("https://staging.kurioticket.com/", "https://staging.kurioticket.com"), true);
  assert.equal(hasConsistentWebsitePresenceOrigin("https://kurioticket.com", "https://staging.kurioticket.com"), false);
  assert.equal(hasConsistentWebsitePresenceOrigin("https://name@kurioticket.com", undefined), false);
  assert.equal(hasConsistentWebsitePresenceOrigin("not a URL", undefined), false);
  assert.equal(hasConsistentWebsitePresenceOrigin("http://staging.kurioticket.com", "http://staging.kurioticket.com",
    "https://staging.kurioticket.com"), false);
});

test("independent live-country capture requires an authenticated edge and returned presence credential on all transports",async()=>{
  const keys=["GUEST_FIRST_ACCESS_PREVIEW","GUEST_LIVE_COUNTRY_ENABLED","BOT_EDGE_SECRET","RENDER"] as const;
  const before=keys.map(key=>process.env[key]);
  try {
    delete process.env.GUEST_FIRST_ACCESS_PREVIEW;
    process.env.GUEST_LIVE_COUNTRY_ENABLED="true";
    process.env.BOT_EDGE_SECRET="qa-only-country-edge-assertion-material";
    process.env.RENDER="true";
    const {handler,records}=fixture();
    for(const platform of ["desktop_web","mobile_web","ios","android"] as const){
      const isNative=platform==="ios"||platform==="android";
      const post=handler(isNative?"native":"web","staging");
      const send=(headers:Record<string,string>)=>post(isNative?native({"x-mobile-platform":platform,...headers}):web({"sec-ch-ua-mobile":platform==="mobile_web"?"?1":"?0",cookie:"kt_analytics_consent=declined",...headers}));
      const edge={"cf-ipcountry":"NG","cf-ipcity":"Lagos","cf-connecting-ip":"8.8.4.4","x-kurioticket-edge-auth":process.env.BOT_EDGE_SECRET!};
      const count=records.length;
      const first=await send(edge);
      assert.equal(first.status,202);
      assert.equal(records.length,count);
      const token=first.headers.get(tokenHeader);
      assert.ok(token);
      const response=await send({...edge,[tokenHeader]:token});
      assert.equal(response.status,204);
      assert.equal(response.headers.get("set-cookie"),null);
      assert.equal(records.at(-1)?.platform,platform);
      assert.equal(records.at(-1)?.guestLiveCountryCode,"NG");
      assert.equal(records.at(-1)?.guestAccess,undefined);
      assert.doesNotMatch(JSON.stringify(records.at(-1)),/Lagos|8\.8\.4\.4|qa-only-country-edge/);
      await send({"cf-ipcountry":"NG",[tokenHeader]:token});
      assert.equal(records.at(-1)?.guestLiveCountryCode,null);
      await send({...edge,"cf-ipcountry":"XX",[tokenHeader]:token});
      assert.equal(records.at(-1)?.guestLiveCountryCode,null);
      const signedIn: Record<string, string> = isNative ? { authorization: "Bearer valid" } : { cookie: "next-auth.session-token=jwt" };
      await send({...edge,...signedIn,[tokenHeader]:token});
      assert.equal(records.at(-1)?.accountSessionId,"canonical-session");
      assert.equal(records.at(-1)?.guestLiveCountryCode,undefined);
    }
    const prod=handler("web","production");
    const token=(await prod(web())).headers.get(tokenHeader)!;
    await prod(web({[tokenHeader]:token,"cf-ipcountry":"NG","x-kurioticket-edge-auth":process.env.BOT_EDGE_SECRET!}));
    assert.equal(records.at(-1)?.guestLiveCountryCode,undefined);
    delete process.env.GUEST_LIVE_COUNTRY_ENABLED;
    const disabled=handler("web","staging");
    const disabledToken=(await disabled(web())).headers.get(tokenHeader)!;
    await disabled(web({[tokenHeader]:disabledToken,"cf-ipcountry":"NG","x-kurioticket-edge-auth":process.env.BOT_EDGE_SECRET!}));
    assert.equal(records.at(-1)?.guestLiveCountryCode,undefined);
  } finally {keys.forEach((key,index)=>{if(before[index]===undefined)delete process.env[key];else process.env[key]=before[index];});}
});

test("verified Render heartbeats retain current country behind Next's proxy on all four platforms",async()=>{
  const keys=["GUEST_LIVE_COUNTRY_ENABLED","GUEST_LIVE_RENDER_INGRESS_VERIFIED","GUEST_FIRST_ACCESS_PREVIEW","RENDER"] as const;
  const before=keys.map(k=>process.env[k]);
  try {
    process.env.GUEST_LIVE_COUNTRY_ENABLED="true";
    process.env.GUEST_LIVE_RENDER_INGRESS_VERIFIED="true";
    process.env.RENDER="true";
    delete process.env.GUEST_FIRST_ACCESS_PREVIEW;
    const calls:string[]=[];
    let observedAt = now;
    const {handler,records}=fixture(createGuestCountryResolver(async ip=>{
      calls.push(ip);
      return ip === "8.8.8.8" ? "NG" : "GB";
    }), () => observedAt);
    const headers={"cf-connecting-ip":"8.8.8.8","cf-ipcountry":"US"};
    for(const platform of ["desktop_web", "mobile_web", "ios", "android"] as const){
      const isNative = platform === "ios" || platform === "android";
      const post=handler(isNative ? "native" : "web","staging");
      const send=(h:Record<string,string>)=>{
        const context: Record<string, string> = isNative ? { "x-mobile-platform": platform } : {
          origin, "sec-fetch-site": "same-origin", "sec-ch-ua-mobile": platform === "mobile_web" ? "?1" : "?0",
          cookie: "kt_analytics_consent=declined",
        };
        return post(new Request("http://localhost:10000" + (isNative ? nativePath : webPath), {
          method: "POST", headers: { ...context, ...h },
        }));
      };
      const count=records.length;
      const lookups=calls.length;
      const first=await send(headers);
      assert.equal(first.status,202);
      assert.equal(calls.length,lookups);
      assert.equal(records.length,count);
      const token=first.headers.get(tokenHeader);
      assert.ok(token);
      const response=await send({...headers,[tokenHeader]:token});
      assert.equal(response.status,204);
      assert.equal(response.headers.get("set-cookie"),null);
      assert.equal(records.at(-1)?.platform,platform);
      assert.equal(records.at(-1)?.guestLiveCountryCode,"NG");
      assert.equal(records.at(-1)?.guestAccess,undefined);
      assert.doesNotMatch(JSON.stringify(records.at(-1)),/8\.8\.8\.8/);
      const sourceId = records.at(-1)?.sourceId;

      observedAt = new Date(+observedAt + 30_000);
      assert.equal((await send({ ...headers, "cf-connecting-ip": "1.1.1.1", [tokenHeader]: token })).status, 204);
      assert.equal(records.at(-1)?.guestLiveCountryCode, "GB", "a network change uses the current request IP");
      assert.equal(records.at(-1)?.now, observedAt);
      assert.equal(records.at(-1)?.sourceId, sourceId);

      observedAt = new Date(+observedAt + 30_000);
      assert.equal((await send({ "cf-ipcountry": "US", "x-forwarded-for": "8.8.8.8", [tokenHeader]: token })).status, 204);
      assert.equal(records.at(-1)?.guestLiveCountryCode, null, "missing current evidence never reuses a prior country");
      assert.equal(records.at(-1)?.now, observedAt);
      assert.equal(records.at(-1)?.sourceId, sourceId);
      assert.equal(records.at(-1)?.accountSessionId, null);
    }
    assert.deepEqual(calls,["8.8.8.8", "1.1.1.1"]);
  } finally {keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i];});}
});

test("an unavailable optional country resolver never breaks verified guest presence on any platform", async () => {
  const keys = ["GUEST_LIVE_COUNTRY_ENABLED", "GUEST_FIRST_ACCESS_PREVIEW"] as const;
  const before = keys.map(k => process.env[k]);
  try {
    process.env.GUEST_LIVE_COUNTRY_ENABLED = "true";
    delete process.env.GUEST_FIRST_ACCESS_PREVIEW;
    const { handler, records } = fixture(async () => { throw new Error("synthetic lookup failure"); });
    for (const platform of ["desktop_web", "mobile_web", "ios", "android"] as const) {
      const isNative = platform === "ios" || platform === "android";
      const post = handler(isNative ? "native" : "web", "staging");
      const send = (headers: Record<string, string>) => post(isNative
        ? native({ "x-mobile-platform": platform, ...headers })
        : web({ "sec-ch-ua-mobile": platform === "mobile_web" ? "?1" : "?0", ...headers }));
      const token = (await send({})).headers.get(tokenHeader)!;
      const result = await send({ [tokenHeader]: token });
      assert.equal(result.status, 204);
      assert.equal(records.at(-1)?.platform, platform);
      assert.equal(records.at(-1)?.guestLiveCountryCode, null);
      assert.equal(records.at(-1)?.accountSessionId, null);
    }
  } finally {
    keys.forEach((key, index) => { if (before[index] === undefined) delete process.env[key]; else process.env[key] = before[index]; });
  }
});

test("website and mobile POST routes pass verified Render geography to deferred writers without a Worker", async () => {
  const stagingOrigin = "https://staging.kurioticket.com";
  const env = {
    ADMIN_NETWORK_LOCATION_RENDER_INGRESS_VERIFIED: "true",
    NEXT_PUBLIC_APP_URL: stagingOrigin,
    NEXTAUTH_URL: stagingOrigin,
    RENDER: "true",
    RENDER_SERVICE_ID: "srv-dabmo50jo6nc73881d60",
    TRAVEL_PROVIDER_MODE: "staging",
    ADMIN_LIVE_GUEST_NETWORK_ENABLED: "true",
    GUEST_LIVE_COUNTRY_ENABLED: "false",
    GUEST_FIRST_ACCESS_PREVIEW: "false",
    BOT_EDGE_SECRET: undefined,
    BOT_REQUIRE_EDGE: undefined,
    ONLINE_PRESENCE_INGRESS_SECRET: undefined,
  } as const;
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  const setEnvironment = (values: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    setEnvironment(env);
    for (const platform of ["desktop_web", "mobile_web", "ios", "android"] as const) {
      const nativePlatform = platform === "ios" || platform === "android";
      const renderIp = nativePlatform ? "2606:4700:4700::1111" : "8.8.4.4";
      const path = nativePlatform ? nativePath : webPath;
      for (const registered of [true, false]) {
        const accountSessionId = "fixture-" + platform;
        const records: OnlinePresenceHeartbeat[] = [];
        const tasks: Array<() => Promise<void>> = [];
        const publications: Array<{ heartbeat: OnlinePresenceHeartbeat; evidence: NetworkLocationEvidence }> = [];
        let heartbeatAt = now;
        const route = loadIsolatedModule<{ POST: (req: Request) => Promise<Response> }>("src/app" + path + "/route.ts", {
          "next/server": { after: (callback: () => Promise<void>) => tasks.push(callback) },
          "@/lib/onlinePresenceRoute": {
            createOnlinePresenceHandler: (...[transport, options]: Parameters<typeof createOnlinePresenceHandler>) =>
              createOnlinePresenceHandler(transport, { ...options, now: () => heartbeatAt }),
          },
          "@/lib/onlinePresenceCredential": { presenceSigningSecret: () => secret },
          "@/lib/stagingSafety": { getPublicEnvironment },
          "@/lib/web-api-auth": {
            resolveOptionalWebApiSession: async () => ({ accountSession: { id: accountSessionId, client: "WEB", platform: null } }),
          },
          "@/lib/mobile-security-route": { requireMobileSecurity: async () => ({ id: accountSessionId, platform }) },
          "@/services/guestPresenceActivityIdentity": { resolveGuestPresenceActivityIdentity: async () => null },
          "@/services/onlinePresenceService": {
            recordOnlinePresence: async (heartbeat: OnlinePresenceHeartbeat) => { records.push(heartbeat); return true; },
            recordOnlinePresenceNetworkLocation: async (heartbeat: OnlinePresenceHeartbeat, evidence: NetworkLocationEvidence) => {
              publications.push({ heartbeat, evidence });
            },
          },
        });
        const send = (token?: string, requestIp: string | null = renderIp) => {
          const platformHeaders: Record<string, string> = nativePlatform ? { "x-mobile-platform": platform } : {
            origin: stagingOrigin, "sec-fetch-site": "same-origin", "sec-ch-ua-mobile": platform === "mobile_web" ? "?1" : "?0",
          };
          const headers = new Headers(platformHeaders);
          if (registered) {
            if (nativePlatform) headers.set("authorization", "Bearer synthetic-session");
            else headers.set("cookie", "next-auth.session-token=synthetic-session");
          } else if (!nativePlatform) {
            headers.set("cookie", "kt_analytics_consent=declined");
          }
          if (token) headers.set(tokenHeader, token);
          if (requestIp) {
            headers.set("rndr-id", "render-request-fixture");
            headers.set("cf-connecting-ip", requestIp);
          }
          const host = nativePlatform ? stagingOrigin : "http://localhost:10000";
          return route.POST(new Request(host + path, { method: "POST", headers }));
        };

        const bootstrap = await send();
        assert.equal(bootstrap.status, 202);
        assert.equal(bootstrap.headers.get("set-cookie"), null);
        const token = bootstrap.headers.get(tokenHeader);
        assert.ok(token);
        assert.equal(tasks.length, 0);
        assert.equal(records.length, 0);

        const accepted = await send(token);
        assert.equal(accepted.status, 204);
        assert.equal(records[0]?.platform, platform);
        assert.equal(records[0]?.accountSessionId, registered ? accountSessionId : null);
        assert.equal(records[0]?.guestActivity, null);
        assert.equal(tasks.length, 1);
        assert.equal(publications.length, 0);

        heartbeatAt = new Date(+now + 45_000);
        // Optional work starts out of order after a newer accepted heartbeat.
        // A request without the required ingress evidence cannot create a location.
        assert.equal((await send(token, null)).status, 204);
        await tasks[1]?.();
        if (registered) {
          // Existing mandatory edge policy takes precedence over the fallback.
          process.env.BOT_REQUIRE_EDGE = "true";
          heartbeatAt = new Date(+now + 75_000);
          assert.equal((await send(token)).status, 204);
          await tasks[2]?.();
          delete process.env.BOT_REQUIRE_EDGE;
        }
        await tasks[0]();
        const verified = publications.filter(({ evidence }) => evidence.publicIp !== null);
        assert.equal(verified.length, 1);
        assert.equal(verified[0].heartbeat, records[0]);
        assert.equal(verified[0].evidence.publicIp, renderIp);
        assert.equal(verified[0].evidence.ingress, "verified-render");
        assert.deepEqual(verified[0].evidence.observation, {
          version: 2, publicIp: renderIp, countryCode: null, observedAt: now.toISOString(),
          resolvedAt: null, source: null, ingress: "verified-render",
        }, "Render captures the exact address without attesting a country");
        assert.equal(verified[0].evidence.observedAt, now.toISOString());
        assert.equal(records[1].now.toISOString(), new Date(+now + 45_000).toISOString());
      }
    }
  } finally {
    setEnvironment(previous);
  }
});
