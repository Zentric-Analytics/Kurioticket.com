import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { runCatalogCli, runCatalogProcess, catalogClientConfig } from './staging-catalog-readonly.mjs';
import { parseCatalogArguments, validateCatalogDatabaseUrl, databaseNameDigest,resolveCatalogContext,approvedCatalogDatabase } from './lib/staging-catalog-context.mjs';
import { catalogExtractorDigest } from './lib/catalog-query.mjs';
import { catalogClasses, unsupportedClasses, classDigest } from './lib/catalog-manifest.mjs';
import { verifyPackagedCatalogCli } from './staging-catalog-cli.integration.mjs';
const source='a'.repeat(40), tree='b'.repeat(40);
const argv=['--isolated','--expected-source',source,'--expected-query',catalogExtractorDigest];
const env={CI:'true',GITHUB_ACTIONS:'true',GITHUB_SHA:source,POSTGRES_TEST_CONTAINER:'c'.repeat(64),RUNNER_TEMP:tmpdir()};
function captured() {
  return {execution:{readOnly:'on',statementTimeout:'2s',lockTimeout:'500ms'},manifest:{version:1,postgresMajor:18,
    capturedAt:'2026-12-02T00:00:00Z',extractorDigest:catalogExtractorDigest,
    classes:Object.fromEntries(catalogClasses.map(kind=>{
      const records=['columns','relations'].includes(kind)?[{identity:'1'.repeat(64),definition:'2'.repeat(64)}]:[];
      return[kind,{count:records.length,digest:classDigest(records),records}];
    })),unsupported:Object.fromEntries(unsupportedClasses.map(kind=>[kind,0]))}};
}
function fixture(changes={}) {
  const calls=[],output=[],errors=[];let idle;
  const identity={database_digest:databaseNameDigest('kurioticket_schema_restore_test'),read_only:'on',server_version_num:'180006',
    transaction_timeout:'10s',idle_timeout:'5s',unfinished_migration:false};
  const client={on:(_,callback)=>{idle=callback;},connect:async()=>{calls.push('connect');if(changes.connect)throw Error('postgres://private:secret@host');},
    query:async text=>{
      const operation=text==='BEGIN READ ONLY'?'begin':text.startsWith('SET LOCAL statement_timeout')?'statement-budget':
        text.startsWith('SET LOCAL lock_timeout')?'lock-budget':text.startsWith('SET LOCAL transaction_timeout')?'transaction-budget':
        text.startsWith('SET LOCAL idle_in_transaction')?'idle-budget':text==='ROLLBACK'?'rollback':text.includes('AS database_digest')?'identity':'catalog';
      calls.push(operation);
      if(changes.fail===operation)throw Error('postgres://private:secret@host');
      if(changes.hang===operation)return new Promise(()=>{});
      if(changes.idle===operation)idle();
      if(operation==='identity')return{command:'SELECT',rows:[{...identity,...changes.identity}]};
      if(operation==='catalog')return changes.result??{command:'SELECT',rows:[{bounded_catalog:captured()}]};
      return {command:operation==='rollback'?'ROLLBACK':'SET',rows:[]};
    },end:async()=>{calls.push('end');if(changes.fail==='end')throw Error('private disconnection');if(changes.hang==='end')return new Promise(()=>{});}};
  const execute=(program,args)=>{
    if(program==='docker')return 'postgres:18-alpine';
    if(args.join(' ')==='rev-parse --verify HEAD')return source;
    if(args.join(' ')==='rev-parse --verify HEAD^{tree}')return tree;
    if(args.join(' ')==='diff --quiet HEAD -- .')return '';
    throw Error('Unexpected command');
  };
  let constructions=0;
  return {calls,output,errors,get constructions(){return constructions;},
    options:{argv,env,execute,createClient:config=>{constructions++;assert.equal(config.query_timeout,3000);assert.equal(config.port,5432);assert.equal(new URL(config.connectionString).port,'5432');return client;},
      stdout:{write:(text,callback)=>{output.push(text);callback?.();}},stderr:{write:text=>errors.push(text)}}};
}
test('owned connection uses separate commands and closes before emitting complete opaque response',async()=>{
  const f=fixture();const original=f.options.stdout.write;
  f.options.stdout.write=(text,callback)=>{assert.equal(f.calls.at(-1),'end');original(text,callback);};
  assert.equal(await runCatalogCli(f.options),0);
  assert.deepEqual(f.calls,['connect','begin','statement-budget','lock-budget','transaction-budget','idle-budget','identity','catalog','rollback','end']);
  assert.equal(f.output.length,1);assert.equal(f.errors.length,0);
  const value=JSON.parse(f.output[0]);assert.equal(value.sourceSha,source);assert.equal(value.sourceTree,tree);
  assert.equal(value.mode,'isolated');assert.equal(value.unfinishedMigrationObserved,false);
  assert.ok(!f.output[0].includes('postgresql://')&&!f.output[0].includes('connectionString'));
});
test('strict arguments reject missing, duplicate and arbitrary target/SQL options',()=>{
  for(const args of [[],[...argv,'--staging'],[...argv,'--check','--check'],[...argv,'--url','postgresql://live'],
    [...argv,'--sql','SELECT 1'],argv.slice(0,-1),argv.map(v=>v===source?'bad':v),argv.map(v=>v===catalogExtractorDigest?'0'.repeat(64):v)])
    assert.throws(()=>parseCatalogArguments(args));
});
test('URL binding rejects query overrides, wrong database/resource and malformed credentials',()=>{
  const policy={resource:'dpg-fixture-a',nameDigest:databaseNameDigest('fixture')};
  const good='postgresql://fixture:synthetic@dpg-fixture-a:5432/fixture?sslmode=require';
  assert.equal(validateCatalogDatabaseUrl(good,policy),good);
  assert.equal(validateCatalogDatabaseUrl(good.replace('dpg-fixture-a:5432','dpg-fixture-a.oregon-postgres.render.com:5432'),policy).includes('sslmode=require'),true);
  for(const value of [good.replace('/fixture?','/production?'),good.replace('@dpg-fixture-a','@other'),good+'&host=production',
    good+'&sslmode=disable',good+'#fragment',good.replace(':5432',':6432'),good.replace('fixture:synthetic@','fixture@'),
    good+'&options=-c+role=other',good.replace('postgresql:','file:')])assert.throws(()=>validateCatalogDatabaseUrl(value,policy));
});
test('explicit URI port preserves encoded credentials and TLS parameters',()=>{
  const original=new URL('postgresql://fixture%40name:synthetic%3Avalue@fixture.invalid/fixture?sslmode=require&schema=public');
  const effective=new URL(catalogClientConfig({connectionString:original.href}).connectionString);
  assert.equal(effective.port,'5432');assert.equal(effective.username,original.username);assert.equal(effective.password,original.password);
  assert.equal(effective.search,original.search);assert.equal(effective.hostname,original.hostname);assert.equal(effective.pathname,original.pathname);
});
test('unsafe environment or source fails before a client is constructed',async()=>{
  for(const delta of [{CI:'false'},{GITHUB_ACTIONS:'false'},{GITHUB_SHA:'d'.repeat(40)},{RENDER:'true'},{PGPORT:'6432'},
    {DATABASE_URL:'postgresql://private:secret@production/db'},{POSTGRES_URL:'postgresql://live'},
    {POSTGRES_TEST_CONTAINER:'bad'},{RUNNER_TEMP:'relative'}]){
    const f=fixture();assert.equal(await runCatalogCli({...f.options,env:{...env,...delta}}),1);
    assert.equal(f.constructions,0);assert.equal(f.output.length,0);assert.deepEqual(f.errors,['CATALOG_GUARD_FAILED\n']);
  }
  const f=fixture();assert.equal(await runCatalogCli({...f.options,execute:()=> 'wrong'}),1);assert.equal(f.constructions,0);
});
test('staging service/source/origin/alias gates reject before connection',async()=>{
  const stage={RENDER:'true',RENDER_SERVICE_ID:'srv-dabmo50jo6nc73881d60',TRAVEL_PROVIDER_MODE:'staging',
    NEXT_PUBLIC_APP_URL:'https://staging.kurioticket.com',NEXTAUTH_URL:'https://staging.kurioticket.com',RENDER_GIT_COMMIT:source};
  for(const delta of [{},{RENDER:'false'},{RENDER_SERVICE_ID:'production'},{TRAVEL_PROVIDER_MODE:'live'},
    {NEXTAUTH_URL:'https://kurioticket.com'},{RENDER_GIT_COMMIT:'d'.repeat(40)},
    {DATABASE_URL:'postgresql://private:secret@production/db'},
    {DATABASE_URL:'postgresql://a:b@one/db',POSTGRES_URL:'postgresql://a:b@two/db'},{GITHUB_ACTIONS:'true'}]){
    const f=fixture();assert.equal(await runCatalogCli({...f.options,argv:[...argv.map(v=>v==='--isolated'?'--staging':v),'--expected-tree',tree],env:{...stage,...delta}}),1);
    assert.equal(f.constructions,0);assert.equal(f.output.length,0);
  }
});
function stagingFixture(){
  const f=fixture(),databasePolicy={resource:approvedCatalogDatabase.resource,nameDigest:databaseNameDigest('kurioticket_schema_restore_test')};
  const stage={RENDER:'true',RENDER_SERVICE_ID:'srv-dabmo50jo6nc73881d60',TRAVEL_PROVIDER_MODE:'staging',
    NEXT_PUBLIC_APP_URL:'https://staging.kurioticket.com',NEXTAUTH_URL:'https://staging.kurioticket.com',RENDER_GIT_COMMIT:source,
    DATABASE_URL:`postgresql://fixture:synthetic@${databasePolicy.resource}/kurioticket_schema_restore_test`};
  return {f,databasePolicy,stage,args:[...argv.map(value=>value==='--isolated'?'--staging':value),'--expected-tree',tree]};
}
test('live staging uses the pinned private guard and never original-repository Git',async()=>{
  const {f,databasePolicy,stage,args}=stagingFixture();let accepted=false;
  const original=f.options.createClient;
  const code=await runCatalogCli({...f.options,argv:args,env:stage,execute:()=>assert.fail('live context must not invoke original Git'),
    loadContext:(values,environment,command)=>resolveCatalogContext(values,environment,command,{databasePolicy,verifySource:async(role,expected)=>{
      assert.equal(role,'catalog');assert.equal(expected.sourceSha,source);assert.equal(expected.sourceTree,tree);accepted=true;
      return {sourceSha:source,sourceTree:tree};
    }}),createClient:configuration=>{assert.equal(accepted,true);return original(configuration);}});
  assert.equal(code,0);assert.equal(JSON.parse(f.output[0]).mode,'staging');assert.equal(f.constructions,1);
  const missing=args.slice(0,-2);assert.throws(()=>parseCatalogArguments(missing));
});
test('staging guard must complete successfully before PostgreSQL dependency loading',async()=>{
  const {f,databasePolicy,stage,args}=stagingFixture();let finish,imports=0;
  const pending=runCatalogCli({...f.options,argv:[...args,'--check'],env:stage,createClient:undefined,
    execute:()=>assert.fail('must not invoke original Git'),
    loadContext:(values,environment,command)=>resolveCatalogContext(values,environment,command,{databasePolicy,
      verifySource:()=>new Promise(resolve=>{finish=resolve;})}),
    loadPg:async()=>{imports++;return {default:{Client:class{}}};}});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(imports,0);assert.equal(f.output.length,0);
  finish({sourceSha:source,sourceTree:tree});assert.equal(await pending,0);assert.equal(imports,1);
});
test('staging rejected or mismatched source suppresses database loading and output',async()=>{
  for(const verifySource of [async()=>{throw Error('synthetic-private-marker');},
    async()=>({sourceSha:'d'.repeat(40),sourceTree:tree}),async()=>({sourceSha:source,sourceTree:'d'.repeat(40)})]){
    const {f,databasePolicy,stage,args}=stagingFixture();let imports=0;
    const code=await runCatalogCli({...f.options,argv:args,env:stage,createClient:undefined,
      execute:()=>assert.fail('must not invoke original Git'),
      loadContext:(values,environment,command)=>resolveCatalogContext(values,environment,command,{databasePolicy,verifySource}),
      loadPg:async()=>{imports++;assert.fail('must not load database driver');}});
    assert.equal(code,1);assert.equal(imports,0);assert.deepEqual(f.output,[]);assert.deepEqual(f.errors,['CATALOG_GUARD_FAILED\n']);
  }
});
test('check mode verifies dependency packaging without constructing a connection',async()=>{
  const f=fixture();let constructed=0;
  assert.equal(await runCatalogCli({...f.options,argv:[...argv,'--check'],createClient:undefined,
    loadPg:async()=>({default:{Client:class{constructor(){constructed++;}}}})}),0);
  assert.equal(constructed,0);assert.deepEqual(f.calls,[]);assert.equal(JSON.parse(f.output[0]).status,'READY');
  const bad=fixture();assert.equal(await runCatalogCli({...bad.options,createClient:undefined,loadPg:async()=>{throw Error('private path');}}),1);
  assert.deepEqual(bad.errors,['CATALOG_DEPENDENCY_FAILED\n']);assert.equal(bad.output.length,0);
});
test('connect failure and dirty/mismatched checkout never emit successful output',async()=>{
  const disconnected=fixture({connect:true});assert.equal(await runCatalogCli(disconnected.options),1);
  assert.deepEqual(disconnected.calls,['connect','end']);assert.equal(disconnected.output.length,0);
  for(const command of ['rev-parse --verify HEAD','diff --quiet HEAD -- .']){
    const f=fixture(),original=f.options.execute;
    const execute=(program,args)=>{
      if(program==='git'&&args.join(' ')===command){if(command.startsWith('diff'))throw Error('private dirty path');return 'd'.repeat(40);}
      return original(program,args);
    };
    assert.equal(await runCatalogCli({...f.options,execute}),1);assert.equal(f.constructions,0);assert.equal(f.output.length,0);
  }
});
test('packaged PostgreSQL harness rejects inherited live targets before a process',async()=>{
  let calls=0;
  await assert.rejects(verifyPackagedCatalogCli({...env,DATABASE_URL:'postgresql://private:secret@production/db'},()=>{calls++;}));
  assert.equal(calls,0);
});
for(const operation of ['begin','statement-budget','lock-budget','transaction-budget','idle-budget','identity','catalog','rollback','end']){
  test(`failure at ${operation} never emits successful output`,async()=>{
    const f=fixture({fail:operation});assert.equal(await runCatalogCli(f.options),1);assert.equal(f.output.length,0);
    assert.ok(f.calls.includes('end'));assert.ok(!f.errors.join('').includes('secret'));
    if(!['begin'].includes(operation))assert.ok(f.calls.includes('rollback'));
  });
}
test('identity, migration activity, idle error and incomplete/overflow response fail closed',async()=>{
  const cases=[{identity:{database_digest:'0'.repeat(64)}},{identity:{read_only:'off'}},{identity:{server_version_num:'170000'}},
    {identity:{transaction_timeout:'0'}},{identity:{idle_timeout:'0'}},
    {identity:{unfinished_migration:true}},{idle:'catalog'}, {result:[{rows:[]}]}, {result:{command:'SELECT',rows:[]}},
    {result:{command:'SELECT',rows:[{bounded_catalog:{error:'record-limit'}}]}},
    {result:{command:'SELECT',rows:[{bounded_catalog:{error:'byte-limit'}}]}}];
  for(const changes of cases){const f=fixture(changes);assert.equal(await runCatalogCli(f.options),1);assert.equal(f.output.length,0);assert.equal(f.calls.at(-1),'end');}
});
test('unresponsive catalog and disconnect are bounded and suppress success',async()=>{
  for(const [hang,expiredTimer] of [['catalog',8],['end',10]]){
    const f=fixture({hang});let timer=0,cancelled=0;
    const schedule=callback=>{if(++timer===expiredTimer)queueMicrotask(callback);return()=>cancelled++;};
    assert.equal(await runCatalogCli({...f.options,schedule}),1);assert.equal(f.output.length,0);assert.equal(timer,cancelled);
  }
});
test('unexpected process failure never exposes raw error details',async()=>{
  const errors=[];
  assert.equal(await runCatalogProcess({run:async()=>{throw Error('postgres://private:secret@host');},
    stderr:{write:text=>errors.push(text)}}),1);
  assert.deepEqual(errors,['CATALOG_PROCESS_FAILED\n']);
});
test('total process deadline suppresses late output and returns failure',async()=>{
  let fire,writeLate,finish;const output=[],errors=[];
  const pending=runCatalogProcess({run:async({stdout})=>{writeLate=stdout.write;return new Promise(resolve=>{finish=resolve;});},
    stdout:{write:text=>output.push(text)},stderr:{write:text=>errors.push(text)},schedule:callback=>{fire=callback;return()=>{};}});
  await Promise.resolve();fire();assert.equal(await pending,1);writeLate('late success');finish(0);
  assert.deepEqual(output,[]);assert.deepEqual(errors,['CATALOG_TOTAL_DEADLINE\n']);
});
test('success waits for complete stdout write after database cleanup',async()=>{
  const f=fixture();let complete,settled=false;
  const pending=runCatalogCli({...f.options,stdout:{write:(_text,callback)=>{complete=callback;}}}).then(code=>{settled=true;return code;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.calls.at(-1),'end');assert.equal(settled,false);
  assert.equal(typeof complete,'function');complete();assert.equal(await pending,0);
});
test('stdout errors and stalls fail after cleanup and remain bounded',async()=>{
  const error=fixture();
  assert.equal(await runCatalogCli({...error.options,stdout:{write:(_text,callback)=>callback(Error('private stream path'))}}),1);
  assert.deepEqual(error.errors,['CATALOG_OUTPUT_FAILED\n']);assert.equal(error.calls.at(-1),'end');
  const hung=fixture();let timers=0;
  assert.equal(await runCatalogCli({...hung.options,stdout:{write:()=>{}},schedule:callback=>{
    if(++timers===11)queueMicrotask(callback);return()=>{};
  }}),1);
  assert.deepEqual(hung.errors,['CATALOG_OUTPUT_FAILED\n']);assert.equal(hung.calls.at(-1),'end');
});
test('check-mode success waits for packaging output completion',async()=>{
  const f=fixture();let release,settled=false;
  const pending=runCatalogCli({...f.options,argv:[...argv,'--check'],createClient:undefined,
    loadPg:async()=>({default:{Client:class{}}}),stdout:{write:(_text,callback)=>{release=callback;}}})
    .then(code=>{settled=true;return code;});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);assert.deepEqual(f.calls,[]);
  release();assert.equal(await pending,0);
});

test('real Writable callback and error event are redacted after cleanup',async()=>{
  const {Writable}=await import('node:stream');const f=fixture();
  const stdout=new Writable({write(_chunk,_encoding,callback){callback(Error('private stream detail'));}});
  assert.equal(await runCatalogProcess({run:streams=>runCatalogCli({...f.options,...streams}),stdout,
    stderr:f.options.stderr}),1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(f.errors,['CATALOG_OUTPUT_FAILED\n']);assert.equal(f.calls.at(-1),'end');
});
