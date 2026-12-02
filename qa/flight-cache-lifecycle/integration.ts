import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { flightBatchTarget } from "../../scripts/flight-cache-batch-target.mjs";
import { measuredFlightCacheWriter } from "./lib/writer.mjs";
import { runFlightCacheFixture } from "./lib/fixture-lifecycle.mjs";
import { getPrisma } from "../../src/lib/prisma";
import { Prisma } from "../../src/generated/prisma/client";
import { createCacheWriteGate } from "../../src/lib/search/cacheWriteGate";
import { withCacheDiagnosticStage, withSearchDiagnosticContext } from "../../src/lib/search/diagnosticContext";
import { createPrismaFlightCacheBackend, createFlightResultCache, type SharedFlightCacheRecord } from "../../src/lib/searchCache";

// Exact existing disposable-loopback guard. No connection is acquired before it.
process.env.DATABASE_URL=flightBatchTarget(process.env);
const source=readFileSync(new URL("../../src/lib/searchCache.ts",import.meta.url),"utf8");
const db=getPrisma(), prefix="lifecycle-fixture-"+randomUUID()+"-";
const now=Date.now(),expiry=now+1_800_000;
const search={tripType:"round-trip" as const,origin:"LAX",destination:"SFO",departureDate:"2035-12-25",returnDate:"2035-12-29",adults:1,children:0,infants:0,travelers:1,cabinClass:"economy" as const};
function fixture(scope:string,count:number):SharedFlightCacheRecord[]{
  return Array.from({length:count},(_,i)=>{
    const id=scope+i;
    return {publicResultId:id,normalizedResult:{id,provider:"Duffel",providerOfferId:"synthetic-"+id,providerExpiresAt:expiry,airlineName:"Synthetic Air",originAirport:"LAX",destinationAirport:"SFO",departureTime:"2035-12-25T10:00:00Z",arrivalTime:"2035-12-25T12:00:00Z",duration:"2h",durationMinutes:120,stops:0,layovers:[],legs:[],cabinClass:"economy",baggageInfo:"Synthetic terms ".repeat(180),refundInfo:"Synthetic refund",price:100+i%450,currency:"USD",bookingUrl:"",partnerRedirectUrl:"",valueScore:1,riskScore:1,comfortScore:1,travelConfidenceScore:1,travelEffortScore:1,recommendationReasons:[],badges:[]},searchContext:search,searchKey:"synthetic-search",itineraryKey:"synthetic-itinerary-"+i,expiresAt:expiry};
  });
}
type Metrics={buildMs:number;buildCalls:number;statements:number;sqlRequestMs:number;transactionEntryMs:number;callbackMs:number;finalizationMs:number;poolAcquireMs:number;poolAcquisitions:number;poolTimingInvalid:boolean;poolFailures:number};
const fresh=():Metrics=>({buildMs:0,buildCalls:0,statements:0,sqlRequestMs:0,transactionEntryMs:0,callbackMs:0,finalizationMs:0,poolAcquireMs:0,poolAcquisitions:0,poolTimingInvalid:false,poolFailures:0});
let metrics=fresh(),injectFailure=false,scenario:Record<string,string|number>={stage:"startup"};
const measured=measuredFlightCacheWriter(source,{Prisma,runCacheWrite:createCacheWriteGate(),clock:()=>performance.now(),onBuild:({rows,durationMs}:{rows:number;durationMs:number})=>{assert.ok(rows>0&&rows<=50);metrics.buildCalls++;metrics.buildMs+=durationMs;}});
const instrumented=new Proxy(db,{get(target,key){
  if(key==="$transaction")return async(work:(tx:Prisma.TransactionClient)=>Promise<unknown>,options:{maxWait:number;timeout:number})=>{
    const start=performance.now();let callbackEnd:number|undefined;
    try{return await target.$transaction(async tx=>{
      const entered=performance.now();metrics.transactionEntryMs=entered-start;
      try{return await work(new Proxy(tx,{get(transaction,property){
        if(property==="$queryRaw")return async(query:Prisma.Sql)=>{
          metrics.statements++;
          const at=performance.now();
          try{
            if(injectFailure&&metrics.statements===2)await transaction.$executeRawUnsafe("SELECT 1 / 0");
            return await transaction.$queryRaw(query);
          }finally{metrics.sqlRequestMs+=performance.now()-at;}
        };
        const value=Reflect.get(transaction,property);return typeof value==="function"?value.bind(transaction):value;
      }}));}finally{callbackEnd=performance.now();metrics.callbackMs=callbackEnd-entered;}
    },options);}finally{if(callbackEnd!==undefined)metrics.finalizationMs=performance.now()-callbackEnd;}
  };
  const value=Reflect.get(target,key);return typeof value==="function"?value.bind(target):value;
}});
async function write(records:SharedFlightCacheRecord[]){
  const requestId=randomUUID(),original=console.info;
  console.info=(...args:unknown[])=>{
    if(args[0]==="[search:lifecycle]"&&typeof args[1]==="string"){
      const event=JSON.parse(args[1]);
      if(event.requestId===requestId&&event.phase==="pool-acquire-complete"){
        if(event.category!=="success")metrics.poolFailures++;
        if(!Number.isFinite(event.durationMs)||event.durationMs<0)metrics.poolTimingInvalid=true;
        else metrics.poolAcquireMs+=event.durationMs;
        metrics.poolAcquisitions++;
      }
      return;
    }
    original(...args);
  };
  try{return await withSearchDiagnosticContext("flight",requestId,()=>withCacheDiagnosticStage("individual-rows",true,()=>measured.create(instrumented).write(records)));}
  finally{console.info=original;}
}
async function verify(scope:string,expected:SharedFlightCacheRecord[]){
  const actual=await db.flightResultCache.findMany({where:{publicResultId:{startsWith:scope}}});
  assert.equal(actual.length,expected.length);const byId=new Map(expected.map(row=>[row.publicResultId,row]));
  for(const row of actual){const original=byId.get(row.publicResultId);assert.ok(original);assert.deepEqual(row.normalizedResult,original.normalizedResult);assert.deepEqual(row.searchContext,original.searchContext);assert.equal(row.searchKey,original.searchKey);assert.equal(row.itineraryKey,original.itineraryKey);assert.equal(row.expiresAt.getTime(),original.expiresAt);}
  const backend=createPrismaFlightCacheBackend(),reader=createFlightResultCache({...backend,cleanupExpired:async()=>0});
  for(const row of [expected[0],expected.at(-1)!]){assert.deepEqual(await reader.get(row.publicResultId,now+1),row.normalizedResult);assert.deepEqual(await reader.getSearch(row.publicResultId,now+1),row.searchContext);}
}
async function main(){
  const output=[];
  for(const count of [2758,5000])for(let repeat=0;repeat<4;repeat++){
    const scope=prefix+`${count}-${repeat}-`,records=fixture(scope,count);
    assert.ok(Buffer.byteLength(JSON.stringify(records))<40*1024*1024);
    try{for(const workload of ["insert","conflict-update"]){
      scenario={stage:"profile",count,repeat,workload};
      const input=workload==="insert"?records:records.map(row=>({...row,normalizedResult:{...row.normalizedResult,price:row.normalizedResult.price+10}}));
      metrics=fresh();const start=performance.now(),ids=await write(input),callerMs=performance.now()-start;
      assert.ok(Array.isArray(ids));assert.deepEqual(Array.from(ids),input.map(row=>row.publicResultId));
      assert.equal(metrics.statements,Math.ceil(count/50));assert.equal(metrics.buildCalls,metrics.statements);assert.ok(metrics.poolAcquisitions>=1,"Actual diagnostic pool acquisition must be observed");
      assert.equal(metrics.poolTimingInvalid,false);assert.equal(metrics.poolFailures,0);
      await verify(scope,input);
      output.push({count,repeat,warmup:repeat===0,workload,callerMs,...metrics});
    }}finally{await db.flightResultCache.deleteMany({where:{publicResultId:{startsWith:scope}}});}
  }
  const rollback=[];
  for(const workload of ["insert","conflict-update"]){
    scenario={stage:"rollback",workload};const scope=prefix+"rollback-"+workload+"-",records=fixture(scope,101);
    injectFailure=false;
    if(workload==="conflict-update"){
      // Preserve the real gate's failure cooldown; excluded from profiles.
      await new Promise(resolve=>setTimeout(resolve,5100));await write(records);
    }
    metrics=fresh();injectFailure=true;
    const input=records.map(row=>({...row,normalizedResult:{...row.normalizedResult,price:9999}}));
    await assert.rejects(write(input));assert.equal(metrics.statements,2);
    if(workload==="insert")assert.equal(await db.flightResultCache.count({where:{publicResultId:{startsWith:scope}}}),0);else await verify(scope,records);
    rollback.push({workload,earlierStatementCompleted:true,atomicityVerified:true});
  }
  console.info("[flight-lifecycle:profile]",JSON.stringify({synthetic:true,sourceSha256:measured.sourceSha256,output,rollback,scope:"Loopback disposable PostgreSQL18. Entry includes pool/BEGIN/runtime overhead; finalization includes commit/rollback and runtime completion. Neither is pure SQL command timing. Pool metrics are nested in transaction entry; build/query are nested in callback; never add nested durations. Instrumentation/CI timings do not establish Render/mobile latency or total response budget."}));
}
void runFlightCacheFixture({profile:main,cleanup:()=>db.flightResultCache.deleteMany({where:{publicResultId:{startsWith:prefix}}}),disconnect:()=>db.$disconnect(),onFailure:({phase,code}:{phase:string;code:string})=>console.error("[flight-lifecycle:failed]",JSON.stringify({scenario,phase,code}))}).then(passed=>{if(!passed)process.exitCode=1;});
