import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Writable } from 'node:stream';
import { createHash } from 'node:crypto';
import { catalogClasses, unsupportedClasses, classDigest } from './lib/catalog-manifest.mjs';
import { catalogExtractorDigest } from './lib/catalog-query.mjs';
import { artifactDigest, canonicalJson, parseCatalogArtifact } from './lib/catalog-artifact.mjs';
import { summarizeCatalogCapture, parseCatalogCaptureSummary, compareCatalogCaptureSummary, captureMaximumBytes } from './lib/catalog-capture-summary.mjs';
import { readPrivateCatalogCapture } from './lib/private-catalog-capture.mjs';
import { parseCaptureSummaryArguments, runCaptureSummaryCli } from './summarize-staging-catalog.mjs';
import {resolveCatalogContext,approvedCatalogDatabase,databaseNameDigest} from './lib/staging-catalog-context.mjs';

const source = 'a'.repeat(40), tree = 'b'.repeat(40);
const identity = { mode: 'isolated', sourceSha: source, sourceTree: tree, databaseResource: 'isolated-restored-postgres18' };
const privateEvidence = { processExitStatus: 0, stderrEmpty: true, privateCaptureValidated: true };
const summaryOf = (input, expected = identity) => summarizeCatalogCapture(input, expected, privateEvidence);
const provenance = { expectedSource: source, verifiedSource: source, verifiedTree: tree,
  verifiedExtractorDigest: catalogExtractorDigest, deploymentStable: true, expectedArtifactVerified: true, mode: 'isolated' };
function captured() {
  return { version: 1, ...identity, extractorDigest: catalogExtractorDigest, unfinishedMigrationObserved: false,
    transactionTimeoutMs: 10000, idleTransactionTimeoutMs: 5000,
    execution: { readOnly: 'on', statementTimeout: '2s', lockTimeout: '500ms' },
    manifest: { version: 1, postgresMajor: 18, capturedAt: '2026-12-02T01:00:00.123456Z', extractorDigest: catalogExtractorDigest,
      classes: Object.fromEntries(catalogClasses.map(kind => {
        const records = [{ identity: '1'.repeat(64), definition: '2'.repeat(64) }];
        return [kind, { count: 1, digest: classDigest(records), records }];
      })), unsupported: Object.fromEntries(unsupportedClasses.map(kind => [kind, 0])) } };
}
const bytes = value => Buffer.from(`${JSON.stringify(value)}\n`);
function artifact(manifest = captured().manifest) {
  return { version: 1, repository: 'Zentric-Analytics/Kurioticket.com',
    workflowRef: 'Zentric-Analytics/Kurioticket.com/.github/workflows/hotel-search-resilience.yml@refs/pull/1/merge',
    workflowSha: 'c'.repeat(40), runId: '123', runAttempt: '1', sourceSha: 'd'.repeat(40), sourceTree: tree,
    migrationCount: 1, migrationInventoryDigest: '3'.repeat(64), manifestDigest: artifactDigest(manifest), manifest };
}

test('full validated capture yields complete small canonical summary without records', () => {
  const input = bytes(captured()), summary = summaryOf(input);
  assert.equal(summary.captureBytes, input.length); assert.equal(Object.keys(summary.classes).length, 7);
  assert.equal(summary.captureSha256, createHash('sha256').update(input).digest('hex'));
  assert.notEqual(summary.captureSha256, artifactDigest(captured().manifest));
  assert.deepEqual(parseCatalogCaptureSummary(Buffer.from(`${canonicalJson(summary)}\n`)), summary);
  assert.equal(compareCatalogCaptureSummary(artifact(), summary, provenance).status, 'COVERED_METADATA_DIGEST_MATCHES');
  assert.ok(!JSON.stringify(summary).includes('records'));
  assert.ok(compareCatalogCaptureSummary(artifact(), summary, provenance).limitations.some(s => s.includes('not independently retrieved')));
});

