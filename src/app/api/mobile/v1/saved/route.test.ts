import assert from "node:assert/strict";import test from "node:test";import { DuplicateSavedItemError,SavedItemNotFoundError } from "@/services/savedRecentService";import { createSavedHandlers } from "./route";

import { Prisma } from "@/generated/prisma/client";
import type { createUserSavedItem } from "@/services/savedRecentService";
import { savedMutationCapability, savedMutationCapabilityHeader, savedMutationClockHeader, savedMutationCommandHeader, savedMutationCommandKey, savedMutationSearchHeader } from "@/shared/savedMutationProtocol";
import { nativeAnalyticsChoiceHeader } from "@/lib/visitor-consent-constants";
const createFixture: typeof createUserSavedItem = async (userId, input) => {
  const base = { id: "1", userId, createdAt: new Date("2026-09-12T00:00:00Z") };
  if (input.type === "flight") return { ...base, ...input, payload: {}, flightNumber: input.flightNumber ?? null, departureTime: new Date(input.departureTime), arrivalTime: new Date(input.arrivalTime), price: new Prisma.Decimal(input.price) };
  if (input.type === "hotel") return { ...base, ...input, payload: {}, checkIn: new Date(input.checkIn), checkOut: new Date(input.checkOut), totalPrice: new Prisma.Decimal(input.totalPrice) };
  if (input.type === "search") return { ...base, type: "FLIGHT", label: null, origin: null, destination: input.destination ?? null, checkIn: null, checkOut: null, query: {} };
  return assert.fail("Unexpected car fixture");
};

const active=async()=>({user:{id:"u1",status:"ACTIVE"}});const req=(method="GET",body?:unknown,url="https://x/api/mobile/v1/saved")=>new Request(url,{method,body:body===undefined?undefined:JSON.stringify(body),headers:{"content-type":"application/json"}});const flight={type:"flight",provider:"p",airlineName:"A",originAirport:"LOS",destinationAirport:"LHR",departureTime:"2027-01-01T00:00:00Z",arrivalTime:"2027-01-01T06:00:00Z",price:10,currency:"USD",payload:{}};const hotel={type:"hotel",provider:"p",hotelName:"H",destination:"Paris",checkIn:"2027-01-01T00:00:00Z",checkOut:"2027-01-02T00:00:00Z",totalPrice:10,currency:"USD",payload:{}};const search={type:"search",searchType:"flight",destination:"Paris",query:{destination:"Paris"}};
test("saved rejects missing and inactive sessions",async()=>{for(const session of [async()=>null,async()=>({user:{id:"u",status:"DISABLED"}})])assert.equal((await createSavedHandlers({session,list:async()=>({items:[],summary:{flights:0,hotels:0,cars:0,searches:0,total:0}}),create:async()=>assert.fail("Unexpected creation"),remove:async()=>{}}).GET(req())).status,401);});test("saved validates filter and lists scoped user",async()=>{let user="";const h=createSavedHandlers({session:active,list:async u=>(user=u,{items:[],summary:{flights:0,hotels:0,cars:0,searches:0,total:0}}),create:async()=>assert.fail("Unexpected creation"),remove:async()=>{}});assert.equal((await h.GET(req("GET",undefined,"https://x/api/mobile/v1/saved?type=nope"))).status,400);assert.equal((await h.GET(req())).status,200);assert.equal(user,"u1");});for(const payload of [flight,hotel,search])test(`creates ${payload.type}`,async()=>assert.equal((await createSavedHandlers({session:active,list:async()=>({items:[],summary:{flights:0,hotels:0,cars:0,searches:0,total:0}}),create:createFixture,remove:async()=>{}}).POST(req("POST",payload))).status,201));test("saved rejects invalid and duplicates",async()=>{const h=createSavedHandlers({session:active,list:async()=>({items:[],summary:{flights:0,hotels:0,cars:0,searches:0,total:0}}),create:async()=>{throw new DuplicateSavedItemError("duplicate")},remove:async()=>{}});assert.equal((await h.POST(req("POST",{}))).status,400);assert.equal((await h.POST(req("POST",flight))).status,409);});test("delete is user scoped and missing is 404",async()=>{let user="";const ok=createSavedHandlers({session:active,list:async()=>({items:[],summary:{flights:0,hotels:0,cars:0,searches:0,total:0}}),create:async()=>assert.fail("Unexpected creation"),remove:async(u)=>{user=u}});assert.equal((await ok.DELETE(req("DELETE",{type:"flight",id:"other"}))).status,200);assert.equal(user,"u1");const missing=createSavedHandlers({session:active,list:async()=>({items:[],summary:{flights:0,hotels:0,cars:0,searches:0,total:0}}),create:async()=>assert.fail("Unexpected creation"),remove:async()=>{throw new SavedItemNotFoundError("missing")}});assert.equal((await missing.DELETE(req("DELETE",{type:"flight",id:"x"}))).status,404);});

