import test from "node:test";
import assert from "node:assert/strict";
import { createGuestCountryResolver, guestLiveCountryEnabled, guestLiveCountryObservation, renderGuestCountryIp, safeGuestLiveCountry } from "./guestLiveCountry";

test("only separately enabled staging and authenticated edge can attest a valid country",()=>{
  const keys=["GUEST_LIVE_COUNTRY_ENABLED","BOT_EDGE_SECRET","RENDER","GUEST_FIRST_ACCESS_PREVIEW"] as const;
  const prior=keys.map(key=>process.env[key]);
  try {
    delete process.env.GUEST_LIVE_COUNTRY_ENABLED;
    delete process.env.GUEST_FIRST_ACCESS_PREVIEW;
    process.env.BOT_EDGE_SECRET="synthetic-qa-assertion-material-for-tests";
    process.env.RENDER="true";
    const request=(country:string,assertion?:string)=>new Request("https://example.invalid",{headers:{"cf-ipcountry":country,"cf-ipcity":"Lagos","cf-connecting-ip":"8.8.4.4",...(assertion?{"x-kurioticket-edge-auth":assertion}:{})}});
    const secret=process.env.BOT_EDGE_SECRET!;
    assert.equal(guestLiveCountryEnabled("staging"),false);
    assert.equal(guestLiveCountryObservation(request("NG",secret),"staging"),null);
    process.env.GUEST_LIVE_COUNTRY_ENABLED="true";
    assert.equal(guestLiveCountryEnabled("staging"),true);
    assert.equal(guestLiveCountryEnabled("production"),false);
    assert.equal(guestLiveCountryObservation(request("NG",secret),"staging"),"NG");
    assert.equal(guestLiveCountryObservation(request("NG",secret),"production"),null);
    assert.equal(guestLiveCountryObservation(request("NG"),"staging"),null);
    assert.equal(guestLiveCountryObservation(request("NG","wrong"),"staging"),null);
    for(const country of ["XX","T1","ZZ","","NGA"])assert.equal(guestLiveCountryObservation(request(country,secret),"staging"),null);
    assert.equal(safeGuestLiveCountry("ng"),"NG");
  } finally {keys.forEach((key,i)=>{if(prior[i]===undefined)delete process.env[key];else process.env[key]=prior[i];});}
});

test("the guest-country trial accepts visitor evidence and rejects incomplete Worker assertions", async t => {
  const settings = {
    GUEST_LIVE_COUNTRY_ENABLED: "true", GUEST_LIVE_RENDER_INGRESS_VERIFIED: "true",
    BOT_EDGE_SECRET: "synthetic-qa-assertion-material-for-tests",
    RENDER: "true", NEXT_PUBLIC_APP_URL: "https://staging.example.invalid",
  };
  const before = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const request = (headers: Record<string, string>) => new Request("https://staging.example.invalid/api/identity/online-presence", { headers });
  const calls: string[] = [];
  const resolve = createGuestCountryResolver(async ip => { calls.push(ip); return "NG"; });
  const signed = { "x-kurioticket-edge-auth": settings.BOT_EDGE_SECRET, "x-kurioticket-edge-version": "1" };
  const country = { ...signed, "x-kurioticket-edge-country": "NG" };
  assert.equal(await resolve(request({
    ...country, "x-kurioticket-edge-geo-version": "1",
  }), "staging"), "NG", "the country can stand on its own when the Worker attests visitor geography");
  assert.equal(await resolve(request({
    ...country, "cf-worker": "downstream.example", "x-kurioticket-edge-ip": "8.8.4.4",
  }), "staging"), "NG", "the protected visitor IP vouches for older V1 countries through subsequent hops");
  assert.equal(await resolve(request({
    "x-kurioticket-edge-auth": settings.BOT_EDGE_SECRET, "cf-connecting-ip": "8.8.4.4", "cf-ipcountry": "NG",
  }), "staging"), "NG", "legacy country still works for an authenticated public visitor");
  const rejected: Record<string, string>[] = [
    { ...country, "cf-connecting-ip": "8.8.4.4" },
    { ...country, "cf-connecting-ip": "8.8.4.4", "cf-worker": "upstream.example" },
    { ...country, "x-kurioticket-edge-ip": "2a06:98c0:3600:0:0:0:0:103" },
    { ...country, "x-kurioticket-edge-ip": "10.0.0.1", "x-kurioticket-edge-geo-version": "1" },
    { ...country, "x-kurioticket-edge-auth": "wrong", "cf-connecting-ip": "8.8.4.4" },
    { "x-kurioticket-edge-auth": settings.BOT_EDGE_SECRET, "cf-connecting-ip": "8.8.4.4", "cf-ipcountry": "NG", "cf-worker": "upstream.example" },
  ];
  for (const headers of rejected) {
    assert.equal(guestLiveCountryObservation(request(headers), "staging"), null);
    assert.equal(await resolve(request(headers), "staging"), null);
  }
  assert.deepEqual(calls, [], "incomplete edge claims never fall through to provider lookup");
  assert.equal(await resolve(request({ ...signed, "x-kurioticket-edge-ip": "8.8.4.4" }), "staging"), "NG");
  assert.deepEqual(calls, ["8.8.4.4"], "the exact verified edge address is eligible for country lookup");
});

