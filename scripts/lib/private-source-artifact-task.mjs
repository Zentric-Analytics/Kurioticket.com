import {fork,spawn} from 'node:child_process';
import {promises as fs} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {allocatePrivateSourceScratch} from './private-source-scratch.mjs';
import {registerCreatedSourceGroup,signalRegisteredSourceGroup} from './private-source-process.mjs';
import {createPrivateSourcePhaseObserver} from './private-source-phase.mjs';

const environment={PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'};
const workerURL=new URL('./private-source-artifact-worker.mjs',import.meta.url);
const supervisorURL=new URL('./private-source-artifact-supervisor.mjs',import.meta.url);
const janitorPath=fileURLToPath(new URL('./private-source-cleanup-worker.mjs',import.meta.url));

/**
 * INTERNAL trusted-module actor, not an operator/RPC interface. Task modules
 * must use only context.scratch for temporary source bytes and never detach
 * descendants. Creator owns both fresh groups. Source writes are withheld
 * until a separate supervisor acknowledges cleanup ownership. Success follows
 * full task stream drain, task-group termination and verified scratch removal.
 * Simultaneous creator/supervisor loss and uninterruptible I/O remain limits.
 * This new integration is experimental until its fault matrix is reviewed.
 */
export function runPrivateSourceArtifactTask(module,serialized,{timeoutMs=2000,signal}={}){
  let phases,terminalPhase,phaseEnabled=false;
  const rejected=reason=>Object.freeze({ok:false,reason,...(terminalPhase===undefined?{}:{phase:terminalPhase})});
  try{
    if(process.platform!=='linux'||!(module instanceof URL)||module.protocol!=='file:'||module.search||module.hash||module.href.length>4096
      ||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>2000||(signal!==undefined&&!(signal instanceof AbortSignal)))
      return Promise.resolve(rejected('unsupported'));
    if(typeof serialized!=='string'||serialized.length>65536||!serialized.isWellFormed()||Buffer.byteLength(serialized)>65536)
      return Promise.resolve(rejected('input-bound'));
    if(signal?.aborted)return Promise.resolve(rejected('cancelled'));
    phaseEnabled=module.href===new URL('./private-git-source-task.mjs',import.meta.url).href;
  }catch{return Promise.resolve(rejected('input-bound'));}
  // Only this fixed trusted source task opts into advisory stdout parsing.
  // Generic actors preserve their existing result shape and output behavior.
  if(phaseEnabled){
    phases=createPrivateSourcePhaseObserver();phases.mark('actor-start');
  }
  return new Promise(resolve=>{
    const started=performance.now();let scratch,worker,supervisor,workerReceipt,supervisorReceipt,janitor;
    let reason,settled=false,stopping=false,registered=false,workerReady=false,supervisorReady=false,prepared=false,allocationPending=true;
    let workerExit=false,workerClose=false,supervisorClose=false,candidate,completion,taskComplete=false;
    let bytes=0,chunks=[],logs=0,errors=0,supervisorLogs=0,watchdog,cleanupTimer,killTimer;
    function signalGroup(child,name){
      // These are handles created by this invocation, never external PID data.
      if(child?.pid>1){try{
        let receipt=child===worker?workerReceipt:supervisorReceipt;
        if(!receipt){receipt=registerCreatedSourceGroup(child);if(child===worker)workerReceipt=receipt;else supervisorReceipt=receipt;}
        signalRegisteredSourceGroup(receipt,name);
      }catch{reason='cleanup-failed';}}
    }
    async function removeEmptyAllocation(receipt){
      const stat=await fs.lstat(receipt.path,{bigint:true});
      if(!stat.isDirectory()||String(stat.dev)!==receipt.dev||String(stat.ino)!==receipt.ino
        ||String(stat.uid)!==receipt.uid||(stat.mode&0o777n)!==0o700n||await fs.realpath(receipt.path)!==receipt.path)throw Error();
      // rmdir cannot recursively remove unexpected contents. This branch is
      // before release, so none of our children can be source writers.
      await fs.rmdir(receipt.path);
    }
    function finish(value){
      if(settled)return;settled=true;clearTimeout(watchdog);clearTimeout(cleanupTimer);clearTimeout(killTimer);
      terminalPhase??=phases?.freeze();
      signal?.removeEventListener('abort',abort);
      for(const child of [worker,supervisor,janitor]){
        child?.stdin?.destroy();child?.stdout?.destroy();child?.stderr?.destroy();child?.stdio?.[3]?.destroy?.();
        if(child?.connected)child.disconnect();child?.unref();
      }
      resolve(value??rejected(reason??'worker-failed'));
    }
    function fallback(){
      if(settled)return;signalGroup(worker,'SIGKILL');signalGroup(supervisor,'SIGKILL');
      // The janitor checks BOTH groups (including supervisor janitors) have no
      // live writers before taking fallback ownership and deleting anything.
      if(!scratch){if(!allocationPending)finish();return;}
      const groups=[workerReceipt,supervisorReceipt].filter(Boolean);
      // An unregistered child may not have been inspected yet, but must still
      // be killed/reaped before an empty allocation can be removed. No writes
      // were released; preserve uncertainty rather than fabricate identity.
      if((worker&&!workerReceipt)||(supervisor&&!supervisorReceipt)||groups.length===0){
        Promise.all([worker,supervisor].filter(Boolean).map(child=>{
          if(child===worker?workerClose:supervisorClose)return Promise.resolve();
          return new Promise(resolve=>child.once('close',resolve));
        })).then(()=>removeEmptyAllocation(scratch)).then(()=>finish(),()=>{reason='cleanup-failed';finish();});return;
      }
      try{
        janitor=spawn(process.execPath,[janitorPath],{detached:false,env:environment,stdio:['pipe','pipe','pipe']});
        let output='',errorBytes=0;
        janitor.stdout.on('data',chunk=>{output+=chunk.toString('ascii');if(output.length>6){reason='cleanup-failed';janitor.kill('SIGKILL');}});
        janitor.stderr.on('data',chunk=>{errorBytes+=chunk.length;if(errorBytes){reason='cleanup-failed';janitor.kill('SIGKILL');}});
        for(const stream of [janitor.stdin,janitor.stdout,janitor.stderr])stream.on('error',()=>{reason='cleanup-failed';});
        janitor.on('error',()=>{reason='cleanup-failed';finish();});
        janitor.on('close',(code,sig)=>{if(code!==0||sig||output!=='CLEAN\n'||errorBytes)reason='cleanup-failed';finish();});
        janitor.stdin.end(JSON.stringify({scratch,groups}));
      }catch{reason='cleanup-failed';finish();}
    }
    function stop(cause){
      if(settled||stopping)return;stopping=true;reason??=cause;clearTimeout(watchdog);
      terminalPhase=phases?.freeze();
      signalGroup(supervisor,'SIGTERM');
      killTimer=setTimeout(fallback,100);
      cleanupTimer=setTimeout(()=>{
        signalGroup(worker,'SIGKILL');signalGroup(supervisor,'SIGKILL');janitor?.kill('SIGKILL');
        reason='cleanup-timeout';finish();
      },500);
    }
    function abort(){stop('cancelled');}
    function send(child,message){try{child.send(message,error=>{if(error)stop('worker-failed');});}catch{stop('worker-failed');}}
    function prepare(){
      if(stopping||!workerReady||!supervisorReady||prepared)return;prepared=true;
      const remaining=Math.floor(timeoutMs-(performance.now()-started));if(remaining<1){stop('timeout');return;}
      send(supervisor,{type:'prepare',worker:workerReceipt,scratch,timeoutMs:remaining});
    }
    async function success(){
      if(settled||stopping||!workerClose||!supervisorClose||!candidate||!completion)return;
      try{
        if(completion.bytes!==bytes||completion.digest!==createHash('sha256').update(candidate).digest('hex'))throw Error();
        try{await fs.lstat(scratch.path);throw Error();}catch(error){if(error.code!=='ENOENT')throw error;}
        if(stopping||settled)return;
        const result=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(candidate));
        if(!result||Object.keys(result).length!==2||result.ok!==true||!Object.hasOwn(result,'value'))throw Error();
        finish(Object.freeze({ok:true,value:result.value}));
      }catch{stop('worker-failed');}
    }
    watchdog=setTimeout(()=>stop('timeout'),timeoutMs);signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted){abort();return;}
    allocatePrivateSourceScratch().then(receipt=>{
      allocationPending=false;scratch=receipt;
      if(stopping||settled){
        // Allocation can finish after timeout. It remains empty because no
        // child was released; remove that exact empty creator allocation only.
        removeEmptyAllocation(receipt).then(()=>{if(!settled)finish();},()=>{
          reason='cleanup-failed';if(!settled)finish();
        });return;
      }
      phases?.mark('allocation-ready');
      try{
        worker=fork(workerURL,[String(process.pid)],{detached:true,execArgv:[],env:environment,stdio:['ignore','pipe','pipe','pipe','ipc']});
        worker.on('message',message=>{
          if(!workerReady&&message?.type==='ready'&&Object.keys(message).length===1){
            try{workerReceipt=registerCreatedSourceGroup(worker);workerReady=true;prepare();}catch{stop('worker-failed');}
          }else if(registered&&!taskComplete&&message?.type==='task-complete'&&Object.keys(message).length===1){
            taskComplete=true;send(supervisor,{type:'task-complete'});
          }else if(registered&&message?.type==='task-failed'&&Object.keys(message).length===1){
            stop('worker-failed');
          }else stop('unexpected-ipc');
        });
        worker.stdout.on('data',chunk=>{
          logs+=chunk.length;
          if(logs>65536)stop('output-bound');
          else if(!stopping&&!settled)phases?.accept(chunk);
        });
        worker.stderr.on('data',chunk=>{errors+=chunk.length;if(errors>65536)stop('output-bound');});
        worker.stdio[3].on('data',chunk=>{bytes+=chunk.length;if(bytes>65536){chunks=[];stop('output-bound');}else chunks.push(chunk);});
        for(const stream of [worker.stdout,worker.stderr,worker.stdio[3]])stream.on('error',()=>stop('worker-failed'));
        worker.on('error',()=>stop('spawn-failed'));
        worker.on('exit',(code,sig)=>{
          workerExit=true;if(stopping)return;
          if(code!==null||sig!=='SIGKILL'||!registered||!taskComplete){stop('worker-failed');return;}
        });
        worker.on('close',()=>{
          workerClose=true;if(stopping)return;if(!workerExit||bytes>65536){stop('worker-failed');return;}
          candidate=Buffer.concat(chunks,bytes);chunks=[];
          send(supervisor,{type:'candidate',bytes,digest:createHash('sha256').update(candidate).digest('hex')});success();
        });
        supervisor=fork(supervisorURL,[String(process.pid)],{detached:true,execArgv:[],env:environment,stdio:['ignore','pipe','pipe','ipc']});
        supervisor.on('message',message=>{
          if(stopping)return;
          if(!supervisorReady&&message?.type==='ready'&&Object.keys(message).length===1){
            try{supervisorReceipt=registerCreatedSourceGroup(supervisor);supervisorReady=true;prepare();}catch{stop('worker-failed');}
          }else if(prepared&&!registered&&message?.type==='prepared'&&Object.keys(message).length===1){
            // No independent creator deletion occurs between grant and ACK.
            send(supervisor,{type:'grant'});
          }else if(prepared&&!registered&&message?.type==='registered'&&Object.keys(message).length===1){
            registered=true;phases?.mark('task-released');send(worker,{type:'release',module:module.href,serialized,scratch});
          }else if(registered&&!completion&&message?.type==='complete'&&Object.keys(message).length===3
            &&Number.isInteger(message.bytes)&&message.bytes>=0&&message.bytes<=65536&&typeof message.digest==='string'
            &&/^[a-f0-9]{64}$/.test(message.digest)){
            completion=message;success();
          }else stop('unexpected-ipc');
        });
        for(const stream of [supervisor.stdout,supervisor.stderr]){
          stream.on('data',chunk=>{supervisorLogs+=chunk.length;if(supervisorLogs)stop('worker-failed');});
          stream.on('error',()=>stop('worker-failed'));
        }
        supervisor.on('error',()=>stop('spawn-failed'));
        supervisor.on('exit',(code,sig)=>{if(!stopping&&(code!==0||sig||!completion))stop('worker-failed');});
        supervisor.on('close',()=>{supervisorClose=true;success();});
      }catch{stop('spawn-failed');}
    },()=>{allocationPending=false;if(stopping)finish();else stop('scratch-failed');});
  });
}
