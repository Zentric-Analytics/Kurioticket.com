import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { recoveryTargets } from './full-schema-recovery.mjs';
import { catalogExtractorDigest } from './lib/catalog-query.mjs';
import { parseBoundedCatalog } from './lib/catalog-query-bounds.mjs';
import { catalogClientConfig } from './staging-catalog-readonly.mjs';
import { parseCatalogCaptureSummary } from './lib/catalog-capture-summary.mjs';

export async function verifyPackagedCatalogCli(env=process.env,execute=execFileSync) {
  const target=recoveryTargets(env); // No process can run before fixed disposable guards.
  assert.match(env.GITHUB_SHA??'',/^[a-f0-9]{40}$/);
  assert.notEqual(env.RENDER,'true');
  const args=['scripts/staging-catalog-readonly.mjs','--isolated','--expected-source',env.GITHUB_SHA,'--expected-query',catalogExtractorDigest];
  const command=extra=>execute(process.execPath,[...args,...extra],{env,encoding:'utf8',timeout:25000,maxBuffer:3*1024*1024});
  const checked=JSON.parse(command(['--check']));
  assert.equal(checked.status,'READY');assert.equal(checked.mode,'isolated');assert.equal(checked.sourceSha,env.GITHUB_SHA);
  const capturedText=command([]);
  const result=JSON.parse(capturedText);
  assert.equal(result.mode,'isolated');assert.equal(result.sourceSha,env.GITHUB_SHA);assert.equal(result.sourceTree,checked.sourceTree);
  assert.equal(result.databaseResource,'isolated-restored-postgres18');assert.equal(result.extractorDigest,catalogExtractorDigest);
  assert.equal(result.unfinishedMigrationObserved,false);
  assert.equal(result.transactionTimeoutMs,10000);assert.equal(result.idleTransactionTimeoutMs,5000);
  parseBoundedCatalog(JSON.stringify({execution:result.execution,manifest:result.manifest}));
  // Same packaged summary entrypoint and actual POSIX ownership/descriptor path.
  // Only reached after recoveryTargets fixed disposable guards above.
  const captureDirectory=mkdtempSync('/tmp/kt-catalog.');
  try {
    writeFileSync(join(captureDirectory,'catalog.json'),capturedText,{mode:0o600,flag:'wx'});
    writeFileSync(join(captureDirectory,'catalog.stderr'),'',{mode:0o600,flag:'wx'});
    const summaryText=execute(process.execPath,['scripts/summarize-staging-catalog.mjs',...args.slice(1),
      '--capture-directory',captureDirectory,'--exit-code','0'],{env,encoding:'utf8',timeout:25000,maxBuffer:16384});
    const summary=parseCatalogCaptureSummary(Buffer.from(summaryText));
    assert.equal(summary.sourceSha,result.sourceSha);assert.equal(summary.sourceTree,result.sourceTree);
    for(const kind of Object.keys(result.manifest.classes)) {
      assert.equal(summary.classes[kind].count,result.manifest.classes[kind].count);
      assert.equal(summary.classes[kind].digest,result.manifest.classes[kind].digest);
    }
  } finally {
    // Exact freshly owned synthetic files only; no recursive removal or live path.
    for(const name of ['catalog.json','catalog.stderr'])try{unlinkSync(join(captureDirectory,name));}catch(error){if(error.code!=='ENOENT')throw error;}
    rmdirSync(captureDirectory);
  }
  const {default:pg}=await import('pg');
  const previousPort=process.env.PGPORT;
  try{
    process.env.PGPORT='6432';
    // Constructor-only control: no socket is opened and no TLS/target is changed.
    const pinned=new pg.Client(catalogClientConfig({connectionString:'postgresql://synthetic:fixture@fixture.invalid/fixture'}));
    assert.equal(pinned.connectionParameters.port,5432);
  }finally{if(previousPort===undefined)delete process.env.PGPORT;else process.env.PGPORT=previousPort;}
  // Lifetime cancellation is exercised only against the same fixed CI target.
  for(const kind of ['transaction','idle']){
    const client=new pg.Client({connectionString:target.restoreUrl,connectionTimeoutMillis:3000,query_timeout:3000});
    let timer;
    try{
      const errorEvent=new Promise(resolve=>client.on('error',resolve));
      await client.connect();await client.query('BEGIN READ ONLY');
      if(kind==='transaction'){
        await client.query("SET LOCAL statement_timeout='1000ms'; SET LOCAL transaction_timeout='50ms';");
        const queryError=await client.query('SELECT pg_catalog.pg_sleep(0.2);').then(()=>null,error=>error);
        // The server may expire before the next command is dispatched if the
        // CI process is descheduled. Require the exact server code through
        // either the query rejection or the already registered idle event.
        if(queryError?.code!=='25P04'){
          const event=await Promise.race([errorEvent,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Transaction budget not enforced')),1500);})]);
          assert.equal(event.code,'25P04');
        }
      }else{
        await client.query("SET LOCAL idle_in_transaction_session_timeout='50ms';");
        const error=await Promise.race([errorEvent,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Idle budget not enforced')),1500);})]);
        assert.equal(error.code,'25P03');
      }
    }finally{
      clearTimeout(timer);
      try{await Promise.race([client.end(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Cleanup deadline')),2500);})]);}
      finally{clearTimeout(timer);}
    }
  }
  console.info(JSON.stringify({event:'isolated-packaged-catalog-cli',mode:'isolated',sourceSha:result.sourceSha,
    sourceTree:result.sourceTree,extractorDigest:catalogExtractorDigest,packagingVerified:true,readonlyProtocolVerified:true,
    transactionLifetimeCancelled:true,idleTransactionCancelled:true,effectivePortPinned:true,completePrivateSummaryVerified:true,
    scope:'Packaged CLI on fixed disposable PostgreSQL only; not live collection, deployment or staging database identity acceptance.'}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{await verifyPackagedCatalogCli();}
  catch{console.error('Isolated packaged catalog CLI failed; live execution remains unavailable.');process.exit(1);}
}
