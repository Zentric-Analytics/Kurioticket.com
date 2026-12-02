import {fstatSync,futimesSync} from 'node:fs';

const billion=1_000_000_000n;
function reject(code){const error=new Error(code);error.code=code;throw error;}

/**
 * Conservative Git racy-stat threshold, not a source validator. Git2.39.5
 * disables its racy predicate when index.timestamp.sec is zero. Keep a positive
 * supported32-bit second and never move the timestamp later than the snapshot.
 */
export function conservativeGitIndexTimestamp(sourceNs){
 if(typeof sourceNs!=='bigint'||sourceNs<billion||sourceNs>0xffff_ffffn*billion+999_999_999n)
  reject('SOURCE_INDEX_TIMESTAMP_UNSUPPORTED');
 return sourceNs/billion*billion;
}

/**
 * Timestamp primitive only. The caller must supply an already opened,
 * exclusively owned PRIVATE index FD, never the application index. Ownership,
 * coherent source snapshots, directory confinement and total deadlines belong
 * to the future guard adapter; this helper makes no such attestation.
 */
export function stampPrivateGitIndex(fd,sourceNs,io={fstatSync,futimesSync}){
 const targetNs=conservativeGitIndexTimestamp(sourceNs);
 if(!Number.isSafeInteger(fd)||fd<0)reject('PRIVATE_INDEX_TIMESTAMP_REJECTED');
 try{
  const before=io.fstatSync(fd,{bigint:true});
  if(!before.isFile()||before.nlink!==1n)throw Error('Unsupported private FD');
  const seconds=Number(targetNs/billion);
  io.futimesSync(fd,seconds,seconds);
  const after=io.fstatSync(fd,{bigint:true});
  if(!after.isFile()||after.nlink!==1n||before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size
   ||after.mtimeNs!==targetNs||after.mtimeNs>sourceNs||after.mtimeNs/billion===0n)throw Error('Timestamp readback rejected');
  return Object.freeze({sourceNs,targetNs,readbackNs:after.mtimeNs,conservative:targetNs!==sourceNs});
 }catch{reject('PRIVATE_INDEX_TIMESTAMP_REJECTED');}
}
