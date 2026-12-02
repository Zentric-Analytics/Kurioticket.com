import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,symlinkSync,chmodSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {verifyPrivateGitExecutableSelection as verify} from './lib/private-git-executable-selection.mjs';

const linux=process.platform==='linux';
function fixture(run){
  const root=mkdtempSync('/tmp/kt-git-selection-'),first=join(root,'first'),second=join(root,'second'),binary=join(root,'reviewed-git');
  mkdirSync(first);mkdirSync(second);writeFileSync(binary,'synthetic, never executed',{mode:0o700});symlinkSync(binary,join(second,'git'));
  try{run({root,first,second,binary,env:{PATH:first+':'+second}});}finally{rmSync(root,{recursive:true,force:true});}
}
test('first executable Git resolves through a symlink to the reviewed canonical binary',{skip:!linux},()=>fixture(({binary,env})=>{
  assert.equal(verify(binary,env),true); // Selection only; synthetic bytes are not attested or executed.
}));
test('earlier executable appearance invalidates a previously supported selection',{skip:!linux},()=>fixture(({first,binary,env})=>{
  assert.equal(verify(binary,env),true);writeFileSync(join(first,'git'),'different synthetic executable',{mode:0o700});
  assert.throws(()=>verify(binary,env),/SOURCE_GIT_EXECUTABLE_SELECTION_UNSUPPORTED/);
}));
test('non-executable entries and directories do not preempt the effective executable',{skip:!linux},()=>fixture(({first,binary,env})=>{
  writeFileSync(join(first,'git'),'synthetic',{mode:0o600});assert.equal(verify(binary,env),true);
  rmSync(join(first,'git'));mkdirSync(join(first,'git'));assert.equal(verify(binary,env),true);
  rmSync(join(first,'git'),{recursive:true});writeFileSync(join(first,'git'),'synthetic',{mode:0o700});chmodSync(join(first,'git'),0o700);
  assert.throws(()=>verify(binary,env),/SOURCE_GIT_EXECUTABLE_SELECTION_UNSUPPORTED/);
}));
test('missing, empty, relative and dot-component PATH selections reject without normalization',{skip:!linux},()=>fixture(({root,binary,env})=>{
  for(const PATH of [undefined,'',':'+env.PATH,'relative:'+env.PATH,root+'/first/../second',Array(129).fill(root).join(':'),
    env.PATH+':',env.PATH+':relative',env.PATH+':'+root+'/first/../second'])
    assert.throws(()=>verify(binary,{PATH}),/SOURCE_GIT_EXECUTABLE_SELECTION_UNSUPPORTED/);
}));
test('differing real and effective credentials reject before assuming access matches execution',{skip:!linux},()=>fixture(({binary,env})=>{
  for(const [method,value]of [['geteuid',process.getuid()+1],['getegid',process.getgid()+1]]){
    const patched=mock.method(process,method,()=>value);
    try{assert.throws(()=>verify(binary,env),/SOURCE_GIT_EXECUTABLE_SELECTION_UNSUPPORTED/);}
    finally{patched.mock.restore();}
  }
}));