test("live fallback trusts managed public client IP, not an unauthenticated country header",async()=>{
  const keys=["GUEST_LIVE_COUNTRY_ENABLED","BOT_EDGE_SECRET","RENDER","NEXT_PUBLIC_APP_URL","RENDER_EXTERNAL_HOSTNAME","GUEST_FIRST_ACCESS_PREVIEW","GUEST_LIVE_RENDER_INGRESS_VERIFIED"] as const;
  const before=keys.map(key=>process.env[key]);
  try {
    process.env.GUEST_LIVE_COUNTRY_ENABLED="true";
    delete process.env.GUEST_FIRST_ACCESS_PREVIEW;
    process.env.RENDER="true";
    process.env.NEXT_PUBLIC_APP_URL="https://staging.example.invalid";
    process.env.RENDER_EXTERNAL_HOSTNAME="qa.onrender.com";
    process.env.BOT_EDGE_SECRET="qa-only-country-edge-assertion-material";
    const calls:string[]=[];
    const resolve=createGuestCountryResolver(async ip=>{calls.push(ip);return ip==="8.8.8.8"?"NG":"GB";});
    const req=(headers:Record<string,string>,host="staging.example.invalid")=>new Request("https://"+host+"/api/identity/online-presence",{headers});
    const headers={"cf-connecting-ip":"8.8.8.8","cf-ipcountry":"US","x-country":"US","x-forwarded-for":"1.1.1.1"};
    delete process.env.GUEST_LIVE_RENDER_INGRESS_VERIFIED;
    assert.equal(await resolve(req(headers),"staging"),null,"hostname and RENDER alone are not trusted ingress");
    assert.deepEqual(calls,[]);
    process.env.GUEST_LIVE_RENDER_INGRESS_VERIFIED="true";
    assert.equal(await resolve(req(headers),"staging"),"NG");
    assert.equal(await resolve(req({...headers,"cf-ipcountry":"JP"}),"staging"),"NG");
    assert.deepEqual(calls,["8.8.8.8"]);
    assert.equal(await resolve(req(headers,"other.example.invalid"),"staging"),null);
    assert.equal(await resolve(req({"cf-ipcountry":"NG","x-forwarded-for":"8.8.8.8"}),"staging"),null);
    assert.equal(await resolve(req({...headers,"cf-worker":"foreign.example"}),"staging"),null);
    assert.equal(await resolve(req({"cf-connecting-ip":"2a06:98c0:3600::103"}),"staging"),null);
    assert.equal(await resolve(req({"cf-connecting-ip":"127.0.0.1"}),"staging"),null);
    assert.equal(await resolve(req(headers),"production"),null);
    assert.equal(await resolve(req({...headers,"x-kurioticket-edge-auth":process.env.BOT_EDGE_SECRET!}),"staging"),"US");
    assert.deepEqual(calls,["8.8.8.8"]);
    assert.equal(await resolve(req({"cf-connecting-ip":"1.1.1.1"},"qa.onrender.com"),"staging"),"GB");
    assert.deepEqual(calls,["8.8.8.8","1.1.1.1"]);
    delete process.env.RENDER;
    assert.equal(renderGuestCountryIp(req(headers)),null);
    assert.equal(await resolve(req(headers),"staging"),null);
    delete process.env.GUEST_LIVE_COUNTRY_ENABLED;
    assert.equal(await resolve(req({...headers,"x-kurioticket-edge-auth":process.env.BOT_EDGE_SECRET!}),"staging"),null);
  } finally {keys.forEach((key,i)=>{if(before[i]===undefined)delete process.env[key];else process.env[key]=before[i];});}
});