test('same-count definition changes are DIFFERENT by class without inventing row details', () => {
  const input = captured(); input.manifest.classes.columns.records[0].definition = '4'.repeat(64);
  input.manifest.classes.columns.digest = classDigest(input.manifest.classes.columns.records);
  const result = compareCatalogCaptureSummary(artifact(), summaryOf(bytes(input)), provenance);
  assert.equal(result.status, 'DIFFERENT'); assert.deepEqual(result.classDifferences, ['columns']);
  assert.equal(result.detailedRecordDifferencesAvailable, false);
  assert.ok(!JSON.stringify(result).includes('4'.repeat(64)));
});

for(const kind of ['capture','summary','artifact'])test(`strict ${kind} transport rejects a leading UTF8 BOM`,()=>{
  const bom=Buffer.from([0xef,0xbb,0xbf]);
  if(kind==='capture')assert.throws(()=>summaryOf(Buffer.concat([bom,bytes(captured())])));
  else if(kind==='summary')assert.throws(()=>parseCatalogCaptureSummary(Buffer.concat([bom,Buffer.from(`${canonicalJson(summaryOf(bytes(captured())))}\n`)])));
  else assert.throws(()=>parseCatalogArtifact(Buffer.concat([bom,Buffer.from(`${canonicalJson(artifact())}\n`)])));
});

test('different synthetic artifact SHA requires the identical verified tree and external provenance',()=>{
  const expected=artifact(),summary=summaryOf(bytes(captured()));
  assert.notEqual(expected.sourceSha,summary.sourceSha);assert.equal(expected.sourceTree,summary.sourceTree);
  assert.equal(compareCatalogCaptureSummary(expected,summary,provenance).status,'COVERED_METADATA_DIGEST_MATCHES');
  assert.equal(compareCatalogCaptureSummary(expected,summary,{...provenance,expectedArtifactVerified:false}).status,'INDETERMINATE');
});

test('unsupported coverage differences remain separate and explicit', () => {
  const input = captured(); input.manifest.unsupported.collations = 390; input.manifest.unsupported.extensions = 1;
  const result = compareCatalogCaptureSummary(artifact(), summaryOf(bytes(input)), provenance);
  assert.equal(result.status, 'COVERED_METADATA_DIGEST_MATCHES');
  assert.deepEqual(result.unsupportedCountDifferences, [{kind:'collations',expected:0,actual:390},{kind:'extensions',expected:0,actual:1}]);
  assert.deepEqual(result.unsupportedPresent, ['collations','extensions']);
});

test('full envelope rejects forged digests, incomplete records, duplicate identities and wrong provenance/budgets', () => {
  const changes = [v => v.manifest.classes.columns.digest = '0'.repeat(64), v => v.manifest.classes.columns.records.pop(),
    v => { const g=v.manifest.classes.columns;g.records.push(g.records[0]);g.count=2;g.digest=classDigest(g.records); },
    v => delete v.manifest.classes.triggers, v => v.extra = 'private', v => v.sourceSha = 'c'.repeat(40),
    v => v.sourceTree = 'c'.repeat(40), v => v.databaseResource = 'production', v => v.mode = 'staging',
    v => v.extractorDigest = '0'.repeat(64), v => v.manifest.postgresMajor = 19,
    v => v.execution.readOnly = 'off', v => v.execution.statementTimeout = '0', v => v.execution.lockTimeout = '0',
    v => v.transactionTimeoutMs = 0, v => v.idleTransactionTimeoutMs = 0, v => v.unfinishedMigrationObserved = true];
  for (const change of changes) { const input=captured();change(input);assert.throws(()=>summaryOf(bytes(input))); }
  const raw=bytes(captured()).toString();
  for (const value of [raw.slice(0,-4), raw.replace('"version":1','"version":1,"version":1'), raw+' ', '{}\n'])
    assert.throws(()=>summaryOf(Buffer.from(value)));
  assert.throws(()=>summaryOf(Buffer.alloc(captureMaximumBytes+1)));
  assert.throws(()=>summaryOf(Buffer.from([255])));
  for(const evidence of [null,{}, {...privateEvidence,processExitStatus:1},{...privateEvidence,stderrEmpty:false},
    {...privateEvidence,privateCaptureValidated:false}])
    assert.throws(()=>summarizeCatalogCapture(bytes(captured()),identity,evidence));
});

