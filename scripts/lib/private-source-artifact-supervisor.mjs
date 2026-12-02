import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {observeSourceProcess,signalRegisteredSourceGroup} from './private-source-process.mjs';
import {verifyPrivateSourceScratch} from './private-source-scratch.mjs';

// Separate creator-owned group; survives task-group termination. It never
// deletes while task writers live, and it is the sole owner after grant.
let selfOwned=false,prepared=false,granted=false,stopping=false,clean=false,candidate;
let registration,janitor,workTimer,cleanupTimer,workerExited=false;
function signalWorker(signal){
  if(!registration)return;
  signalRegisteredSourceGroup(registration.worker,signal);
}
function exitFailed(){
  try{process.send?.({type:'failed'});}catch{}
  if(selfOwned){try{process.kill(-process.pid,'SIGKILL');}catch{}}process.exit(1);
}
function finish(){
  if(!clean||!candidate||stopping)return;
  try{process.send({type:'complete',...candidate},error=>process.exit(error?1:0));}catch{exitFailed();}
}
function cleanup(failed){
  if(stopping)return;stopping=true;clearTimeout(workTimer);
  try{signalWorker('SIGKILL');}catch{exitFailed();return;}
  // A supervisor without grant has no deletion authority. Creator fallback
  // waits for this group to exit before taking cleanup ownership.
  if(!granted)process.exit(1);
  cleanupTimer=setTimeout(()=>{
    // Kill our verified group, including a blocked non-detached janitor.
    if(selfOwned){try{process.kill(-process.pid,'SIGKILL');}catch{}}process.exit(1);
  },500);
  setTimeout(()=>{
    try{
      janitor=spawn(process.execPath,[fileURLToPath(new URL('./private-source-cleanup-worker.mjs',import.meta.url))],
        {detached:false,env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},stdio:['pipe','pipe','pipe']});
      let output='',errorBytes=0;
      janitor.stdout.on('data',chunk=>{output+=chunk.toString('ascii');if(output.length>6)exitFailed();});
      janitor.stderr.on('data',chunk=>{errorBytes+=chunk.length;if(errorBytes)exitFailed();});
      for(const stream of [janitor.stdin,janitor.stdout,janitor.stderr])stream.on('error',exitFailed);
      janitor.on('error',exitFailed);
      janitor.on('close',(code,signal)=>{
        clearTimeout(cleanupTimer);if(code!==0||signal||output!=='CLEAN\n'||errorBytes){exitFailed();return;}
        if(failed||!process.connected){process.exit(1);return;}
        clean=true;stopping=false;finish();
      });
      janitor.stdin.end(JSON.stringify({scratch:registration.scratch,groups:[registration.worker]}));
    }catch{exitFailed();}
  },100);
}
process.on('disconnect',()=>cleanup(true));process.on('SIGTERM',()=>cleanup(true));process.on('SIGINT',()=>cleanup(true));
process.on('uncaughtException',()=>cleanup(true));process.on('unhandledRejection',()=>cleanup(true));
try{
  const creator=Number(process.argv[2]),self=observeSourceProcess(process.pid);
  if(!process.connected||creator<=1||process.ppid!==creator||!self||self.group!==process.pid||self.session!==process.pid)throw Error();
  selfOwned=true;
  setInterval(()=>{if(process.ppid!==creator||!process.connected)cleanup(true);},25);
  process.on('message',message=>{
    try{
      if(message?.type==='prepare'&&!prepared&&!granted&&Object.keys(message).length===4){
        const {worker,scratch,timeoutMs}=message,observed=observeSourceProcess(worker?.pid);
        if(!observed||observed.ppid!==creator||observed.start!==worker.start||observed.group!==worker.pid
          ||observed.session!==worker.pid||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>2000)throw Error();
        verifyPrivateSourceScratch(scratch);registration={worker,scratch};prepared=true;
        workTimer=setTimeout(()=>cleanup(true),timeoutMs);process.send({type:'prepared'});
      }else if(message?.type==='grant'&&prepared&&!granted&&Object.keys(message).length===1){
        granted=true;process.send({type:'registered'});
      }else if(message?.type==='task-complete'&&granted&&!workerExited&&Object.keys(message).length===1){
        const observed=observeSourceProcess(registration.worker.pid);
        if(!observed||observed.start!==registration.worker.start||observed.group!==registration.worker.pid
          ||observed.session!==registration.worker.pid||['Z','X','x'].includes(observed.state))throw Error();
        workerExited=true;cleanup(false);
      }else if(message?.type==='candidate'&&granted&&workerExited&&!candidate&&Object.keys(message).length===3
        &&Number.isInteger(message.bytes)&&message.bytes>=0&&message.bytes<=65536
        &&typeof message.digest==='string'&&/^[a-f0-9]{64}$/.test(message.digest)){
        candidate={bytes:message.bytes,digest:message.digest};if(clean)finish();else cleanup(false);
      }else throw Error();
    }catch{cleanup(true);}
  });
  process.send({type:'ready'});
}catch{cleanup(true);}
