import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import fs,{mkdtempSync,mkdirSync,writeFileSync,readFileSync,lstatSync,readdirSync,existsSync,rmSync,chmodSync,utimesSync,symlinkSync,linkSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {inspectPrivateGitShallow,privateGitShallowMaximumBytes} from './lib/private-git-shallow.mjs';
import {capturePrivateGitMetadata,withPrivateGitMetadata} from './lib/private-git-metadata.mjs';
import {withPrivateGitContext} from './lib/private-git-context.mjs';
import {createPrivateGitSourceGuard} from './lib/private-git-source-guard.mjs';
import {runPrivateSourceArtifactTask} from './lib/private-source-artifact-task.mjs';
import {allocatePrivateSourceScratch,removePrivateSourceScratch} from './lib/private-source-scratch.mjs';
import privateGitSourceTask from './lib/private-git-source-task.mjs';

const enabled=process.platform==='linux'&&!!process.env.KT_INDEX_TEST_GIT_SHA256;
const oid=n=>n.toString(16).padStart(40,'0');
test('shallow format is a bounded nonempty unique nonzero SHA-1/LF subset',()=>{
  const maximum=Buffer.from(Array.from({length:1024},(_,i)=>oid(i+1)+'\n').join(''));
  assert.equal(maximum.length,privateGitShallowMaximumBytes);assert.equal(inspectPrivateGitShallow(maximum).records,1024);
  for(const value of [null,new Uint8Array(41),Buffer.alloc(0),Buffer.from('0'.repeat(40)+'\n'),
    Buffer.from(oid(1)+'\r\n'),Buffer.from(oid(1)),Buffer.from(oid(1)+'\n'+oid(1)+'\n'),
    Buffer.from('A'.repeat(40)+'\n'),Buffer.from(oid(1)+'x'),Buffer.from(oid(1)+'\n\n'),
    Buffer.concat([maximum,Buffer.from(oid(1025)+'\n')])])assert.throws(()=>inspectPrivateGitShallow(value),/SOURCE_GIT_SHALLOW_UNSUPPORTED/);
});

async function fixture(run){
  const root=mkdtempSync('/tmp/kt-render-layout-'),origin=join(root,'origin'),repo=join(root,'shallow');mkdirSync(origin);
  let scratch;
  const env={PATH:dirname(process.env.KT_INDEX_TEST_GIT)+':/usr/bin:/bin',HOME:root,LANG:'C',LC_ALL:'C',
    GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_ATTR_NOSYSTEM:'1',GIT_EXEC_PATH:process.env.GIT_EXEC_PATH};
  const git=(args,cwd=repo)=>execFileSync(process.env.KT_INDEX_TEST_GIT,args,{cwd,env,timeout:2000,maxBuffer:65536,stdio:['ignore','pipe','pipe']});
  const commit=()=>{git(['add','--all'],origin);git(['-c','user.name=Synthetic','-c','user.email=fixture@example.invalid','commit','-qm','fixture'],origin);};
  try{
    git(['init','-q'],origin);writeFileSync(join(origin,'sample'),'alpha\n');commit();const parent=git(['rev-parse','HEAD'],origin).toString().trim();
    writeFileSync(join(origin,'sample'),'bravo\n');commit();
    // Both transport endpoints use the exact reviewed executable. The tiny
    // owned fixture helper only supplies its builtin upload-pack subcommand.
    const upload=join(root,'upload-pack');const quote=value=>"'"+value.replaceAll("'","'\\''")+"'";
    writeFileSync(upload,'#!/bin/sh\nexec '+quote(process.env.KT_INDEX_TEST_GIT)+' upload-pack "$@"\n',{mode:0o700});
    git(['clone','-q','--depth=1','--no-local','--upload-pack='+upload,pathToFileURL(origin).href,repo],origin);
    assert.equal(git(['rev-parse','--is-shallow-repository']).toString().trim(),'true');
    assert.throws(()=>git(['cat-file','-e',parent]));assert.equal(existsSync(join(repo,'.git','objects',parent.slice(0,2),parent.slice(2))),false);
    const head=git(['rev-parse','HEAD']).toString().trim(),tree=git(['rev-parse','HEAD^{tree}']).toString().trim();
    const policy={executable:process.env.KT_INDEX_TEST_GIT,sha256:process.env.KT_INDEX_TEST_GIT_SHA256,
      paths:{config:'/synthetic/disabled/config',attributes:'/synthetic/disabled/attributes',execPath:env.GIT_EXEC_PATH}};
    scratch=await allocatePrivateSourceScratch();
    const context=(consume,target=repo)=>withPrivateGitMetadata(target,(metadata,lease)=>withPrivateGitContext({
      git:{path:policy.executable,digest:policy.sha256},lease,metadata,head,config:'',attributes:Buffer.alloc(0),scratch},consume));
    await run({root,origin,repo,env,git,head,tree,policy,context,scratch});
  }finally{if(scratch)removePrivateSourceScratch(scratch);rmSync(root,{recursive:true,force:true});}
}
for(const dirty of [false,true])test('actual source task ignores synchronous marker sink failures, dirty='+dirty,{skip:!enabled},()=>fixture(({repo,head,tree,policy,env,scratch})=>{
  if(dirty)writeFileSync(join(repo,'sample'),'delta\n');
  const index=join(repo,'.git','index'),before=readFileSync(index),identity=lstatSync(index,{bigint:true});
  const original=process.stdout.write;let calls=0;
  const patched=mock.method(process.stdout,'write',function(chunk,...args){
    if(typeof chunk==='string'&&chunk.startsWith('KT_PRIVATE_SOURCE_STAGE_V1 ')){calls++;throw Error('synthetic sink failure');}
    return original.call(this,chunk,...args);
  });
  try{
    const result=privateGitSourceTask({root:repo,head,tree,environment:env,
      git:{path:policy.executable,digest:policy.sha256},runtimePaths:policy.paths},{scratch});
    assert.equal(result.clean,!dirty);assert.equal(result.head,head);assert.equal(result.tree,tree);assert.ok(calls>0);
  }finally{patched.mock.restore();}
  assert.deepEqual(readFileSync(index),before);const after=lstatSync(index,{bigint:true});
  for(const key of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(after[key],identity[key]);
  assert.equal(existsSync(join(repo,'.git','index.lock')),false);
}));

for(const mode of ['config-present','config-absent','dirty','staged-cancellation','racy','global-precedence'])
  test('real depth-one Git checkout, missing parent, full guard: '+mode,{skip:!enabled,timeout:7000},()=>fixture(async({root,repo,env,git,head,tree,policy})=>{
    if(mode!=='config-present')rmSync(join(repo,'.git','config'));
    if(mode==='dirty')writeFileSync(join(repo,'sample'),'delta\n');
    if(mode==='staged-cancellation'){writeFileSync(join(repo,'sample'),'delta\n');git(['add','--','sample']);writeFileSync(join(repo,'sample'),'bravo\n');}
    if(mode==='racy'){const before=lstatSync(join(repo,'sample'));writeFileSync(join(repo,'sample'),'delta\n');utimesSync(join(repo,'sample'),before.atime,before.mtime);}
    if(mode==='global-precedence'){delete env.GIT_CONFIG_GLOBAL;writeFileSync(join(root,'.gitconfig'),'[core]\n filemode = false\n');chmodSync(join(repo,'sample'),0o755);}
    const index=join(repo,'.git','index'),before=readFileSync(index),identity=lstatSync(index,{bigint:true});
    const result=await createPrivateGitSourceGuard(policy,env)({root:repo,head,tree});
    assert.equal(result.ok,true);assert.equal(result.value.clean,!['dirty','racy'].includes(mode));
    assert.deepEqual(readFileSync(index),before);const after=lstatSync(index,{bigint:true});
    for(const key of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(after[key],identity[key]);
    assert.equal(existsSync(join(repo,'.git','index.lock')),false);
  }));

for(const name of ['config','shallow'])for(const mode of ['appearance','removal','change','directory','symlink','hardlink','read-error',...(name==='shallow'?['valid-change']:[])])
  test('optional metadata presence/type remains bound: '+name+'/'+mode,{skip:!enabled},()=>fixture(({repo,head})=>{
    const path=join(repo,'.git',name),value=name==='shallow'?head+'\n':'[core]\n bare = false\n';
    if(mode==='appearance')rmSync(path);
    if(mode==='hardlink'){linkSync(path,join(repo,name+'-linked'));assert.throws(()=>capturePrivateGitMetadata(repo));return;}
    if(mode==='read-error'){
      const original=fs.openSync,patched=mock.method(fs,'openSync',(path,...args)=>{
        if(String(path).endsWith('/'+name))throw Object.assign(new Error('synthetic'),{code:'EACCES'});
        return original(path,...args);
      });syncBuiltinESMExports();
      try{assert.throws(()=>capturePrivateGitMetadata(repo));}finally{patched.mock.restore();syncBuiltinESMExports();}return;
    }
    if(mode==='directory'||mode==='symlink'){
      rmSync(path);if(mode==='directory')mkdirSync(path);else symlinkSync('missing',path);
      assert.throws(()=>capturePrivateGitMetadata(repo));return;
    }
    assert.throws(()=>withPrivateGitMetadata(repo,()=>{
      if(mode==='removal')rmSync(path);else writeFileSync(path,mode==='valid-change'?oid(1)+'\n':mode==='change'?value+'\n':value);
    }));
  }));

for(const mode of ['present-tamper','present-removal','absent-appearance'])test('private shallow presence and content are exact: '+mode,{skip:!enabled},()=>fixture(({repo,origin,head,context,scratch})=>{
  assert.throws(()=>context(()=>{
    const names=readdirSync(scratch.path);assert.equal(names.length,1);assert.match(names[0],/^context-[A-Za-z0-9]{6}$/);
    const path=join(scratch.path,names[0],'shallow');
    if(mode==='present-tamper'){assert.equal(readFileSync(path,'utf8'),head+'\n');writeFileSync(path,oid(1)+'\n');}
    else if(mode==='present-removal')rmSync(path);
    else writeFileSync(path,head+'\n',{mode:0o600});
  },mode==='absent-appearance'?origin:repo));
  assert.deepEqual(readdirSync(scratch.path),[]);
}));

test('supervised forced exit cleans a partially written known shallow file',{skip:process.platform!=='linux',timeout:6000},async()=>{
  const root=mkdtempSync('/tmp/kt-shallow-cleanup-'),task=join(root,'task.mjs'),journal=join(root,'journal');
  try{
    writeFileSync(task,'import{mkdirSync,writeFileSync}from"node:fs";export default function(input,{scratch}){writeFileSync(input.journal,scratch.path);mkdirSync(scratch.path+"/context-ABCDEF",{mode:0o700});writeFileSync(scratch.path+"/context-ABCDEF/shallow","partial",{mode:0o600});while(true){}}');
    const result=await runPrivateSourceArtifactTask(pathToFileURL(task),JSON.stringify({journal}),{timeoutMs:1000});
    assert.equal(result.ok,false);assert.equal(existsSync(readFileSync(journal,'utf8')),false);
  }finally{rmSync(root,{recursive:true,force:true});}
});
test('oversized optional shallow never acquires cleanup authority',{skip:process.platform!=='linux'},async()=>{
  const receipt=await allocatePrivateSourceScratch();
  try{
    const path=join(receipt.path,'context-ABCDEF');mkdirSync(path,{mode:0o700});writeFileSync(join(path,'shallow'),Buffer.alloc(privateGitShallowMaximumBytes+1),{mode:0o600});
    assert.throws(()=>removePrivateSourceScratch(receipt));assert.equal(existsSync(path),true);
  }finally{const stat=lstatSync(receipt.path,{bigint:true});assert.equal(String(stat.ino),receipt.ino);assert.equal(String(stat.dev),receipt.dev);rmSync(receipt.path,{recursive:true});}
});