test('strict summary transport and source/artifact stability reject missing, duplicate, extra or stale evidence', () => {
  const summary=summaryOf(bytes(captured()));
  const changes=[v=>delete v.classes.triggers,v=>v.classes.columns.count=20001,v=>v.classes.columns.extra=true,
    v=>v.mode=['isolated'],v=>v.extra=true,v=>v.unsupported.routines=-1,v=>v.captureBytes=0,v=>v.capturedAt='bad',
    v=>v.processExitStatus=1,v=>v.stderrEmpty=false,v=>v.privateCaptureValidated=false];
  for(const change of changes){const value=structuredClone(summary);change(value);
    assert.throws(()=>parseCatalogCaptureSummary(Buffer.from(`${canonicalJson(value)}\n`)));
    assert.equal(compareCatalogCaptureSummary(artifact(),value,provenance).status,'INDETERMINATE');}
  const raw=`${canonicalJson(summary)}\n`;
  for(const text of [raw.slice(0,-3),raw.replace('"version":1','"version":1,"version":1'),raw+'x'])
    assert.throws(()=>parseCatalogCaptureSummary(Buffer.from(text)));
  for(const p of [null,{}, {...provenance,expectedArtifactVerified:false},{...provenance,deploymentStable:false},
    {...provenance,verifiedSource:'e'.repeat(40)},{...provenance,verifiedTree:'e'.repeat(40)},
    {...provenance,verifiedExtractorDigest:'0'.repeat(64)}, {...provenance,mode:'staging'},{...provenance,extra:true}])
    assert.equal(compareCatalogCaptureSummary(artifact(),summary,p).status,'INDETERMINATE');
  const old=artifact();old.sourceTree='e'.repeat(40);
  assert.equal(compareCatalogCaptureSummary(old,summary,provenance).status,'INDETERMINATE');
});

const linux = { skip: process.platform !== 'linux' ? 'POSIX ownership/NOFOLLOW controls run on Linux CI' : false };
function privateFixture(run) {
  const directory=fs.mkdtempSync('/tmp/kt-catalog.');
  fs.writeFileSync(join(directory,'catalog.json'),bytes(captured()),{mode:0o600,flag:'wx'});
  fs.writeFileSync(join(directory,'catalog.stderr'),'',{mode:0o600,flag:'wx'});
  const options={ownerUid:process.getuid(),exitStatus:0};
  try{return run({directory,options,path:join(directory,'catalog.json')});}
  finally{
    assert.match(directory,/^\/tmp\/kt-catalog\.[A-Za-z0-9]{6,32}$/);
    for(const name of ['catalog.json','catalog.stderr','backup','hardlink']){
      const path=join(directory,name);try{fs.unlinkSync(path);}catch(error){if(error.code!=='ENOENT')throw error;}
    }
    fs.rmdirSync(directory);
  }
}

test('owned complete private capture reads identical bytes and closes all descriptors',linux,()=>privateFixture(({directory,options})=>{
  const active=new Set(),io={...fs,openSync(...args){const fd=fs.openSync(...args);active.add(fd);return fd;},
    closeSync(fd){fs.closeSync(fd);active.delete(fd);}};
  assert.deepEqual(readPrivateCatalogCapture(directory,options,io),{bytes:bytes(captured()),evidence:privateEvidence}); assert.equal(active.size,0);
  for(const bad of [{...options,exitStatus:1},{...options,exitStatus:undefined},{...options,ownerUid:options.ownerUid+1}])
    assert.throws(()=>readPrivateCatalogCapture(directory,bad,io));
  assert.equal(active.size,0);
}));

