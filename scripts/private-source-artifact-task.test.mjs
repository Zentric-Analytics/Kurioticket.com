import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {syncBuiltinESMExports} from 'node:module';
import childProcess from 'node:child_process';
import {runPrivateSourceArtifactTask as run} from './lib/private-source-artifact-task.mjs';
import {sourceGroupHasNoLiveWriters} from './lib/private-source-process.mjs';
import {once} from 'node:events';
import {promises as fsp,lstatSync,mkdirSync,renameSync} from 'node:fs';
import {privateSourcePhaseLine} from './lib/private-source-phase.mjs';

const enabled=process.platform==='linux';

// Inject bytes on the owned worker pipe while it is still held before release.
// This tests transport confinement, not authentication of stdout provenance.
async function injectedPhase(module,mode){
  const original=childProcess.fork,control=new AbortController();
  const patched=mock.method(childProcess,'fork',function(url,...args){
    const child=original.call(this,url,...args);
    if(String(url).endsWith('/private-source-artifact-worker.mjs'))child.once('message',()=>{
      const marker=Buffer.from(privateSourcePhaseLine('context-compare'));
      if(mode==='flood')child.stdout.emit('data',Buffer.concat([marker,Buffer.alloc(65537)]));
      else {
        child.stdout.emit('data',mode==='partial'?marker.subarray(0,marker.length-1):marker);
        control.abort();
        child.stdout.emit('data',Buffer.from(privateSourcePhaseLine('source-finalize')));
      }
    });return child;
  });syncBuiltinESMExports();
  try{return await run(module,'{}',{signal:control.signal});}
  finally{patched.mock.restore();syncBuiltinESMExports();}
}

