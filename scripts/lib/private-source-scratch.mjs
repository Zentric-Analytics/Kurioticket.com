import {promises as fs,lstatSync,opendirSync,realpathSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {verifyPrivateGitContextLayout} from './private-git-context.mjs';

const prefix='/tmp/kt-source-task-';
function reject(){throw new Error('SOURCE_SCRATCH_REJECTED');}
function valid(receipt){
  return process.platform==='linux'&&typeof process.getuid==='function'&&receipt&&typeof receipt.path==='string'
    &&/^\/tmp\/kt-source-task-[A-Za-z0-9]{6}$/.test(receipt.path)&&['dev','ino','uid'].every(key=>
      typeof receipt[key]==='string'&&/^[0-9]{1,20}$/.test(receipt[key]))&&receipt.uid===String(process.getuid());
}
function matches(stat,receipt){
  return stat.isDirectory()&&stat.dev===BigInt(receipt.dev)&&stat.ino===BigInt(receipt.ino)
    &&stat.uid===BigInt(receipt.uid)&&(stat.mode&0o777n)===0o700n;
}

/**
 * Creator-only allocation. The two-group actor must include this asynchronous
 * setup in its work deadline and forbid task release until ownership ack.
 * A creator loss during allocation can leave an EMPTY directory, not source
 * bytes. Receipts are internal capabilities, never accepted from CLI/task input.
 */
export async function allocatePrivateSourceScratch(){
  try{
    if(process.platform!=='linux'||typeof process.getuid!=='function')reject();
    const parent=await fs.lstat('/tmp',{bigint:true});
    if(!parent.isDirectory()||![0n,BigInt(process.getuid())].includes(parent.uid)
      ||((parent.mode&0o022n)&&!(parent.mode&0o1000n)))reject();
    const path=await fs.mkdtemp(prefix),stat=await fs.lstat(path,{bigint:true});
    const receipt=Object.freeze({path,dev:String(stat.dev),ino:String(stat.ino),uid:String(stat.uid)});
    if(!valid(receipt)||!matches(stat,receipt)||await fs.realpath(path)!==path)reject();
    return receipt;
  }catch{reject();}
}

/** Identity check only. Actual creation/cleanup authority comes from the actor. */
export function verifyPrivateSourceScratch(receipt,absentAllowed=false){
  try{
    if(!valid(receipt)||typeof absentAllowed!=='boolean')reject();
    let stat;
    try{stat=lstatSync(receipt.path,{bigint:true});}
    catch(error){if(absentAllowed&&error.code==='ENOENT')return false;throw error;}
    if(!matches(stat,receipt)||realpathSync(receipt.path)!==receipt.path)reject();return true;
  }catch{reject();}
}

/**
 * Bounded layout inspection, NOT writer liveness or cleanup ownership proof.
 * Only an empty root or one partial/complete known context is supported.
 */
export function verifyPrivateSourceScratchLayout(receipt){
  let iterator;
  try{
    verifyPrivateSourceScratch(receipt);iterator=opendirSync(receipt.path);
    let entry,count=0;
    while((entry=iterator.readSync())!==null){
      if(++count>1||!/^context-[A-Za-z0-9]{6}$/.test(entry.name))reject();
      const path=join(receipt.path,entry.name),stat=lstatSync(path,{bigint:true});
      if(!stat.isDirectory()||stat.uid!==BigInt(process.getuid())||(stat.mode&0o777n)!==0o700n)reject();
      verifyPrivateGitContextLayout(path,false);
    }
    verifyPrivateSourceScratch(receipt);
  }catch{reject();}
  finally{if(iterator){try{iterator.closeSync();}catch{reject();}}}
}

/**
 * Internal deletion primitive. Actor MUST first establish exclusive cleanup
 * ownership and no remaining live writers. This function cannot infer either
 * from a receipt, a boolean or filesystem metadata. Never expose as a command.
 */
export function removePrivateSourceScratch(receipt){
  try{
    if(!verifyPrivateSourceScratch(receipt,true))return;
    verifyPrivateSourceScratchLayout(receipt);verifyPrivateSourceScratch(receipt);
    rmSync(receipt.path,{recursive:true});
    if(verifyPrivateSourceScratch(receipt,true))reject();
  }catch{reject();}
}
