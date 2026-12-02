import {writeSync,closeSync} from 'node:fs';
import {verifyPrivateSourceScratch} from './private-source-scratch.mjs';

// Non-detached task child. Its responsive parent retains the registered group
// identity even if this code blocks, crashes or leaves inherited helper pipes.
let released=false;
function fail(){process.exit(1);}
process.on('uncaughtException',fail);process.on('unhandledRejection',fail);process.on('disconnect',fail);
setInterval(()=>{},1000);
process.on('message',async message=>{
  try{
    if(released||!process.connected||process.ppid!==Number(process.argv[2])||!message||message.type!=='release'
      ||Object.keys(message).length!==4||typeof message.module!=='string'||typeof message.serialized!=='string'
      ||Buffer.byteLength(message.serialized)>65536||!message.serialized.isWellFormed())throw Error();
    released=true;const taskModule=new URL(message.module);
    if(taskModule.protocol!=='file:'||taskModule.search||taskModule.hash||taskModule.href.length>4096)throw Error();
    verifyPrivateSourceScratch(message.scratch);
    const input=JSON.parse(message.serialized),task=await import(taskModule.href);
    if(typeof task.default!=='function')throw Error();
    const value=await task.default(input,Object.freeze({scratch:Object.freeze(message.scratch)}));
    const serialized=JSON.stringify({ok:true,value});
    if(typeof serialized!=='string'||serialized.length>65536)throw Error();
    const result=Buffer.from(serialized);if(result.length>65536)throw Error();
    let offset=0;while(offset<result.length){const count=writeSync(3,result,offset,result.length-offset);if(!count)throw Error();offset+=count;}
    closeSync(3);process.exit(0);
  }catch{fail();}
});
