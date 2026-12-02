import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,lstatSync,readFileSync,symlinkSync,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {allocatePrivateSourceScratch as allocate,verifyPrivateSourceScratch as verify,
  verifyPrivateSourceScratchLayout as inspect,removePrivateSourceScratch as remove} from './lib/private-source-scratch.mjs';

const linux=process.platform==='linux';
function ownedEmergencyRemove(receipt){
  try{const stat=lstatSync(receipt.path,{bigint:true});assert.equal(String(stat.dev),receipt.dev);assert.equal(String(stat.ino),receipt.ino);
    assert.ok(/^\/tmp\/kt-source-task-[A-Za-z0-9]{6}$/.test(receipt.path));rmSync(receipt.path,{recursive:true});}
  catch(error){if(error.code!=='ENOENT')throw error;}
}
test('creator allocation produces a private identity-bound empty scratch root',{skip:!linux},async()=>{
  const receipt=await allocate();try{
    assert.equal(verify(receipt),true);inspect(receipt);assert.ok(Object.isFrozen(receipt));
    remove(receipt);assert.equal(verify(receipt,true),false);remove(receipt);
  }finally{ownedEmergencyRemove(receipt);}
});
test('known partial context layout can be removed after caller-established writer termination',{skip:!linux},async()=>{
  const receipt=await allocate();try{
    const context=mkdtempSync(join(receipt.path,'context-'));mkdirSync(join(context,'objects'),{mode:0o700});mkdirSync(join(context,'objects','info'),{mode:0o700});
    writeFileSync(join(context,'index'),Buffer.from('partial synthetic'),{mode:0o600});inspect(receipt);remove(receipt);assert.equal(verify(receipt,true),false);
  }finally{ownedEmergencyRemove(receipt);}
});
test('unexpected contents are preserved and deletion fails closed',{skip:!linux},async()=>{
  const receipt=await allocate();try{
    writeFileSync(join(receipt.path,'unexpected'),'synthetic-private-marker');
    assert.throws(()=>remove(receipt),/SOURCE_SCRATCH_REJECTED/);assert.equal(readFileSync(join(receipt.path,'unexpected'),'utf8'),'synthetic-private-marker');
  }finally{ownedEmergencyRemove(receipt);}
});
test('context symlink and oversized known files do not acquire cleanup authority',{skip:!linux},async()=>{
  const receipt=await allocate();try{
    symlinkSync('/tmp',join(receipt.path,'context-ABCDEF'));assert.throws(()=>remove(receipt),/SOURCE_SCRATCH_REJECTED/);
    rmSync(join(receipt.path,'context-ABCDEF'));mkdirSync(join(receipt.path,'context-ABCDEF'),{mode:0o700});
    writeFileSync(join(receipt.path,'context-ABCDEF','index.lock'),'nonempty',{mode:0o600});
    assert.throws(()=>remove(receipt),/SOURCE_SCRATCH_REJECTED/);
  }finally{ownedEmergencyRemove(receipt);}
});
test('path replacement rejects stale root identity without removing either directory',{skip:!linux},async()=>{
  const receipt=await allocate(),moved=receipt.path+'-preserved';
  try{
    renameSync(receipt.path,moved);mkdirSync(receipt.path,{mode:0o700});
    assert.throws(()=>remove(receipt),/SOURCE_SCRATCH_REJECTED/);assert.ok(lstatSync(moved).isDirectory());
  }finally{
    const replacement=lstatSync(receipt.path);assert.ok(replacement.isDirectory());rmSync(receipt.path,{recursive:true});
    const stat=lstatSync(moved,{bigint:true});assert.equal(String(stat.dev),receipt.dev);assert.equal(String(stat.ino),receipt.ino);
    assert.ok(moved===receipt.path+'-preserved');rmSync(moved,{recursive:true});
  }
});
test('arbitrary paths or forged identity fields never authorize removal',{skip:!linux},async()=>{
  const receipt=await allocate();try{
    for(const invalid of [{...receipt,path:'/tmp'},{...receipt,path:receipt.path+'/..'},{...receipt,ino:'0'},null])
      assert.throws(()=>remove(invalid),/SOURCE_SCRATCH_REJECTED/);
    assert.equal(verify(receipt),true);
  }finally{ownedEmergencyRemove(receipt);}
});
