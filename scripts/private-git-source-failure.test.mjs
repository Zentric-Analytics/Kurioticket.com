import test from 'node:test';
import assert from 'node:assert/strict';
import {stagingSourceFailure,stagingSourceFailureCategory,stagingSourceFailurePhase} from './lib/private-git-source-failure.mjs';
import {verifyStagingDiagnosticSource} from './lib/private-git-staging-source.mjs';
import {runCatalogCli} from './staging-catalog-readonly.mjs';
import {runHistoricalCli} from '../services/preview-release/historical-report-cli.mjs';

const sourceSha='a'.repeat(40),sourceTree='b'.repeat(40);
const expected={root:'/synthetic/repo',sourceSha,sourceTree};
const env={RENDER:'true',RENDER_SERVICE_ID:'srv-dabmo50jo6nc73881d60'};
const reasons=['unsupported','input-bound','cancelled','timeout','output-bound','worker-failed',
  'spawn-failed','scratch-failed','cleanup-failed','cleanup-timeout','unexpected-ipc','source-configuration-unsupported'];
const argv=['--staging','--check','--expected-source',sourceSha,'--expected-tree',sourceTree];

async function rejected(result) {
  try { await verifyStagingDiagnosticSource('catalog',expected,env,async()=>result); }
  catch(error){return error;}
  assert.fail('a failed actor must never pass');
}

test('every existing actor category survives fixed failure identity without retaining input',async()=>{
  for(const reason of reasons){
    const error=await rejected({ok:false,reason,privateDetail:'synthetic-private-marker'});
    assert.equal(error.message,'STAGING_SOURCE_GUARD_FAILED');
    assert.equal(stagingSourceFailureCategory(error),reason);
    assert.equal(JSON.stringify(error),'{}');assert.equal(error.cause,undefined);
  }
});

test('unknown, malformed and accessor reasons collapse without invoking accessors',async()=>{
  let reads=0;
  const accessor={ok:false,get reason(){reads++;throw Error('synthetic-private-marker');}};
  for(const result of [null,{}, {ok:false,reason:'synthetic-private-marker'}, {ok:false,reason:1},accessor,
    new Proxy({},{get(){throw Error('synthetic-private-marker');}})]){
    const error=await rejected(result);
    assert.equal(error.message,'STAGING_SOURCE_GUARD_FAILED');
    assert.equal(stagingSourceFailureCategory(error),'unknown');
  }
  assert.equal(reads,0);
  for(const value of [undefined,null,42,'timeout',Error('timeout'),{category:'timeout'},
    new Proxy({},{get(){assert.fail('must not read error properties');}})])
    assert.equal(stagingSourceFailureCategory(value),undefined);
  assert.equal(stagingSourceFailureCategory(stagingSourceFailure({toString(){assert.fail('must not coerce');}})),'unknown');
});

test('successful execution still rejects dirty or mismatched source, without accepting a reason field',async()=>{
  for(const value of [{clean:false,head:sourceSha,tree:sourceTree},
    {clean:true,head:'c'.repeat(40),tree:sourceTree},{clean:true,head:sourceSha,tree:'c'.repeat(40)}]){
    const error=await rejected({ok:true,value,reason:'timeout'});
    assert.equal(stagingSourceFailureCategory(error),'unknown');
  }
});

test('both private CLI checks reject every category before dependency or connection work',async()=>{
  for(const reason of [...reasons,'unknown']){
    const error=await rejected({ok:false,reason});
    for(const kind of ['catalog','historical']){
      const output=[],errors=[];let forbiddenCalls=0;
      const forbidden=()=>{forbiddenCalls++;assert.fail('must not load/connect/query/capture');};
      const options={argv:kind==='catalog'?[...argv,'--expected-query','750142780119030b919d59612e9db9439706a52bd4e9abb068b83168aa9a4925']
        :[...argv,'--source',sourceSha],loadContext:()=>{throw error;},loadPg:forbidden,
        createClient:forbidden,createPool:forbidden,readReport:forbidden,
        stdout:{write(text){output.push(text);}},stderr:{write(text){errors.push(text);}}};
      assert.equal(await (kind==='catalog'?runCatalogCli:runHistoricalCli)(options),1);
      assert.equal(forbiddenCalls,0);assert.deepEqual(output,[]);
      assert.deepEqual(errors,kind==='catalog'?['CATALOG_GUARD_FAILED\n',`CATALOG_SOURCE_GUARD_REASON ${reason}\n`]
        :['Preview historical ledger report failed; no successful report was confirmed.\n',`PREVIEW_SOURCE_GUARD_REASON ${reason}\n`]);
      assert.ok(!errors.join('').includes('synthetic-private-marker'));
    }
  }
});

