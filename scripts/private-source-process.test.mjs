import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {observeSourceProcess as observe,registerCreatedSourceGroup as register,
  sourceGroupHasNoLiveWriters as noWriters,signalRegisteredSourceGroup as signalGroup} from './lib/private-source-process.mjs';

const linux=process.platform==='linux';
async function ownedChild(run){
  const child=spawn(process.execPath,['-e','process.stdout.write("ready");setInterval(()=>{},1000)'],
    {detached:true,stdio:['ignore','pipe','pipe'],env:{PATH:'/usr/bin:/bin'}});
  const closed=once(child,'close');
  try{await once(child.stdout,'data');return await run(child,closed);}
  finally{if(child.exitCode===null&&child.signalCode===null)process.kill(-child.pid,'SIGKILL');await closed;}
}
test('created detached child registration binds kernel parent, group, session and start time',{skip:!linux},async()=>{
  await ownedChild(async child=>{
    const receipt=register(child),stat=observe(child.pid);
    assert.equal(stat.ppid,process.pid);assert.equal(stat.group,child.pid);assert.equal(stat.session,child.pid);
    assert.equal(receipt.start,stat.start);assert.ok(Object.isFrozen(receipt));assert.equal(noWriters(receipt),false);
  });
});
test('post-termination scan confirms owned group has no live writers',{skip:!linux},async()=>{
  await ownedChild(async(child,closed)=>{
    const receipt=register(child);process.kill(-child.pid,'SIGKILL');await closed;
    assert.equal(observe(child.pid),null);assert.equal(noWriters(receipt),true);
  });
});
test('stale live leader identity fails closed instead of authorizing cleanup',{skip:!linux},async()=>{
  await ownedChild(async child=>{
    const receipt=register(child);assert.throws(()=>noWriters({...receipt,start:String(BigInt(receipt.start)+1n)}),/SOURCE_PROCESS_REJECTED/);
  });
});
test('identity mismatch never reaches the process signal primitive',{skip:!linux},async()=>{
  await ownedChild(async child=>{
    const receipt=register(child);let signals=0;
    const patched=mock.method(process,'kill',()=>{signals++;return true;});
    try{assert.throws(()=>signalGroup({...receipt,start:String(BigInt(receipt.start)+1n)},'SIGKILL'),/SOURCE_PROCESS_REJECTED/);assert.equal(signals,0);}
    finally{patched.mock.restore();}
  });
});
test('leader exit does not hide a surviving non-detached helper',{skip:!linux},async()=>{
  const program='const {spawn}=require("node:child_process");process.stdout.write("ready");process.stdin.resume();process.stdin.once("end",()=>{const h=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"});h.once("spawn",()=>process.exit(0));});';
  const child=spawn(process.execPath,['-e',program],{detached:true,stdio:['pipe','pipe','pipe'],env:{PATH:'/usr/bin:/bin'}});
  const closed=once(child,'close');let receipt;
  try{
    await once(child.stdout,'data');receipt=register(child);child.stdin.end();await closed;
    assert.equal(observe(child.pid),null);assert.equal(noWriters(receipt),false);
    process.kill(-receipt.pid,'SIGKILL');
    let ended=false;for(let attempt=0;attempt<50;attempt++){
      if(noWriters(receipt)){ended=true;break;}await new Promise(resolve=>setTimeout(resolve,5));
    }
    assert.equal(ended,true);
  }finally{
    if(receipt){try{process.kill(-receipt.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}}
    else if(child.exitCode===null&&child.signalCode===null)process.kill(-child.pid,'SIGKILL');
    await closed;
  }
});
test('unrelated processes and malformed receipts cannot register as owned detached groups',{skip:!linux},()=>{
  assert.throws(()=>register({pid:process.pid,exitCode:null,signalCode:null}),/SOURCE_PROCESS_REJECTED/);
  for(const receipt of [null,{pid:1,start:'1'},{pid:process.pid,start:'bad'}])
    assert.throws(()=>noWriters(receipt),/SOURCE_PROCESS_REJECTED/);
  for(const pid of [0,1,-1,NaN,'123'])assert.throws(()=>observe(pid),/SOURCE_PROCESS_REJECTED/);
});
test('outer iterator close failure is sanitized and never retried',{skip:!linux},async()=>{
  await ownedChild(async child=>{
    const receipt=register(child),original=fs.opendirSync;let closes=0;
    const patched=mock.method(fs,'opendirSync',function(path,...args){
      const iterator=original.call(this,path,...args);if(path!=='/proc')return iterator;
      return {readSync:iterator.readSync.bind(iterator),closeSync(){closes++;iterator.closeSync();throw Error('synthetic-private-marker');}};
    });syncBuiltinESMExports();
    try{assert.throws(()=>noWriters(receipt),error=>error.message==='SOURCE_PROCESS_REJECTED');assert.equal(closes,1);}
    finally{patched.mock.restore();syncBuiltinESMExports();}
  });
});
