import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createJiti} from 'jiti';
import {measuredFlightCacheWriter} from './lib/writer.mjs';
const source=readFileSync(new URL('../../src/lib/searchCache.ts',import.meta.url),'utf8');
const jiti=createJiti(import.meta.url,{tsconfigPaths:fileURLToPath(new URL('../../tsconfig.json',import.meta.url))});
const {Prisma}=await jiti.import('../../src/generated/prisma/client.ts');
const {buildFlightCacheUpsertQuery}=await jiti.import('../../src/lib/searchCache.ts');
const records=()=>Array.from({length:101},(_,i)=>({publicResultId:`synthetic-${i}`,normalizedResult:{id:`synthetic-${i}`,price:100+i},searchContext:{adults:1},searchKey:'synthetic-search',itineraryKey:`itinerary-${i}`,expiresAt:1900000000000}));
function harness(){
  let active=false,clock=0;const events=[],queries=[];
  const measured=measuredFlightCacheWriter(source,{Prisma,runCacheWrite:task=>task(),clock:()=>clock++,onBuild:event=>events.push({...event,active})});
  const db={async $transaction(task,options){assert.deepEqual(JSON.parse(JSON.stringify(options)),{maxWait:1000,timeout:10000});active=true;try{return await task(db);}finally{active=false;}},async $executeRaw(){},async $queryRaw(query){queries.push(query);return query.values.filter((_,i)=>i%6===0).map(publicResultId=>({publicResultId}));}};
  return {writer:measured.create(db),events,queries,measured,db};
}
test('instrumentation executes all 50-row statements and measures preparation inside the current callback',async()=>{
  const h=harness(),input=records();assert.deepEqual(Array.from(await h.writer.write(input)),input.map(row=>row.publicResultId));
  assert.deepEqual(h.events.map(({rows,active,durationMs})=>({rows,active,durationMs})),[50,50,1].map(rows=>({rows,active:true,durationMs:1})));
  assert.equal(h.queries.length,3);assert.match(h.measured.sourceSha256,/^[0-9a-f]{64}$/);
  for(let index=0;index<h.queries.length;index++){
    const direct=buildFlightCacheUpsertQuery(input.slice(index*50,(index+1)*50));
    assert.equal(h.queries[index].sql,direct.sql);assert.deepEqual(h.queries[index].values,direct.values);
  }
  const values=h.queries.flatMap(query=>query.values);
  for(let i=0;i<input.length;i++){assert.equal(values[i*6],input[i].publicResultId);assert.equal(values[i*6+1],JSON.stringify(input[i].normalizedResult));assert.equal(values[i*6+2],JSON.stringify(input[i].searchContext));}
});
test('empty input does not acquire a transaction or emit a builder measurement',async()=>{const h=harness();h.db.$transaction=()=>assert.fail('No acquisition');assert.deepEqual(Array.from(await h.writer.write([])),[]);assert.deepEqual(h.events,[]);});
test('late statement failure is propagated without inventing successful identity',async()=>{const h=harness();let calls=0;h.db.$queryRaw=async()=>{if(++calls===2)throw new Error('synthetic failure');return [];};await assert.rejects(h.writer.write(records()),/synthetic failure/);assert.equal(calls,2);assert.equal(h.events.length,2);});
test('changed source shape fails before database access',()=>{
  assert.throws(()=>measuredFlightCacheWriter(source.replace('export function buildFlightCacheUpsertQuery','export function renamedUpsert'),{Prisma}),/Expected exactly/);
  assert.throws(()=>measuredFlightCacheWriter(source.replace('buildFlightCacheUpsertQuery(records.slice','anotherBuilder(records.slice'),{Prisma}),/preparation shape changes/);
});
