import {fork} from 'node:child_process';
import {observeSourceProcess} from './private-source-process.mjs';
import {verifyPrivateSourceScratch} from './private-source-scratch.mjs';

// Creator-spawned detached group, held before import/input/source writes until
// the other creator-spawned supervisor owns cleanup and acknowledges release.
let owned=false,released=false;
function stop(){if(owned){try{process.kill(-process.pid,'SIGKILL');}catch{}}process.exit(1);}
process.on('disconnect',stop);process.on('SIGTERM',stop);process.on('SIGINT',stop);
process.on('uncaughtException',stop);process.on('unhandledRejection',stop);
try{
  const creator=Number(process.argv[2]),self=observeSourceProcess(process.pid);
  if(!process.connected||creator<=1||process.ppid!==creator||!self||self.ppid!==creator
    ||self.group!==process.pid||self.session!==process.pid)throw Error();
  owned=true;
  setInterval(()=>{if(process.ppid!==creator||!process.connected)stop();},25);
  setTimeout(stop,2500);
  process.on('message',message=>{
    try{
      if(released||!message||Object.keys(message).length!==4||message.type!=='release'
        ||typeof message.module!=='string'||typeof message.serialized!=='string'
        ||Buffer.byteLength(message.serialized)>65536||!message.serialized.isWellFormed())throw Error();
      released=true;
      const taskModule=new URL(message.module);
      if(taskModule.protocol!=='file:'||taskModule.search||taskModule.hash||process.ppid!==creator||!process.connected)throw Error();
      verifyPrivateSourceScratch(message.scratch);
      // Task code never executes in this responsive, retained group leader.
      // A crashing task cannot strand helpers behind an absent leader.
      const task=fork(new URL('./private-source-artifact-executor.mjs',import.meta.url),[String(process.pid)],
        {detached:false,execArgv:[],env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},stdio:['ignore',1,2,3,'ipc']});
      let reported=false;
      function report(ok){if(reported)return;reported=true;try{process.send({type:ok?'task-complete':'task-failed'});}catch{stop();}}
      task.on('error',()=>report(false));
      task.on('exit',(code,signal)=>report(code===0&&!signal));
      task.send(message,error=>{if(error)report(false);});
    }catch{stop();}
  });
  process.send({type:'ready'});
}catch{stop();}