test('private reader rejects links, permissions, empty/oversized files and nonblank stderr',linux,()=>{
  for(const mutation of [f=>fs.chmodSync(f.directory,0o755),f=>fs.chmodSync(f.path,0o640),
    f=>fs.chmodSync(f.path,0o4600),f=>fs.truncateSync(f.path,0),f=>fs.truncateSync(f.path,captureMaximumBytes+1),
    f=>fs.writeFileSync(join(f.directory,'catalog.stderr'),'private error'),
    f=>fs.linkSync(f.path,join(f.directory,'hardlink')),
    f=>{fs.renameSync(f.path,join(f.directory,'backup'));fs.symlinkSync(join(f.directory,'backup'),f.path);}])
    privateFixture(f=>{mutation(f);assert.throws(()=>readPrivateCatalogCapture(f.directory,f.options));});
  privateFixture(f=>{
    const link=f.directory+'link';fs.symlinkSync(f.directory,link);
    try{assert.throws(()=>readPrivateCatalogCapture(link,f.options));}finally{fs.unlinkSync(link);}
  });
});

test('private reader rejects short/growing/failed reads and metadata races while closing descriptors',linux,()=>{
  for(const fault of ['short','growing','read-error','ino','uid','gid','mode','nlink','size','mtimeNs','ctimeNs','parent','close'])
    privateFixture(f=>{
      const active=new Map(),counts=new Map();
      const io={...fs,openSync(path,...args){const fd=fs.openSync(path,...args);active.set(fd,path);return fd;},
        fstatSync(fd,...args){const stat=fs.fstatSync(fd,...args),path=active.get(fd),n=(counts.get(fd)??0)+1;counts.set(fd,n);
          if((path===f.path&&n>=2&&['ino','uid','gid','mode','nlink','size','mtimeNs','ctimeNs'].includes(fault))
            ||(path===f.directory&&n>=2&&fault==='parent')){
            const key=fault==='parent'?'ino':fault;return Object.assign(Object.create(Object.getPrototypeOf(stat)),stat,{[key]:stat[key]+1n});}
          return stat;},
        readSync(fd,buffer,offset,length,position){
          if(active.get(fd)===f.path){if(fault==='short')return 0;if(fault==='read-error')throw Error('private read failure');
            if(fault==='growing'&&buffer.length===1)return 1;}
          return fs.readSync(fd,buffer,offset,length,position);},
        closeSync(fd){fs.closeSync(fd);active.delete(fd);if(fault==='close')throw Error('private close failure');}};
      assert.throws(()=>readPrivateCatalogCapture(f.directory,f.options,io));assert.equal(active.size,0);
    });
});

function cliFixture() {
  const output=[],errors=[];let reads=0;
  return {output,errors,get reads(){return reads;},options:{
    argv:['--isolated','--expected-source',source,'--expected-query',catalogExtractorDigest,'--capture-directory','/tmp/kt-catalog.fixture','--exit-code','0'],
    env:{CI:'true',GITHUB_ACTIONS:'true',GITHUB_SHA:source,POSTGRES_TEST_CONTAINER:'c'.repeat(64),RUNNER_TEMP:tmpdir()},
    execute(program,args){if(program==='docker')return 'postgres:18-alpine';if(args.includes('HEAD^{tree}'))return tree;
      if(args[0]==='rev-parse')return source;assert.deepEqual(args,['diff','--quiet','HEAD','--','.']);return '';},
    ownerUid:()=>1000,readCapture(_directory,options){reads++;assert.deepEqual(options,{ownerUid:1000,exitStatus:0});return {bytes:bytes(captured()),evidence:privateEvidence};},
    stdout:{write(text,callback){output.push(text);callback?.();}},stderr:{write(text){errors.push(text);}}}};
}