test("verified Render ingress accepts Next internal URLs only with valid public configuration", () => {
  const keys = ["RENDER", "GUEST_LIVE_RENDER_INGRESS_VERIFIED", "NEXT_PUBLIC_APP_URL", "RENDER_EXTERNAL_HOSTNAME"] as const;
  const before = keys.map(key => process.env[key]);
  const canonical = "https://staging.example.invalid";
  const request = (url: string, headers: Record<string, string> = {}) => new Request(url + "/api/identity/online-presence", {
    headers: { "cf-connecting-ip": "8.8.8.8", ...headers },
  });
  const internal = ["localhost", "127.0.0.1", "0.0.0.0", "[::]", "[::1]"];
  try {
    process.env.RENDER = "true";
    process.env.GUEST_LIVE_RENDER_INGRESS_VERIFIED = "true";
    process.env.NEXT_PUBLIC_APP_URL = canonical;
    process.env.RENDER_EXTERNAL_HOSTNAME = "qa.onrender.com";
    assert.equal(renderGuestCountryIp(request(canonical)), "8.8.8.8");
    assert.equal(renderGuestCountryIp(request("https://qa.onrender.com")), "8.8.8.8");
    for (const host of internal) {
      const url = "http://" + host + ":10000";
      assert.equal(renderGuestCountryIp(request(url)), "8.8.8.8", host);
      assert.equal(renderGuestCountryIp(request(url, {
        host: "untrusted.example", "x-forwarded-host": "untrusted.example", "cf-ipcountry": "US",
      })), "8.8.8.8", "headers do not establish or expand the configured trust boundary");
      for (const ip of ["127.0.0.1", "10.1.2.3", "::1", "fc00::1", "203.0.113.1",
        "2a06:98c0:3600::103", "2a06:98c0:3600:0:0:0:0:103", "not-an-ip"]) {
        assert.equal(renderGuestCountryIp(request(url, { "cf-connecting-ip": ip })), null, ip);
      }
      assert.equal(renderGuestCountryIp(request(url, { "cf-worker": "foreign.example" })), null);
    }
    for (const url of ["https://other.example.invalid", "http://10.1.2.3:10000", "http://localhost.untrusted.example:10000"]) {
      assert.equal(renderGuestCountryIp(request(url, {
        host: "staging.example.invalid", "x-forwarded-host": "staging.example.invalid",
        forwarded: "host=staging.example.invalid;proto=https",
      })), null, "request headers cannot make an unconfigured target eligible");
    }
    for (const configured of [undefined, "", "invalid", "ftp://staging.example.invalid", "https://name:password@staging.example.invalid",
      "https://staging.example.invalid/path", "https://staging.example.invalid?query=1", "https://staging.example.invalid#fragment",
      "http://localhost:10000", "http://127.0.0.1:10000", "http://10.1.2.3:10000", "http://[::1]:10000"]) {
      if (configured === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
      else process.env.NEXT_PUBLIC_APP_URL = configured;
      assert.equal(renderGuestCountryIp(request("http://localhost:10000")), null, "invalid public configuration stays closed");
      assert.equal(renderGuestCountryIp(request("https://qa.onrender.com")), null);
    }
    process.env.NEXT_PUBLIC_APP_URL = canonical;
    delete process.env.GUEST_LIVE_RENDER_INGRESS_VERIFIED;
    assert.equal(renderGuestCountryIp(request("http://localhost:10000")), null);
    process.env.GUEST_LIVE_RENDER_INGRESS_VERIFIED = "true";
    delete process.env.RENDER;
    assert.equal(renderGuestCountryIp(request("http://localhost:10000")), null);
  } finally {
    keys.forEach((key, i) => { if (before[i] === undefined) delete process.env[key]; else process.env[key] = before[i]; });
  }
});
