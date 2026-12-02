import {sourceGroupHasNoLiveWriters} from './private-source-process.mjs';
import {removePrivateSourceScratch} from './private-source-scratch.mjs';

// Internal non-detached janitor. Only the actor's established cleanup owner
// may launch this worker after signalling its creator-tracked groups. Receipt
// data is not deletion authority on its own. The responsive launcher must kill
// this worker on its cleanup deadline; this file never launches descendants.
let bytes=0,chunks=[];
function fail(){process.exit(1);}
process.on('uncaughtException',fail);process.on('unhandledRejection',fail);
process.stdin.on('error',fail);
process.stdin.on('data',chunk=>{bytes+=chunk.length;if(bytes>4096)fail();else chunks.push(chunk);});
process.stdin.once('end',async()=>{
  try{
    const input=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Buffer.concat(chunks,bytes)));
    chunks=[];
    if(!input||Object.keys(input).length!==2||!Array.isArray(input.groups)||input.groups.length<1||input.groups.length>2)fail();
    const deadline=performance.now()+250;
    while(!input.groups.every(sourceGroupHasNoLiveWriters)){
      if(performance.now()>=deadline)fail();await new Promise(resolve=>setTimeout(resolve,5));
    }
    removePrivateSourceScratch(input.scratch);
    process.stdout.write('CLEAN\n',()=>process.exit(0));
  }catch{fail();}
});
