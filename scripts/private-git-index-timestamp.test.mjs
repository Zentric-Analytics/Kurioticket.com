import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,openSync,writeSync,fstatSync,closeSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {conservativeGitIndexTimestamp,stampPrivateGitIndex} from './lib/private-git-index-timestamp.mjs';

test('keeps positive integral-second thresholds at or before captured nanoseconds',()=>{
 for(const source of [1_000_000_000n,1_000_000_001n,1_999_999_999n,1_796_200_713_801_984_236n,4_294_967_295_999_999_999n]){
  const target=conservativeGitIndexTimestamp(source);
  assert.ok(target<=source&&target>=1_000_000_000n);
  assert.equal(target%1_000_000_000n,0n);assert.ok(source-target<1_000_000_000n);
 }
});
test('rejects zero-second disabling timestamps and unsupported numeric representations',()=>{
 for(const source of [0n,-1n,999_999_999n,4_294_967_296_000_000_000n,1_796_200_713_801_984_236,NaN,'1796200713801984236',null])
  assert.throws(()=>conservativeGitIndexTimestamp(source),{message:'SOURCE_INDEX_TIMESTAMP_UNSUPPORTED'});
});
test('preserves every original racy predicate at boundary points for both Git build modes',()=>{
 function racy(index,file,nsec){const second=index/1_000_000_000n,fileSecond=file/1_000_000_000n;
  return second!==0n&&(nsec?(second<fileSecond||(second===fileSecond&&index%1_000_000_000n<=file%1_000_000_000n)):second<=fileSecond);}
 for(const source of [1_000_000_001n,1_999_999_999n,1_796_200_713_801_984_236n,4_294_967_295_999_999_999n])
  for(const file of [source-1n,source,source+1n,source/1_000_000_000n*1_000_000_000n])for(const nsec of [false,true])
   if(racy(source,file,nsec))assert.equal(racy(conservativeGitIndexTimestamp(source),file,nsec),true);
});
test('fractional boundary can deliberately add a content check rather than claim exact equivalence',()=>{
 const second=1_796_200_713_000_000_000n,source=second+750_000_000n,file=second+250_000_000n;
 // Independent Git USE_NSEC comparison: original index is later than the file;
 // conservative index is earlier, so a previously trusted stat requires content.
 assert.equal(source<=file,false);assert.equal(conservativeGitIndexTimestamp(source)<=file,true);
});
test('real Node filesystem timestamp readback uses an owned fixture FD',()=>{
 const directory=mkdtempSync(join(tmpdir(),'kt-index-time-')),fd=openSync(join(directory,'private-index'),'wx+',0o600);
 try{writeSync(fd,Buffer.from('synthetic-index-only'));const before=fstatSync(fd,{bigint:true});
  const result=stampPrivateGitIndex(fd,1_796_200_713_801_984_236n);const after=fstatSync(fd,{bigint:true});
  assert.equal(after.mtimeNs,1_796_200_713_000_000_000n);assert.equal(before.ino,after.ino);assert.equal(before.size,after.size);
  assert.equal(result.conservative,true);
 }finally{closeSync(fd);}
});
function fake(changes={}){
 let reads=0,writes=0;
 return {get writes(){return writes;},io:{fstatSync(){reads++;return{isFile:()=>changes.regular!==false,nlink:changes.nlink??1n,
  dev:1n,ino:reads>1&&changes.replaced?2n:1n,size:8n,mtimeNs:reads>1?(changes.readback??1_796_200_713_000_000_000n):1n};},
  futimesSync(fd,a,m){writes++;assert.equal(fd,22);assert.equal(a,1796200713);assert.equal(m,1796200713);if(changes.throw)throw Error('synthetic-private-path-marker');}}};
}
test('readback precision loss or descriptor replacement fails closed',()=>{
 for(const changes of [{readback:1_796_200_713_000_000_001n},{replaced:true}]){
  const f=fake(changes);assert.throws(()=>stampPrivateGitIndex(22,1_796_200_713_801_984_236n,f.io),{message:'PRIVATE_INDEX_TIMESTAMP_REJECTED'});assert.equal(f.writes,1);
 }
});
test('nonregular or multiply linked FD is rejected before stamping',()=>{
 for(const changes of [{regular:false},{nlink:2n}]){const f=fake(changes);
  assert.throws(()=>stampPrivateGitIndex(22,1_796_200_713_801_984_236n,f.io),/PRIVATE_INDEX_TIMESTAMP_REJECTED/);assert.equal(f.writes,0);}
});
test('zero-second source rejection performs no filesystem write',()=>{
 const f=fake();assert.throws(()=>stampPrivateGitIndex(22,999_999_999n,f.io),/SOURCE_INDEX_TIMESTAMP_UNSUPPORTED/);assert.equal(f.writes,0);
});
test('filesystem errors return only a fixed diagnostic code',()=>{
 const f=fake({throw:true});assert.throws(()=>stampPrivateGitIndex(22,1_796_200_713_801_984_236n,f.io),error=>
  error.message==='PRIVATE_INDEX_TIMESTAMP_REJECTED'&&!JSON.stringify(error).includes('synthetic-private-path-marker'));
});
