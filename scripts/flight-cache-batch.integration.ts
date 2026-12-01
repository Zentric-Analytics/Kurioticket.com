import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { flightBatchTarget } from "./flight-cache-batch-target.mjs";
import { getPrisma } from "../src/lib/prisma";
import { Prisma } from "../src/generated/prisma/client";
import { buildFlightCacheUpsertQuery, createFlightResultCache, createPrismaFlightCacheBackend, type SharedFlightCacheRecord } from "../src/lib/searchCache";
import { getSearchLegs } from "../src/lib/flights/flightSearchJourney";
import { buildFlightItineraryKey } from "../src/services/travel/flightOfferInventory";
import type { FlightLeg, FlightSearchParams, NormalizedFlightResult } from "../src/lib/types";

process.env.DATABASE_URL = flightBatchTarget(process.env); // Guard before getPrisma/connection.
const search: FlightSearchParams = {tripType:"round-trip",origin:"LAX",destination:"SFO",departureDate:"2035-12-25",returnDate:"2035-12-29",adults:1,children:0,infants:0,travelers:1,cabinClass:"economy"};
const searchKey = JSON.stringify(["flight-search-compatibility-v1",search.tripType,getSearchLegs(search),1,0,0,"economy"]);
const fixturePrefix = "batch-experiment-"+randomUUID()+"-";
const now = Date.now(), expiry = now+1_800_000;
const leg = (outbound:boolean):FlightLeg => ({direction:outbound?"outbound":"return",legIndex:outbound?0:1,originAirport:outbound?"LAX":"SFO",destinationAirport:outbound?"SFO":"LAX",departureTime:`2035-12-${outbound?"25":"29"}T10:00:00Z`,arrivalTime:`2035-12-${outbound?"25":"29"}T12:00:00Z`,duration:"2h",durationMinutes:120,stops:0,layovers:[],segments:[{originAirport:outbound?"LAX":"SFO",destinationAirport:outbound?"SFO":"LAX",departureTime:`2035-12-${outbound?"25":"29"}T10:00:00Z`,arrivalTime:`2035-12-${outbound?"25":"29"}T12:00:00Z`,airlineName:"Synthetic Air",flightNumber:"SY100"}]});
function offer(id:string,index:number):NormalizedFlightResult {
  return {id,provider:"Duffel",providerOfferId:"synthetic-"+id,providerExpiresAt:expiry,airlineName:"Synthetic Air",originAirport:"LAX",destinationAirport:"SFO",departureTime:"2035-12-25T10:00:00Z",arrivalTime:"2035-12-25T12:00:00Z",duration:"4h",durationMinutes:240,stops:0,layovers:[],legs:[leg(true),leg(false)],cabinClass:"economy",baggageInfo:"Synthetic terms ".repeat(180),refundInfo:"Synthetic refund information",price:100+index%450,currency:"USD",bookingUrl:"",partnerRedirectUrl:"",valueScore:1,riskScore:1,comfortScore:1,travelConfidenceScore:1,travelEffortScore:1,recommendationReasons:[],badges:[],rawProviderReference:{providerResourceIds:["synthetic-reference-must-not-be-persisted"]}};
}
function record(value:NormalizedFlightResult):SharedFlightCacheRecord {
  const {rawProviderReference:_raw,...normalizedResult}=JSON.parse(JSON.stringify(value)); void _raw;
  return {publicResultId:value.id,normalizedResult,searchContext:search,searchKey,itineraryKey:(value.legs??[]).map(buildFlightItineraryKey).join("|"),expiresAt:expiry};
}
const sleep = (ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const db=getPrisma();
let scenario:Record<string,string|number>={stage:"startup"};
type Measurement = {statements:number;queryMs:number;transactionMs:number;maxParameterBytes:number;maxSqlBytes:number};
let measurement:Measurement;
function resetMeasurement(){measurement={statements:0,queryMs:0,transactionMs:0,maxParameterBytes:0,maxSqlBytes:0};}
const instrumented = new Proxy(db, {get(target,property){
  if(property==="$transaction") return async (work:(tx:Prisma.TransactionClient)=>Promise<unknown>,options:{maxWait?:number;timeout?:number})=>{
    const started=performance.now();
    try{return await target.$transaction(async tx=>work(new Proxy(tx,{get(transaction,key){
      if(key==="$queryRaw") return async (query:Prisma.Sql)=>{
        measurement.statements++;
        const bytes=query.values.reduce<number>((total,value)=>total+Buffer.byteLength(typeof value==="string"?value:String(value)),0);
        assert.ok(bytes<=4*1024*1024,"Synthetic statement parameter bytes must remain bounded");
        measurement.maxParameterBytes=Math.max(measurement.maxParameterBytes,bytes);
        measurement.maxSqlBytes=Math.max(measurement.maxSqlBytes,Buffer.byteLength(query.text));
        const at=performance.now();try{return await transaction.$queryRaw(query);}finally{measurement.queryMs+=performance.now()-at;}
      };
      const value=Reflect.get(transaction,key);return typeof value==="function"?value.bind(transaction):value;
    }})),options);}finally{measurement.transactionMs+=performance.now()-started;}
  };
  const value=Reflect.get(target,property);return typeof value==="function"?value.bind(target):value;
}});
async function verify(prefix:string,values:NormalizedFlightResult[]) {
  const rows=await db.flightResultCache.findMany({where:{publicResultId:{startsWith:prefix}},orderBy:{publicResultId:"asc"}});
  assert.equal(rows.length,values.length);
  const expected=new Map(values.map(value=>[value.id,record(value)]));
  for(const row of rows){const value=expected.get(row.publicResultId);assert.ok(value);assert.deepEqual(row.normalizedResult,value.normalizedResult);assert.deepEqual(row.searchContext,search);assert.equal(row.searchKey,searchKey);assert.equal(row.itineraryKey,value.itineraryKey);assert.equal(row.expiresAt.getTime(),expiry);}
  // Keep real independent database lookups while preventing an artificial
  // future-time expiry probe from deleting other fixtures through cleanup.
  const readBackend=createPrismaFlightCacheBackend();
  const reader=createFlightResultCache({...readBackend,cleanupExpired:async()=>0});
  for(const value of [values[0],values[Math.floor(values.length/2)],values.at(-1)!]){
    assert.deepEqual(await reader.get(value.id,now+1),record(value).normalizedResult);
    assert.deepEqual(await reader.getSearch(value.id,now+1),search);
  }
  for(const value of [values[0],values[Math.floor(values.length/2)],values.at(-1)!])
    assert.equal(await reader.get(value.id,expiry),null);
  assert.equal(await db.flightResultCache.count({where:{publicResultId:{startsWith:prefix}}}),values.length);
}
async function profile() {
  const output=[];
  // Balanced orders; repeat0 is a reported warm-up, never mixed into measured medians.
  const orders=[[50,100,200],[50,100,200],[200,50,100],[100,200,50]] as const;
  for(const count of [120,1000,1719,2758,5000]) for(let repeat=0;repeat<4;repeat++) for(const batchSize of orders[repeat]){
    const prefix=fixturePrefix+`${count}-${repeat}-${batchSize}-`;
    const values=Array.from({length:count},(_,index)=>offer(prefix+index,index));
    const records=values.map(record),offerBytes=records.map(row=>Buffer.byteLength(JSON.stringify(row.normalizedResult)));
    assert.ok(Math.max(...offerBytes)<=16*1024 && offerBytes.reduce((a,b)=>a+b,0)<=40*1024*1024);
    const constructionAt=performance.now();
    for(let offset=0;offset<records.length;offset+=batchSize) buildFlightCacheUpsertQuery(records.slice(offset,offset+batchSize));
    const separateConstructionProbeMs=performance.now()-constructionAt;
    try{
      for(const workload of ["insert","conflict-update"] as const){
        scenario={stage:"profile",count,repeat,batchSize,workload};
        const input=workload==="insert"?values:values.map(value=>({...value,price:value.price+10}));
        resetMeasurement();
        const writer=createFlightResultCache(createPrismaFlightCacheBackend(()=>instrumented,batchSize));
        const started=performance.now(); const certificate=await writer.remember(input,now,search); const callerMs=performance.now()-started;
        assert.equal(certificate.persisted,true);assert.equal(certificate.validForMs,expiry-now);
        assert.equal(measurement.statements,Math.ceil(count/batchSize));
        await verify(prefix,input);
        output.push({count,repeat,warmup:repeat===0,batchSize,workload,callerMs,...measurement,separateConstructionProbeMs,offerBytes:{min:Math.min(...offerBytes),max:Math.max(...offerBytes)}});
      }
    }finally{await db.flightResultCache.deleteMany({where:{publicResultId:{startsWith:prefix}}});}
  }
  console.info("[flight-batch:isolated-profile]",JSON.stringify({synthetic:true,postgres:18,scope:"Loopback CI timing; not Render/Android latency. Construction is a separate pure-builder probe, not a measured subspan of caller time.",output}));
}
async function rollbackCases() {
  for(const batchSize of [50,100,200] as const) for(const workload of ["insert","update"] as const){
    scenario={stage:"rollback",batchSize,workload};
    const suffix=randomUUID().replaceAll("-",""); const prefix=fixturePrefix+`failure-${suffix}-`;
    const fn=`batch_failure_${suffix}`,sequence=`batch_sequence_${suffix}`;
    const values=Array.from({length:401},(_,index)=>offer(prefix+index,index)),records=values.map(record);
    if(workload==="update")await db.flightResultCache.createMany({data:records.map(row=>({publicResultId:row.publicResultId,normalizedResult:row.normalizedResult as unknown as Prisma.InputJsonValue,searchContext:search as unknown as Prisma.InputJsonValue,searchKey,itineraryKey:row.itineraryKey,expiresAt:new Date(expiry)}))});
    try{
      await db.$executeRawUnsafe(`CREATE SEQUENCE "${sequence}"`);
      await db.$executeRawUnsafe(`CREATE FUNCTION "${fn}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."publicResultId" LIKE '${prefix}%' THEN PERFORM nextval('"${sequence}"'); IF NEW."publicResultId" = '${prefix}400' THEN RAISE EXCEPTION 'synthetic later statement failure'; END IF; END IF; RETURN NEW; END $$`);
      await db.$executeRawUnsafe(`CREATE TRIGGER "${fn}" BEFORE INSERT OR UPDATE ON "FlightResultCache" FOR EACH ROW EXECUTE FUNCTION "${fn}"()`);
      resetMeasurement();
      const backend=createPrismaFlightCacheBackend(()=>instrumented,batchSize);
      await assert.rejects(()=>backend.write(records.map(row=>({...row,normalizedResult:{...row.normalizedResult,price:9999}}))));
      const sequenceRows=await db.$queryRawUnsafe<Array<{last_value:bigint;is_called:boolean}>>(`SELECT last_value,is_called FROM "${sequence}"`);
      assert.equal(sequenceRows[0].is_called,true);assert.ok(Number(sequenceRows[0].last_value)>batchSize,"Failure must occur after an earlier statement ran");
      if(workload==="insert")assert.equal(await db.flightResultCache.count({where:{publicResultId:{startsWith:prefix}}}),0);else await verify(prefix,values);
      console.info("[flight-batch:rollback]",JSON.stringify({synthetic:true,batchSize,workload,earlierStatementsRan:true,atomicityVerified:true}));
    }finally{
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${fn}" ON "FlightResultCache"`);
      await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${fn}"()`);
      await db.$executeRawUnsafe(`DROP SEQUENCE IF EXISTS "${sequence}"`);
      await db.flightResultCache.deleteMany({where:{publicResultId:{startsWith:prefix}}});
      await sleep(5100); // Preserve the real cache gate's failure cooldown; excluded from profiles.
    }
  }
}
async function duplicates() {
  // Expose existing SQL semantics rather than silently claiming arbitrary duplicate input is equivalent.
  for(const batchSize of [50,100,200] as const) for(const duplicateAt of [1,75]){
    scenario={stage:"duplicates",batchSize,duplicateAt};
    const prefix=fixturePrefix+`duplicate-${batchSize}-${duplicateAt}-`;
    const values=Array.from({length:101},(_,index)=>offer(prefix+index,index));
    values[duplicateAt]={...values[duplicateAt],id:values[0].id};
    const sameStatement=Math.floor(duplicateAt/batchSize)===0;
    try{
      resetMeasurement(); const backend=createPrismaFlightCacheBackend(()=>instrumented,batchSize);
      if(sameStatement){await assert.rejects(()=>backend.write(values.map(record)));assert.equal(await db.flightResultCache.count({where:{publicResultId:{startsWith:prefix}}}),0);}
      else {await backend.write(values.map(record));const stored=await db.flightResultCache.findUnique({where:{publicResultId:values[0].id}});assert.deepEqual(stored?.normalizedResult,record(values[duplicateAt]).normalizedResult);}
      console.info("[flight-batch:duplicates]",JSON.stringify({synthetic:true,batchSize,duplicateAt,outcome:sameStatement?"atomic-rejection":"later-statement-update",adoptionRequiresExplicitDuplicateContract:true}));
    }finally{await db.flightResultCache.deleteMany({where:{publicResultId:{startsWith:prefix}}});if(sameStatement)await sleep(5100);}
  }
}
(async()=>{try{await profile();await rollbackCases();await duplicates();}finally{await db.$disconnect();}})().catch(error=>{
  const code=typeof error?.code==="string"&&["P2010","P2028","ERR_ASSERTION"].includes(error.code)?error.code:"unexpected";
  console.error("[flight-batch:failed]",JSON.stringify({scenario,code,scope:"Only isolated synthetic fixtures; raw database error/payload omitted"}));process.exitCode=1;
});
