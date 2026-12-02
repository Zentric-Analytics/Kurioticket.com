import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { createPolicy, baselineSource, candidateSource } from './load-policy.mjs';

const file = fileURLToPath(import.meta.url);
const sizes = [500, 3779, 10205];
const summary = values => { const v = [...values].sort((a,b)=>a-b); return { minimum:v[0],median:v[Math.floor(v.length/2)],maximum:v.at(-1) }; };
function fixture(count) {
  return { status:'available', resultCount:count, results:Array.from({length:count},(_,i)=>({
    id:`${i%3?'live-fixture':'kayak-sandbox'}:${i}`, provider:i%3?'Independent fixture':'KAYAK sandbox',
    sandboxDisplayOnly:i%3?undefined:true, sandboxRevision:i%3?undefined:'synthetic-revision',
    propertyGroupId:`property-${Math.floor(i/3)}`, price:80+i/100, currency:'USD',
    description:`Synthetic ${i} ${'fixture '.repeat(10+i%50)}`,
    images:Array.from({length:2+i%3},(_,j)=>`https://example.invalid/${i}/${j}`),
    variants:Array.from({length:2+i%4},(_,j)=>({id:`rate-${i}-${j}`,price:90+i/100+j*3.25,
      room:{name:`Synthetic room ${i}-${j}`,beds:1+j%3},policy:{refundable:(i+j)%2===0,conditions:[`fixture-${i}-${j}`]}})),
  })) };
}
async function publish(policy, payload, revoked) {
  let history, reads=0;
  const response = await policy.withProductionSandboxRequest(new Request('https://kurioticket.com/api/hotels/search',
    {headers:{'x-sandbox-results-policy':'1'}}),async()=>{
    history=policy.captureFinalSearchHistory('hotel');
    return Response.json(payload);
  },async()=>{ reads++; await Promise.resolve(); return {available:true,enabled:!revoked||reads===1,revision:'synthetic-revision'}; });
  return {text:await response.text(),headers:[...response.headers],status:response.status,reads,
    history:JSON.parse(JSON.stringify(history({resultCount:payload.results.length,status:'SUCCESS',query:{city:'synthetic'}})))};
}
if(process.argv[2]==='--worker') {
  const timer=setTimeout(()=>{process.stderr.write('Benchmark deadline exceeded\n');process.exit(1);},25000);
  try {
    const strategy=process.argv[3],count=Number(process.argv[4]),mode=process.argv[5],revoked=mode==='revoked';
    assert.ok(['legacy','copy-on-write'].includes(strategy));
    assert.ok(sizes.includes(count)); assert.equal(typeof global.gc,'function');
    const payload=fixture(count),policy=createPolicy({baseline:strategy==='legacy'});
    if(mode==='live-only') for(const row of payload.results) {row.id=`live-fixture:${row.id}`;row.provider='Independent fixture';delete row.sandboxDisplayOnly;delete row.sandboxRevision;}
    const expected=await publish(createPolicy({baseline:true}),payload,revoked);
    const timings=[],heap=[],external=[];
    for(let sample=0;sample<7;sample++) {
      global.gc(); const before=process.memoryUsage(),start=performance.now();
      const actual=await publish(policy,payload,revoked);
      const elapsed=performance.now()-start,after=process.memoryUsage();
      assert.deepEqual(actual,expected);
      if(sample>1){timings.push(elapsed);heap.push(after.heapUsed-before.heapUsed);external.push(after.external-before.external);}
    }
    const result={strategy,count,policy:mode,
      inputBytes:Buffer.byteLength(JSON.stringify(payload)),outputBytes:Buffer.byteLength(expected.text),
      fullPublicationMs:summary(timings),heapDeltaBytes:summary(heap),externalDeltaBytes:summary(external),
      wholeChildMaxRssKiB:process.resourceUsage().maxRSS,exactBodyMetadataHistoryParity:true,samples:5,warmups:2};
    await new Promise((resolve,reject)=>process.stdout.write(JSON.stringify(result)+'\n',e=>e?reject(e):resolve()));
    clearTimeout(timer);process.exit(0);
  } catch(error) {process.stderr.write(String(error.stack)+'\n');process.exit(1);}
} else {
  assert.ok(process.argv.length===3||process.argv.length===4,'Supply an absolute output path and optional round number');
  const round=Number(process.argv[3]||1);assert.ok(Number.isInteger(round)&&round>0);
  const results=[];
  for(const [index,count] of sizes.entries()) for(const policy of ['live-only','allowed','revoked']) {
    const order=['legacy','copy-on-write'];
    const rotate=(index+round)%order.length;
    for(const strategy of [...order.slice(rotate),...order.slice(0,rotate)]) {
      const child=spawnSync(process.execPath,['--expose-gc',file,'--worker',strategy,String(count),policy],{encoding:'utf8',timeout:30000,maxBuffer:65536});
      assert.equal(child.status,0,child.stderr||String(child.error));results.push(JSON.parse(child.stdout));
    }
  }
  writeFileSync(process.argv[2],JSON.stringify({round,scope:'Local synthetic Node full publication, not device/provider/network or capacity evidence',
    includes:'Request construction, initial/final synthetic asynchronous policy reads, factory, snapshot, policy projection, hotel accounting, final Response encoding and text consumption',
    excludes:'Provider I/O, database latency, real route preparation, mobile processing; VM compile and parity assertions outside timing',
    memoryQualification:'Deltas include retained/uncollected memory, not total allocations; maxRSS is whole child including fixture and parity controls',
    sources:{baseline:baselineSource.toString(),candidate:candidateSource.toString(),benchmark:readFileSync(file,'utf8')},
    sourceSha256:{baseline:createHash('sha256').update(baselineSource).digest('hex'),candidate:createHash('sha256').update(candidateSource).digest('hex')},
    results},null,2)+'\n');
  process.stdout.write(`Completed ${results.length} full-publication cases with exact parity\n`);
}