test("native advertises keyed mutations and uses only the canonical bearer session", async () => {
  const key = savedMutationCommandKey("3f9c2c09-c2b2-4bc4-b0bb-a89f02aac11b");
  const deleteKey = savedMutationCommandKey("d425eef9-263a-4c89-9fe9-f61ae2f356a8");
  const receipt = "5e83380d-d866-407d-a053-b103870e8cbb";
  const seen: unknown[][] = [];
  let id: string | undefined = "session-a";
  const handlers = createSavedHandlers({
    session: async () => ({ id, ...(await active()) }),
    list: async () => ({ items: [], summary: { flights: 0, hotels: 0, cars: 0, searches: 0, total: 0 } }),
    create: createFixture,
    remove: async () => undefined,
    createWithReceipt: async (user, input, _attribution, command) => {
      seen.push([user, command.key, command.accountSessionId, command.searchRequestId, command.searchScopeAllowed]);
      return { item: await createFixture(user, input), mutationReceipt: receipt };
    },
    removeWithReceipt: async (user, _input, _attribution, command) => {
      seen.push([user, command.key, command.accountSessionId, command.searchRequestId, command.searchScopeAllowed]);
      return { mutationReceipt: receipt };
    },
  });
  function keyed(method: "POST" | "DELETE", key: string) {
    const request = req(method, method === "POST" ? hotel : { type: "hotel", id: "1" });
    request.headers.set(savedMutationCommandHeader, key);
    return request;
  }

  assert.equal((await handlers.GET(req())).headers.get(savedMutationCapabilityHeader), savedMutationCapability);
  const skewedKey = savedMutationCommandKey("3f9c2c09-c2b2-4bc4-b0bb-a89f02aac11b", Date.now() + 60 * 60_000);
  for (const method of ["POST", "DELETE"] as const) {
    const before = Date.now();
    const rejected = await handlers[method](keyed(method, skewedKey));
    const serverTime = Number(rejected.headers.get(savedMutationClockHeader));
    assert.equal(rejected.status, 400);
    assert.ok(serverTime >= before && serverTime <= Date.now());
  }
  const invalidPayload = req("POST", {});
  invalidPayload.headers.set(savedMutationCommandHeader, key);
  const malformed = await handlers.POST(invalidPayload);
  assert.equal(malformed.status, 400);
  assert.equal(malformed.headers.get(savedMutationClockHeader), null);
  id = undefined;
  const noSession = await handlers.POST(keyed("POST", "invalid-key"));
  assert.equal(noSession.status, 412);
  assert.equal(noSession.headers.get(savedMutationClockHeader), null);
  assert.equal(seen.length, 0);
  assert.equal((await (await handlers.POST(req("POST", hotel))).json()).mutationReceipt, undefined);
  assert.deepEqual(await (await handlers.DELETE(req("DELETE", { type: "hotel", id: "1" }))).json(), { success: true });

  id = "session-a";
  const searchRequest = "3f9c2c09-c2b2-4bc4-b0bb-a89f02aac11b";
  const save = keyed("POST", key);
  save.headers.set(savedMutationSearchHeader, searchRequest.toUpperCase());
  const saved = await handlers.POST(save);
  assert.equal(saved.status, 201);
  assert.equal((await saved.json()).mutationReceipt, receipt);
  const remove = keyed("DELETE", deleteKey);
  remove.headers.set(savedMutationSearchHeader, searchRequest);
  remove.headers.set(nativeAnalyticsChoiceHeader, "declined");
  const removed = await handlers.DELETE(remove);
  assert.equal(removed.status, 200);
  assert.deepEqual(await removed.json(), { success: true, mutationReceipt: receipt });
  assert.deepEqual(seen, [["u1", key, "session-a", searchRequest, true], ["u1", deleteKey, "session-a", searchRequest, false]]);
});
