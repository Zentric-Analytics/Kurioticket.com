import test from 'node:test';
import assert from 'node:assert/strict';
import {stagingGitRuntimePolicy as policy,verifyStagingDiagnosticSource as verify} from './lib/private-git-staging-source.mjs';
const sourceSha='a'.repeat(40),sourceTree='b'.repeat(40),expected={root:'/synthetic/repo',sourceSha,sourceTree};
const web={RENDER:'true',RENDER_SERVICE_ID:'srv-dabmo50jo6nc73881d60'},worker={RENDER:'true',RENDER_SERVICE_ID:'srv-d9qisaaju40c73bbago0'};

test('fixed role-specific staging profile cannot be replaced by environment values',()=>{
  const selected=policy('catalog',{...web,GIT_RUNTIME_SHA256:'0'.repeat(64),GIT_RUNTIME_CONFIG:'/synthetic/other'});
  assert.equal(selected.sha256,'2540879925a6881e3877ff7e3330746ba3027b04edf16a3a12dccd1644c4f32d');
  assert.equal(selected.paths.config,'/etc/gitconfig');assert.ok(Object.isFrozen(selected)&&Object.isFrozen(selected.paths));
  assert.equal(policy('historical',worker),selected);
  for(const[role,env]of [['catalog',worker],['historical',web],['unknown',web],['catalog',{...web,RENDER:'false'}],
    ['catalog',{...web,GITHUB_ACTIONS:'true'}],['catalog',{...web,RENDER_SERVICE_ID:'production'}]])
    assert.throws(()=>policy(role,env),/STAGING_SOURCE_GUARD_FAILED/);
});
test('source acceptance requires literal clean=true and pinned HEAD/tree in addition to execution success',async()=>{
  const result={ok:true,value:{clean:true,head:sourceSha,tree:sourceTree}};
  assert.deepEqual(await verify('catalog',expected,web,async request=>{
    assert.deepEqual(request,{root:expected.root,head:sourceSha,tree:sourceTree});return result;
  }),{sourceSha,sourceTree});
  for(const value of [null,{ok:false}, {ok:true,value:{...result.value,clean:false}}, {ok:true,value:{...result.value,clean:'true'}},
    {ok:true,value:{...result.value,head:'c'.repeat(40)}},{ok:true,value:{...result.value,tree:'c'.repeat(40)}}])
    await assert.rejects(verify('catalog',expected,web,async()=>value),/STAGING_SOURCE_GUARD_FAILED/);
});
test('bad target/source fails before invoking the guard and errors remain fixed',async()=>{
  for(const value of [{...expected,sourceTree:'bad'},{...expected,root:'relative'},null])
    await assert.rejects(verify('catalog',value,web,()=>assert.fail('must not inspect')),/STAGING_SOURCE_GUARD_FAILED/);
  await assert.rejects(verify('historical',expected,web,()=>assert.fail('must not inspect')),/STAGING_SOURCE_GUARD_FAILED/);
  await assert.rejects(verify('catalog',expected,web,async()=>{throw Error('synthetic-private-marker');}),error=>error.message==='STAGING_SOURCE_GUARD_FAILED');
});