test('summary CLI preserves target guards and emits one complete validated summary without connecting',async()=>{
  const f=cliFixture();assert.equal(await runCaptureSummaryCli(f.options),0);assert.equal(f.reads,1);
  assert.equal(parseCatalogCaptureSummary(Buffer.from(f.output[0])).sourceSha,source);assert.deepEqual(f.errors,[]);
  for(const tail of [['--exit-code','1'],['--url','postgres://private'],['--check'],['--capture-directory','other']])
    assert.throws(()=>parseCaptureSummaryArguments([...f.options.argv,...tail]));
  const bad=cliFixture();assert.equal(await runCaptureSummaryCli({...bad.options,env:{...bad.options.env,RENDER:'true'}}),1);
  assert.equal(bad.reads,0);assert.deepEqual(bad.output,[]);assert.deepEqual(bad.errors,['CATALOG_SUMMARY_FAILED\n']);
});
test('live staging summary awaits the private guard and never invokes original Git',async()=>{
  const f=cliFixture(),databasePolicy={resource:approvedCatalogDatabase.resource,nameDigest:databaseNameDigest('synthetic_catalog')};
  const env={RENDER:'true',RENDER_SERVICE_ID:'srv-dabmo50jo6nc73881d60',TRAVEL_PROVIDER_MODE:'staging',
    NEXT_PUBLIC_APP_URL:'https://staging.kurioticket.com',NEXTAUTH_URL:'https://staging.kurioticket.com',RENDER_GIT_COMMIT:source,
    DATABASE_URL:`postgresql://fixture:synthetic@${databasePolicy.resource}/synthetic_catalog`};
  const argv=[...f.options.argv.map(value=>value==='--isolated'?'--staging':value),'--expected-tree',tree];
  let finish,reads=0;
  const pending=runCaptureSummaryCli({...f.options,argv,env,execute:()=>assert.fail('must not invoke original Git'),
    loadContext:(args,values,command)=>resolveCatalogContext(args,values,command,{databasePolicy,
      verifySource:()=>new Promise(resolve=>{finish=resolve;})}),
    readCapture:()=>{reads++;return {bytes:bytes({...captured(),mode:'staging',databaseResource:databasePolicy.resource}),evidence:privateEvidence};}});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(reads,0);
  finish({sourceSha:source,sourceTree:tree});assert.equal(await pending,0);assert.equal(reads,1);
  assert.equal(parseCatalogCaptureSummary(Buffer.from(f.output[0])).mode,'staging');
  const bad=cliFixture();assert.equal(await runCaptureSummaryCli({...bad.options,argv,env,
    loadContext:(args,values,command)=>resolveCatalogContext(args,values,command,{databasePolicy,
      verifySource:async()=>{throw Error('synthetic-private-marker');}}),
    readCapture:()=>assert.fail('must not read private capture before source acceptance')}),1);
  assert.deepEqual(bad.errors,['CATALOG_SUMMARY_FAILED\n']);assert.deepEqual(bad.output,[]);
});

test('summary output failures are bounded/redacted and imports are inert',async()=>{
  for(const kind of ['read','stream','hung']){
    const f=cliFixture(),extra=kind==='read'?{readCapture(){throw Error('private path');}}
      :kind==='stream'?{stdout:new Writable({write(_text,_encoding,callback){callback(Error('private stream'));}})}
      :{stdout:{write(){}},outputOptions:{schedule:callback=>{queueMicrotask(callback);return()=>{};}}};
    assert.equal(await runCaptureSummaryCli({...f.options,...extra}),1);assert.deepEqual(f.errors,['CATALOG_SUMMARY_FAILED\n']);
  }
  const result=spawnSync(process.execPath,['--input-type=module','-e',`await import(${JSON.stringify(new URL('./summarize-staging-catalog.mjs',import.meta.url).href)})`],
    {encoding:'utf8',env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}});
  assert.equal(result.status,0);assert.equal(result.stdout,'');assert.equal(result.stderr,'');
});