test('arbitrary errors cannot forge a diagnostic category through message or fields',async()=>{
  for(const kind of ['catalog','historical']){
    const errors=[];
    const error=Object.assign(Error('synthetic-private-marker'),{category:'timeout',reason:'timeout'});
    const code=await(kind==='catalog'?runCatalogCli:runHistoricalCli)({
      argv:kind==='catalog'?[...argv,'--expected-query','750142780119030b919d59612e9db9439706a52bd4e9abb068b83168aa9a4925']:[...argv,'--source',sourceSha],
      loadContext:()=>{throw error;},stdout:{write(){assert.fail('no success');}},stderr:{write(text){errors.push(text);}},
    });
    assert.equal(code,1);assert.equal(errors.length,1);assert.ok(!errors[0].includes('synthetic-private-marker'));
  }
});

test('later failures never claim that context validation failed',async()=>{
  const error=stagingSourceFailure('timeout');
  const catalogErrors=[],historicalErrors=[];
  assert.equal(await runCatalogCli({argv:[...argv,'--expected-query','750142780119030b919d59612e9db9439706a52bd4e9abb068b83168aa9a4925'],
    loadContext:()=>({}),loadPg:()=>{throw error;},stderr:{write(text){catalogErrors.push(text);}}}),1);
  assert.deepEqual(catalogErrors,['CATALOG_DEPENDENCY_FAILED\n']);
  assert.equal(await runHistoricalCli({argv:[...argv.filter(value=>value!=='--check'),'--source',sourceSha],
    loadContext:()=>({connectionString:'postgres://synthetic:synthetic@localhost/synthetic'}),
    createPool:()=>({on(){}}),readReport:()=>{throw error;},cleanup:async()=>{},
    stderr:{write(text){historicalErrors.push(text);}}}),1);
  assert.deepEqual(historicalErrors,['Preview historical ledger report failed; no successful report was confirmed.\n']);
});

test('only known own-data phases survive branded propagation and fixed private CLI output',async()=>{
  for(const phase of ['actor-start','worktree-compare','source-finalize']){
    const error=await rejected({ok:false,reason:'timeout',phase,privateDetail:'synthetic-private-marker'});
    assert.equal(stagingSourceFailurePhase(error),phase);
    assert.equal(JSON.stringify(error),'{}');
    for(const kind of ['catalog','historical']){
      const errors=[];
      const options={argv:kind==='catalog'?[...argv,'--expected-query','750142780119030b919d59612e9db9439706a52bd4e9abb068b83168aa9a4925']:[...argv,'--source',sourceSha],
        loadContext:()=>{throw error;},loadPg:()=>assert.fail('no driver'),createClient:()=>assert.fail('no client'),
        createPool:()=>assert.fail('no pool'),stdout:{write(){assert.fail('no success');}},stderr:{write(text){errors.push(text);}}};
      assert.equal(await(kind==='catalog'?runCatalogCli:runHistoricalCli)(options),1);
      assert.equal(errors.at(-1),`${kind==='catalog'?'CATALOG':'PREVIEW'}_SOURCE_GUARD_PHASE ${phase}\n`);
      assert.ok(!errors.join('').includes('synthetic-private-marker'));
    }
  }
});

test('accessor, inherited, unknown and forged phases never become diagnostics',async()=>{
  let reads=0;
  for(const result of [{ok:false,reason:'timeout',get phase(){reads++;throw Error('private');}},
    Object.assign(Object.create({phase:'worktree-compare'}),{ok:false,reason:'timeout'}),
    {ok:false,reason:'timeout',phase:'synthetic-private-marker'},{ok:false,reason:'timeout',phase:42}]){
    const error=await rejected(result);assert.equal(stagingSourceFailureCategory(error),'timeout');
    assert.equal(stagingSourceFailurePhase(error),undefined);
  }
  assert.equal(reads,0);
  for(const value of [null,{},Error('worktree-compare'),{phase:'worktree-compare'},
    new Proxy({},{get(){assert.fail('must not read properties');}})])
    assert.equal(stagingSourceFailurePhase(value),undefined);
  assert.equal(stagingSourceFailurePhase(stagingSourceFailure('timeout',{toString(){assert.fail('must not coerce');}})),undefined);
  const dirty=await rejected({ok:true,reason:'timeout',phase:'worktree-compare',value:{clean:false,head:sourceSha,tree:sourceTree}});
  assert.equal(stagingSourceFailurePhase(dirty),undefined);
});