test('fixed source task retains observed phase frozen before late transport output',{skip:!enabled},async()=>{
  const result=await injectedPhase(new URL('./lib/private-git-source-task.mjs',import.meta.url),'marker');
  assert.equal(result.ok,false);assert.equal(result.reason,'cancelled');assert.equal(result.phase,'context-compare');
});
test('generic tasks ignore even a valid phase marker',{skip:!enabled},async()=>{
  const result=await injectedPhase(new URL('./lib/private-source-task-worker.mjs',import.meta.url),'marker');
  assert.equal(result.ok,false);assert.equal(result.reason,'cancelled');assert.equal(Object.hasOwn(result,'phase'),false);
});
test('cancellation mid-marker cannot publish a truncated phase',{skip:!enabled},async()=>{
  const result=await injectedPhase(new URL('./lib/private-git-source-task.mjs',import.meta.url),'partial');
  assert.equal(result.ok,false);assert.equal(result.reason,'cancelled');assert.equal(result.phase,'allocation-ready');
});
test('actual deadline mid-marker preserves the last complete phase',{skip:!enabled},async()=>{
  const original=childProcess.fork;let injected=false;
  const patched=mock.method(childProcess,'fork',function(url,...args){
    const child=original.call(this,url,...args);
    if(String(url).endsWith('/private-source-artifact-worker.mjs')){
      const send=child.send.bind(child);
      child.send=function(message,...rest){
        if(message.type==='release'){
          injected=true;child.stdout.emit('data',Buffer.from(privateSourcePhaseLine('worktree-compare').slice(0,-1)));
          // Keep this owned fixture worker held until the real watchdog fires.
          return true;
        }
        return send(message,...rest);
      };
    }return child;
  });syncBuiltinESMExports();
  try{
    const result=await run(new URL('./lib/private-git-source-task.mjs',import.meta.url),'{}',{timeoutMs:1000});
    assert.equal(injected,true);assert.equal(result.ok,false);assert.equal(result.reason,'timeout');
    assert.equal(result.phase,'task-released');
  }finally{patched.mock.restore();syncBuiltinESMExports();}
});
test('fixed-task stdout overflow is counted before parsing and retains output-bound rejection',{skip:!enabled},async()=>{
  const result=await injectedPhase(new URL('./lib/private-git-source-task.mjs',import.meta.url),'flood');
  assert.equal(result.ok,false);assert.equal(result.reason,'output-bound');assert.equal(result.phase,'allocation-ready');
});
async function fixture(mode,check){
  const root=mkdtempSync('/tmp/kt-artifact-fixture-'),taskModuleFile=join(root,'task.mjs'),journal=join(root,'journal.json');
  writeFileSync(taskModuleFile,`import{mkdirSync,writeFileSync}from'node:fs';import{spawn}from'node:child_process';
import{readFileSync}from'node:fs';
export default async function(input,{scratch}){
 const fields=readFileSync('/proc/self/stat','utf8').split(') ')[1].split(' '),group=Number(fields[2]);
 const leader=readFileSync('/proc/'+group+'/stat','utf8').split(') ')[1].split(' ');
 writeFileSync(input.journal,JSON.stringify({scratch,worker:{pid:group,start:leader[19]}}));
 mkdirSync(scratch.path+'/context-ABCDEF',{mode:0o700});
 writeFileSync(scratch.path+'/context-ABCDEF/index','synthetic',{mode:0o600});
 if(input.mode==='unexpected')writeFileSync(scratch.path+'/unexpected','synthetic-private-marker',{mode:0o600});
 if(input.mode==='busy')while(true){}
 if(input.mode==='throw')throw Error('synthetic-private-marker');
 if(input.mode==='flood'){process.stdout.write(Buffer.alloc(70000));await new Promise(()=>{});}
 if(input.mode==='helper'){spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:['ignore',1,2,3]});}
 if(input.mode==='crash-helper'){
  const h=spawn(process.execPath,['-e','process.on("SIGTERM",()=>{});setInterval(()=>{},1000)'],{stdio:['ignore',1,2,3]});
  await new Promise(resolve=>h.once('spawn',resolve));process.kill(process.pid,'SIGKILL');await new Promise(()=>{});
 }
 return {count:3};
}`);
  try{await check(pathToFileURL(taskModuleFile),JSON.stringify({journal,mode}),journal);}
  finally{rmSync(root,{recursive:true,force:true});}
}
function assertClean(journal){
  assert.equal(existsSync(journal),true,'task must actually have written synthetic work');
  const {scratch,worker}=JSON.parse(readFileSync(journal,'utf8'));
  assert.equal(existsSync(scratch.path),false);assert.equal(sourceGroupHasNoLiveWriters(worker),true);
}
async function waitFor(check){
  for(let attempt=0;attempt<300;attempt++){if(check())return;await new Promise(resolve=>setTimeout(resolve,5));}
  assert.fail('bounded fixture observation did not arrive');
}
test('two-group actor publishes result only after known scratch cleanup',{skip:!enabled},()=>fixture('normal',async(module,input,journal)=>{
  assert.deepEqual(await run(module,input),{ok:true,value:{count:3}});assertClean(journal);
}));
for(const mode of ['busy','throw','flood','crash-helper'])test('two-group actor failure cleanup: '+mode,{skip:!enabled},()=>fixture(mode,async(module,input,journal)=>{
  const result=await run(module,input,{timeoutMs:1500});assert.equal(result.ok,false);assertClean(journal);
}));
test('leader exit with inherited helper streams is drained after group termination',{skip:!enabled},()=>fixture('helper',async(module,input,journal)=>{
  assert.deepEqual(await run(module,input),{ok:true,value:{count:3}});assertClean(journal);
}));
test('supervisor crash after registration uses creator fallback cleanup',{skip:!enabled},()=>fixture('busy',async(module,input,journal)=>{
  const original=childProcess.fork;
  const patched=mock.method(childProcess,'fork',function(url,...args){
    const child=original.call(this,url,...args);
    if(String(url).endsWith('/private-source-artifact-supervisor.mjs'))child.on('message',message=>{
      if(message?.type==='registered')setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}},100);
    });return child;
  });syncBuiltinESMExports();
  try{const result=await run(module,input);assert.equal(result.ok,false);assertClean(journal);}
  finally{patched.mock.restore();syncBuiltinESMExports();}
}));
test('malformed input and pre-abort do not release any task',{skip:!enabled},async()=>{
  const taskModuleURL=new URL('./lib/private-source-artifact-worker.mjs',import.meta.url);
  assert.deepEqual(await run(taskModuleURL,'x'.repeat(65537)),{ok:false,reason:'input-bound'});
  const control=new AbortController();control.abort();assert.deepEqual(await run(taskModuleURL,'{}',{signal:control.signal}),{ok:false,reason:'cancelled'});
});
test('active cancellation terminates blocking work before cleanup',{skip:!enabled},()=>fixture('busy',async(module,input,journal)=>{
  const control=new AbortController(),pending=run(module,input,{signal:control.signal});
  await waitFor(()=>existsSync(journal));control.abort();
  const result=await pending;assert.equal(result.ok,false);assert.equal(result.reason,'cancelled');assertClean(journal);
}));
for(const transition of ['prepare','grant','registered'])test('cancellation during ownership transition: '+transition,{skip:!enabled},()=>fixture('busy',async(module,input)=>{
  const control=new AbortController(),original=childProcess.fork;let scratch;
  const patched=mock.method(childProcess,'fork',function(url,...args){
    const child=original.call(this,url,...args);
    if(String(url).endsWith('/private-source-artifact-supervisor.mjs')){
      const send=child.send.bind(child);
      child.send=function(message,...rest){
        if(message.type==='prepare')scratch=message.scratch;
        const result=send(message,...rest);if(message.type===transition)control.abort();return result;
      };
      child.on('message',message=>{if(message.type===transition)control.abort();});
    }return child;
  });syncBuiltinESMExports();
  try{
    const result=await run(module,input,{signal:control.signal});assert.equal(result.ok,false);assert.equal(result.reason,'cancelled');
    assert.ok(scratch);assert.equal(existsSync(scratch.path),false);
  }finally{patched.mock.restore();syncBuiltinESMExports();}
}));
test('creator death during blocking task leaves supervisor to terminate writers and remove scratch',{skip:!enabled},()=>fixture('busy',async(module,input,journal)=>{
  const root=join(journal,'..'),creator=join(root,'creator.mjs'),supervisorJournal=join(root,'supervisor.json');
  const actor=new URL('./lib/private-source-artifact-task.mjs',import.meta.url).href;
  const processes=new URL('./lib/private-source-process.mjs',import.meta.url).href;
  writeFileSync(creator,`import childProcess from'node:child_process';import{syncBuiltinESMExports}from'node:module';import{writeFileSync}from'node:fs';
import{observeSourceProcess}from ${JSON.stringify(processes)};
const original=childProcess.fork;childProcess.fork=function(url,...args){const child=original.call(this,url,...args);
if(String(url).endsWith('/private-source-artifact-supervisor.mjs'))child.on('message',m=>{if(m.type==='ready'){const s=observeSourceProcess(child.pid);writeFileSync(process.argv[4],JSON.stringify({pid:s.pid,start:s.start}));}});return child;};syncBuiltinESMExports();
const{runPrivateSourceArtifactTask:run}=await import(${JSON.stringify(actor)});await run(new URL(process.argv[2]),process.argv[3]);`);
  const child=childProcess.spawn(process.execPath,[creator,module.href,input,supervisorJournal],{env:{PATH:'/usr/bin:/bin'},stdio:['ignore','pipe','pipe']});
  const closed=once(child,'close');
  try{
    await waitFor(()=>existsSync(journal)&&existsSync(supervisorJournal));child.kill('SIGKILL');await closed;
    const {scratch,worker}=JSON.parse(readFileSync(journal,'utf8')),supervisor=JSON.parse(readFileSync(supervisorJournal,'utf8'));
    await waitFor(()=>!existsSync(scratch.path)&&sourceGroupHasNoLiveWriters(worker)&&sourceGroupHasNoLiveWriters(supervisor));
    assertClean(journal);
  }finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await closed;}
}));
test('allocation completing after work deadline is tracked through empty cleanup',{skip:!enabled},async()=>{
  const original=fsp.mkdtemp;let path;
  const patched=mock.method(fsp,'mkdtemp',async function(...args){
    path=await original.apply(this,args);await new Promise(resolve=>setTimeout(resolve,80));return path;
  });
  try{
    const result=await run(new URL('./lib/private-source-artifact-worker.mjs',import.meta.url),'{}',{timeoutMs:1});
    assert.deepEqual(result,{ok:false,reason:'timeout'});assert.ok(path);assert.equal(existsSync(path),false);
  }finally{patched.mock.restore();if(path&&existsSync(path))rmSync(path,{recursive:true});}
});
test('stale empty late-allocation receipt never removes a replacement root',{skip:!enabled},async()=>{
  const originalTemp=fsp.mkdtemp,originalReal=fsp.realpath;let path,moved,replacementIdentity;
  const delayed=mock.method(fsp,'mkdtemp',async function(...args){
    path=await originalTemp.apply(this,args);await new Promise(resolve=>setTimeout(resolve,80));return path;
  });
  const replaced=mock.method(fsp,'realpath',async function(target,...args){
    const resolved=await originalReal.call(this,target,...args);
    if(target===path&&!moved){moved=path+'-preserved';renameSync(path,moved);mkdirSync(path,{mode:0o700});replacementIdentity=lstatSync(path,{bigint:true});}
    return resolved;
  });
  try{
    const result=await run(new URL('./lib/private-source-artifact-worker.mjs',import.meta.url),'{}',{timeoutMs:1});
    assert.deepEqual(result,{ok:false,reason:'cleanup-failed'});assert.ok(moved);
    assert.equal(lstatSync(path,{bigint:true}).ino,replacementIdentity.ino);assert.equal(existsSync(moved),true);
  }finally{
    delayed.mock.restore();replaced.mock.restore();
    if(path&&existsSync(path)){assert.equal(lstatSync(path,{bigint:true}).ino,replacementIdentity.ino);rmSync(path,{recursive:true});}
    if(moved)rmSync(moved,{recursive:true});
  }
});
test('unknown private contents fail cleanup and remain preserved for investigation',{skip:!enabled},()=>fixture('unexpected',async(module,input,journal)=>{
  const result=await run(module,input);assert.equal(result.ok,false);assert.match(result.reason,/cleanup-/);
  const {scratch,worker}=JSON.parse(readFileSync(journal,'utf8'));
  assert.equal(sourceGroupHasNoLiveWriters(worker),true);assert.equal(readFileSync(join(scratch.path,'unexpected'),'utf8'),'synthetic-private-marker');
  // Test-only cleanup of this exact synthetic fixture, after writer proof.
  const stat=lstatSync(scratch.path,{bigint:true});assert.equal(String(stat.dev),scratch.dev);assert.equal(String(stat.ino),scratch.ino);
  assert.match(scratch.path,/^\/tmp\/kt-source-task-[A-Za-z0-9]{6}$/);rmSync(scratch.path,{recursive:true});
}));
test('blocking module import is bounded while retained leader remains responsive',{skip:!enabled},()=>fixture('normal',async(module,input)=>{
  writeFileSync(module,'while(true){}');const original=childProcess.fork;let scratch,worker;
  const patched=mock.method(childProcess,'fork',function(url,...args){
    const child=original.call(this,url,...args);
    if(String(url).endsWith('/private-source-artifact-supervisor.mjs')){
      const send=child.send.bind(child);child.send=function(message,...rest){
        if(message.type==='prepare'){scratch=message.scratch;worker=message.worker;}return send(message,...rest);
      };
    }return child;
  });syncBuiltinESMExports();
  try{
    const result=await run(module,input,{timeoutMs:1500});assert.equal(result.ok,false);assert.ok(scratch);
    assert.equal(existsSync(scratch.path),false);assert.equal(sourceGroupHasNoLiveWriters(worker),true);
  }finally{patched.mock.restore();syncBuiltinESMExports();}
}));
