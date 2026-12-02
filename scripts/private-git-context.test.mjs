import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import fs,{mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,chmodSync,symlinkSync,rmSync,utimesSync,lstatSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {withPrivateGitMetadata} from './lib/private-git-metadata.mjs';
import {privateGitComparisonConfig} from './lib/private-git-comparison-config.mjs';
import {withPrivateGitContext} from './lib/private-git-context.mjs';
import {allocatePrivateSourceScratch,removePrivateSourceScratch} from './lib/private-source-scratch.mjs';
import {runPrivateSourceArtifactTask} from './lib/private-source-artifact-task.mjs';
import {pathToFileURL} from 'node:url';
import {createPrivateGitSourceGuard} from './lib/private-git-source-guard.mjs';

const enabled=process.platform==='linux'&&!!process.env.KT_INDEX_TEST_GIT_SHA256;
async function fixture(run){
  const root=mkdtempSync(join(tmpdir(),'kt-context-control-')),repo=join(root,'repo');mkdirSync(repo);
  const env={PATH:dirname(process.env.KT_INDEX_TEST_GIT)+':/usr/bin:/bin',HOME:root,LANG:'C',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_ATTR_NOSYSTEM:'1',GIT_EXEC_PATH:process.env.GIT_EXEC_PATH};
  function git(args,input){return execFileSync(process.env.KT_INDEX_TEST_GIT,args,{cwd:repo,env,input,timeout:2000,maxBuffer:65536,stdio:['pipe','pipe','pipe']});}
  const identity=['-c','user.name=Synthetic Fixture','-c','user.email=fixture@example.invalid'];
  function commit(){git(['add','--all']);git([...identity,'commit','-q','-m','synthetic fixture']);return git(['rev-parse','HEAD']).toString().trim();}
  function context(use,overrides={}){
    const head=git(['rev-parse','HEAD']).toString().trim();
    const config=privateGitComparisonConfig(git(['config','--file',join(repo,'.git','config'),'--no-includes','--null','--list'])).config;
    return withPrivateGitMetadata(repo,(snapshot,lease)=>withPrivateGitContext({git:{path:process.env.KT_INDEX_TEST_GIT,digest:process.env.KT_INDEX_TEST_GIT_SHA256},
      lease,metadata:snapshot,head,config,attributes:Buffer.alloc(0),...overrides},use));
  }
  try{git(['init','-q']);git(['config','core.autocrlf','false']);writeFileSync(join(repo,'sample'),'alpha\n');commit();
    await run({root,repo,git,env,commit,context});
  }finally{rmSync(root,{recursive:true,force:true});}
}
function baseline(git){try{git(['diff','--quiet','HEAD','--','.']);return true;}catch(error){if(error.status===1)return false;throw error;}}
const privateRoots=()=>readdirSync('/tmp').filter(name=>name.startsWith('kt-private-source-')).sort();
test('fixed creator guard minimizes original environment before serialization and supervises real comparison',{skip:!enabled},()=>fixture(async({repo,git,env})=>{
  const original={...env};Object.defineProperty(original,'DATABASE_URL',{enumerable:true,get(){assert.fail('unrelated value must never be read');}});
  Object.defineProperty(original,'GIT_TRACE',{enumerable:true,get(){assert.fail('diagnostic destination must never be read');}});
  const inspect=createPrivateGitSourceGuard({executable:process.env.KT_INDEX_TEST_GIT,sha256:process.env.KT_INDEX_TEST_GIT_SHA256,
    paths:{config:'/synthetic/disabled/gitconfig',attributes:'/synthetic/disabled/attributes',execPath:env.GIT_EXEC_PATH}},original);
  const result=await inspect({root:repo,head:git(['rev-parse','HEAD']).toString().trim(),tree:git(['rev-parse','HEAD^{tree}']).toString().trim()});
  assert.equal(result.ok,true);assert.equal(result.value.clean,true);
  assert.deepEqual(await inspect(null),{ok:false,reason:'source-configuration-unsupported'});
}));
test('creator rejects unknown Git override without reading private value or creating children',{skip:!enabled},async()=>{
  const original={};Object.defineProperty(original,'GIT_CONFIG_VALUE_0',{enumerable:true,get(){assert.fail('private override value must not be read');}});
  const inspect=createPrivateGitSourceGuard({executable:process.env.KT_INDEX_TEST_GIT,sha256:process.env.KT_INDEX_TEST_GIT_SHA256,
    paths:{config:'/synthetic/gitconfig',attributes:'/synthetic/attributes',execPath:'/synthetic/git-core'}},original);
  const patched=mock.method(childProcess,'fork',()=>assert.fail('must reject before child creation'));syncBuiltinESMExports();
  try{assert.deepEqual(await inspect({root:'/synthetic/repo',head:'a'.repeat(40),tree:'b'.repeat(40)}),{ok:false,reason:'source-configuration-unsupported'});}
  finally{patched.mock.restore();syncBuiltinESMExports();}
});
for(const mode of ['clean','dirty','staged-cancellation','index-attribute-fallback'])test('assembled original-environment source task: '+mode,{skip:!enabled},()=>fixture(async({root,repo,git,env,commit})=>{
  if(mode==='index-attribute-fallback'){writeFileSync(join(repo,'.gitattributes'),'sample text eol=lf\n');commit();rmSync(join(repo,'.gitattributes'));}
  if(mode==='dirty')writeFileSync(join(repo,'sample'),'bravo\n');
  if(mode==='staged-cancellation'){writeFileSync(join(repo,'sample'),'bravo\n');git(['add','--','sample']);writeFileSync(join(repo,'sample'),'alpha\n');}
  const head=git(['rev-parse','HEAD']).toString().trim(),tree=git(['rev-parse','HEAD^{tree}']).toString().trim();
  const path=join(repo,'.git','index'),before=readFileSync(path),identity=lstatSync(path,{bigint:true});
  const result=await runPrivateSourceArtifactTask(new URL('./lib/private-git-source-task.mjs',import.meta.url),JSON.stringify({root:repo,head,tree,
    git:{path:process.env.KT_INDEX_TEST_GIT,digest:process.env.KT_INDEX_TEST_GIT_SHA256},
    environment:{PATH:env.PATH,HOME:root,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_ATTR_NOSYSTEM:'1',GIT_EXEC_PATH:env.GIT_EXEC_PATH},
    runtimePaths:{execPath:env.GIT_EXEC_PATH}}));
  assert.equal(result.ok,true);assert.equal(result.value.clean,['clean','staged-cancellation'].includes(mode));
  assert.equal(result.value.head,head);assert.equal(result.value.tree,tree);assert.equal(result.value.summary.attributeFiles,1);
  assert.equal(JSON.stringify(result).includes(root),false);assert.deepEqual(readFileSync(path),before);
  const after=lstatSync(path,{bigint:true});for(const field of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(after[field],identity[field]);
  assert.equal(fs.existsSync(join(repo,'.git','index.lock')),false);
}));
test('assembled source task rejects captured include without ordinary original Git startup',{skip:!enabled},()=>fixture(async({root,repo,git,env})=>{
  const head=git(['rev-parse','HEAD']).toString().trim(),tree=git(['rev-parse','HEAD^{tree}']).toString().trim();
  const poison=join(root,'poison');writeFileSync(poison,'[malformed configuration');git(['config','include.path',poison]);
  const before=readFileSync(join(repo,'.git','index'));
  const result=await runPrivateSourceArtifactTask(new URL('./lib/private-git-source-task.mjs',import.meta.url),JSON.stringify({root:repo,head,tree,
    git:{path:process.env.KT_INDEX_TEST_GIT,digest:process.env.KT_INDEX_TEST_GIT_SHA256},
    environment:{PATH:env.PATH,HOME:root,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_ATTR_NOSYSTEM:'1',GIT_EXEC_PATH:env.GIT_EXEC_PATH},runtimePaths:{execPath:env.GIT_EXEC_PATH}}));
  assert.equal(result.ok,false);assert.deepEqual(readFileSync(join(repo,'.git','index')),before);
}));
for(const mode of ['local-config-precedence','global-attributes','worktree-overrides-global'])test('assembled source task preserves layered inputs: '+mode,{skip:!enabled},()=>fixture(async({root,repo,git,env,commit})=>{
  mkdirSync(join(root,'.config','git'),{recursive:true});
  writeFileSync(join(root,'.config','git','config'),'[core]\n filemode = false\n');
  writeFileSync(join(root,'.gitconfig'),'[core]\n filemode = false\n');
  writeFileSync(join(root,'.config','git','attributes'),'sample text eol=lf\n');
  if(mode==='worktree-overrides-global'){writeFileSync(join(repo,'.gitattributes'),'sample -text\n');commit();}
  if(mode==='local-config-precedence')chmodSync(join(repo,'sample'),0o755);
  else writeFileSync(join(repo,'sample'),'alpha\r\n');
  const head=git(['rev-parse','HEAD']).toString().trim(),tree=git(['rev-parse','HEAD^{tree}']).toString().trim();
  const before=readFileSync(join(repo,'.git','index'));
  const result=await runPrivateSourceArtifactTask(new URL('./lib/private-git-source-task.mjs',import.meta.url),JSON.stringify({root:repo,head,tree,
    git:{path:process.env.KT_INDEX_TEST_GIT,digest:process.env.KT_INDEX_TEST_GIT_SHA256},
    environment:{PATH:env.PATH,HOME:root,GIT_CONFIG_NOSYSTEM:'1',GIT_ATTR_NOSYSTEM:'1',GIT_EXEC_PATH:env.GIT_EXEC_PATH},runtimePaths:{execPath:env.GIT_EXEC_PATH}}));
  assert.equal(result.ok,true);assert.equal(result.value.clean,mode==='global-attributes');
  assert.equal(result.value.summary.configFiles,3);assert.deepEqual(readFileSync(join(repo,'.git','index')),before);
  assert.equal(JSON.stringify(result).includes(root),false);
}));
test('captured raw config is parsed through attested executable and private startup isolation',{skip:!enabled},()=>fixture(({root,context})=>{
  const poison=join(root,'poison');writeFileSync(poison,'[malformed configuration');
  const raw=Buffer.from('[core]\n filemode = false\n[remote "origin"]\n url = synthetic-private-marker\n');
  const selected=context(view=>view.parseConfig(raw));
  assert.equal(selected.config,'[core]\n\tfilemode = false\n');assert.deepEqual(selected.keys,['core.filemode']);
  assert.equal(JSON.stringify(selected).includes('synthetic-private-marker'),false);
  const original=childProcess.spawnSync;let parsedInclude=false;
  const patched=mock.method(childProcess,'spawnSync',function(executable,args,options){
    const result=original.call(this,executable,args,options);
    if(args[0]==='config'){
      assert.equal(result.status,0);assert.equal(result.stderr.length,0);
      parsedInclude=result.stdout.includes(Buffer.from('include.path\n'));
    }return result;
  });syncBuiltinESMExports();
  try{
    assert.throws(()=>context(view=>view.parseConfig(Buffer.from('[include]\n path = '+poison+'\n'))),/SOURCE_GIT_METADATA_UNSUPPORTED/);
    assert.equal(parsedInclude,true,'Git must parse include as data without following malformed target, then policy rejects it');
  }finally{patched.mock.restore();syncBuiltinESMExports();}
  assert.throws(()=>context(view=>view.parseConfig(Buffer.from('[malformed configuration'))),/SOURCE_GIT_METADATA_UNSUPPORTED/);
  assert.throws(()=>context(view=>view.parseConfig(Buffer.alloc(1_048_577))),/SOURCE_GIT_METADATA_UNSUPPORTED/);
}));
test('actual private comparison runs inside artifact actor without source index writes',{skip:!enabled},()=>fixture(async({root,repo,git})=>{
  const task=join(root,'supervised-context.mjs'),head=git(['rev-parse','HEAD']).toString().trim();
  writeFileSync(join(repo,'sample'),'bravo\n');
  const path=join(repo,'.git','index'),before=readFileSync(path),identity=lstatSync(path,{bigint:true});
  const metadataURL=new URL('./lib/private-git-metadata.mjs',import.meta.url).href;
  const contextURL=new URL('./lib/private-git-context.mjs',import.meta.url).href;
  writeFileSync(task,`import{withPrivateGitMetadata}from ${JSON.stringify(metadataURL)};
import{withPrivateGitContext}from ${JSON.stringify(contextURL)};
export default function(input,{scratch}){
 return withPrivateGitMetadata(input.repo,(metadata,lease)=>withPrivateGitContext({
  git:input.git,lease,metadata,head:input.head,config:'[core]\\n\\tautocrlf = false\\n',attributes:Buffer.alloc(0),scratch
 },view=>({head:view.head(),clean:view.compare(),entries:view.entries().length})));
}`);
  // Fixture-only attestation and empty attribute policy: external/runtime
  // planning is not established by this isolated integration test.
  const result=await runPrivateSourceArtifactTask(pathToFileURL(task),JSON.stringify({repo,head,
    git:{path:process.env.KT_INDEX_TEST_GIT,digest:process.env.KT_INDEX_TEST_GIT_SHA256}}));
  assert.deepEqual(result,{ok:true,value:{head,clean:false,entries:1}});
  assert.deepEqual(readFileSync(path),before);const after=lstatSync(path,{bigint:true});
  for(const field of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(after[field],identity[field]);
  assert.equal(fs.existsSync(join(repo,'.git','index.lock')),false);
}));
test('managed context stays inside creator scratch and normal cleanup leaves it empty',{skip:!enabled},()=>fixture(async({context})=>{
  const scratch=await allocatePrivateSourceScratch();
  try{
    assert.equal(context(view=>{
      const names=readdirSync(scratch.path);assert.equal(names.length,1);assert.match(names[0],/^context-[A-Za-z0-9]{6}$/);
      return view.compare();
    },{scratch}),true);
    assert.deepEqual(readdirSync(scratch.path),[]);
    assert.throws(()=>context(()=>true,{scratch:{...scratch,ino:'0'}}),/SOURCE_GIT_METADATA_UNSUPPORTED/);
    writeFileSync(join(scratch.path,'unexpected'),'synthetic');
    assert.throws(()=>context(()=>true,{scratch}),/SOURCE_GIT_METADATA_UNSUPPORTED/);
    assert.equal(readFileSync(join(scratch.path,'unexpected'),'utf8'),'synthetic');rmSync(join(scratch.path,'unexpected'));
  }finally{removePrivateSourceScratch(scratch);}
}));
for(const mode of ['clean','stat-content','staged','staged-cancellation','mode','symlink','deleted','intent-to-add','unmerged','eol','binary']){
  test('private context matches real Git and preserves source: '+mode,{skip:!enabled,timeout:10000},()=>fixture(({repo,git,commit,context})=>{
    const sample=join(repo,'sample');
    if(mode==='stat-content')writeFileSync(sample,'bravo\n');
    if(['staged','staged-cancellation'].includes(mode)){writeFileSync(sample,'bravo\n');git(['add','--','sample']);if(mode==='staged-cancellation')writeFileSync(sample,'alpha\n');}
    if(mode==='mode')chmodSync(sample,0o755);
    if(mode==='symlink'){rmSync(sample);symlinkSync('different-target',sample);}
    if(mode==='deleted')rmSync(sample);
    if(mode==='intent-to-add'){writeFileSync(join(repo,'new'),'synthetic');git(['add','-N','--','new']);}
    if(mode==='unmerged'){
      const original=git(['rev-parse','HEAD:sample']).toString().trim(),changed=git(['hash-object','-w','--stdin'],Buffer.from('bravo\n')).toString().trim();
      git(['update-index','--index-info'],Buffer.from(`0 ${'0'.repeat(40)}\tsample\n100644 ${original} 1\tsample\n100644 ${changed} 2\tsample\n100644 ${original} 3\tsample\n`));
    }
    if(mode==='eol'){writeFileSync(join(repo,'.gitattributes'),'sample text eol=lf\n');commit();writeFileSync(sample,'alpha\r\n');}
    if(mode==='binary'){writeFileSync(join(repo,'.gitattributes'),'sample -text\n');commit();writeFileSync(sample,Buffer.from([0,1,2]));}
    const expected=baseline(git),before=readFileSync(join(repo,'.git','index')),roots=privateRoots();
    const result=context(view=>({head:view.head(),tree:view.tree(),entries:view.entries().length,clean:view.compare()}));
    assert.equal(result.clean,expected);assert.match(result.head,/^[a-f0-9]{40}$/);assert.match(result.tree,/^[a-f0-9]{40}$/);
    assert.ok(result.entries>=1);assert.deepEqual(readFileSync(join(repo,'.git','index')),before);assert.deepEqual(privateRoots(),roots);
  }));
}
test('bad executable digest and executable config reject before comparison',{skip:!enabled},()=>fixture(({context})=>{
  const roots=privateRoots();
  assert.throws(()=>context(()=>({}),{git:{path:process.env.KT_INDEX_TEST_GIT,digest:'0'.repeat(64)}}),/SOURCE_GIT_METADATA_UNSUPPORTED/);
  assert.throws(()=>context(()=>({}),{config:'[filter "x"]\n clean = synthetic-private-marker\n'}),/SOURCE_GIT_METADATA_UNSUPPORTED/);
  assert.throws(()=>context(()=>({}),{head:'f'.repeat(40)}),/SOURCE_GIT_METADATA_UNSUPPORTED/);
  assert.deepEqual(privateRoots(),roots);
}));
test('packed ordinary HEAD refs remain supported and packed replacements reject',{skip:!enabled},()=>fixture(({repo,git,commit,context})=>{
  const original=git(['rev-parse','HEAD']).toString().trim();git(['pack-refs','--all','--prune']);
  assert.equal(context(view=>view.compare()),true);
  writeFileSync(join(repo,'sample'),'bravo\n');const next=commit();git(['replace',next,original]);git(['pack-refs','--all','--prune']);
  rmSync(join(repo,'.git','refs','replace'),{recursive:true,force:true});
  assert.equal(baseline(git),false);
  assert.throws(()=>context(view=>view.compare()),/SOURCE_GIT_METADATA_UNSUPPORTED/);
}));
test('HEAD gitlinks reject even after removal from the current index',{skip:!enabled},()=>fixture(({repo,git,commit,context})=>{
  const head=git(['rev-parse','HEAD']).toString().trim();git(['update-index','--add','--cacheinfo','160000,'+head+',module']);
  git(['-c','user.name=Synthetic Fixture','-c','user.email=fixture@example.invalid','commit','-q','-m','synthetic gitlink']);
  git(['update-index','--force-remove','--','module']);
  assert.throws(()=>context(view=>view.compare()),/SOURCE_GIT_METADATA_UNSUPPORTED/);
  assert.ok(readFileSync(join(repo,'.git','index')).length>0);void commit;
}));
test('callback errors and async misuse still clean the normally owned private context',{skip:!enabled},()=>fixture(async({context})=>{
  const roots=privateRoots();
  assert.throws(()=>context(()=>{throw Error('synthetic-private-marker');}),/SOURCE_GIT_METADATA_UNSUPPORTED/);
  assert.throws(()=>context(async()=>{await new Promise(resolve=>setImmediate(resolve));throw Error('synthetic-private-async-marker');}),/SOURCE_GIT_METADATA_UNSUPPORTED/);
  await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(privateRoots(),roots);
}));
test('assembled context preserves real Git racy checks while an unsafe fresh index misses changed bytes',{skip:!enabled,timeout:10000},()=>fixture(async({root,repo,git,env,context})=>{
  const sample=join(repo,'sample'),index=join(repo,'.git','index'),past=1_700_000_000;
  git(['config','core.trustctime','false']);git(['config','core.checkstat','minimal']);
  utimesSync(sample,past,past);git(['add','--','sample']);utimesSync(index,past,past);
  const bytes=readFileSync(index);writeFileSync(sample,'bravo\n');utimesSync(sample,past,past);
  assert.equal(baseline(git),false);
  writeFileSync(index,bytes);utimesSync(index,past,past);
  const unsafe=join(root,'unsafe');mkdirSync(unsafe);writeFileSync(join(unsafe,'index'),bytes);writeFileSync(join(unsafe,'index.lock'),'');
  execFileSync(process.env.KT_INDEX_TEST_GIT,['diff','--quiet','HEAD','--','.'],{cwd:repo,env:{...env,GIT_INDEX_FILE:join(unsafe,'index')},timeout:2000,maxBuffer:65536,stdio:['ignore','pipe','pipe']});
  assert.equal(context(view=>view.compare()),false);assert.deepEqual(readFileSync(index),bytes);
  const identity=lstatSync(index,{bigint:true});
  const inspect=createPrivateGitSourceGuard({executable:process.env.KT_INDEX_TEST_GIT,sha256:process.env.KT_INDEX_TEST_GIT_SHA256,
    paths:{config:'/synthetic/disabled/config',attributes:'/synthetic/disabled/attributes',execPath:env.GIT_EXEC_PATH}},env);
  const result=await inspect({root:repo,head:git(['rev-parse','HEAD']).toString().trim(),tree:git(['rev-parse','HEAD^{tree}']).toString().trim()});
  assert.equal(result.ok,true);assert.equal(result.value.clean,false);assert.deepEqual(readFileSync(index),bytes);
  const after=lstatSync(index,{bigint:true});for(const field of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(after[field],identity[field]);
}));
test('successful-command diagnostics are classified without exposing paths; unknown stderr fails closed',{skip:!enabled},()=>fixture(({context})=>{
  const original=childProcess.spawnSync;
  for(const known of [true,false]){
    const replacement=mock.method(childProcess,'spawnSync',(...args)=>{
      const result=original(...args);
      if(args[1][0]==='diff')result.stderr=Buffer.from(known?"warning: in the working copy of 'synthetic-private-path', CRLF will be replaced by LF the next time Git touches it\n":'synthetic-private-unknown-warning\n');
      return result;
    });syncBuiltinESMExports();
    try{
      if(known){const value=context(view=>({clean:view.compare(),diagnostics:view.diagnostics()}));assert.equal(value.clean,true);
        assert.equal(value.diagnostics[0].condition,'LINE_ENDING_CONVERSION');assert.equal(JSON.stringify(value).includes('synthetic-private-path'),false);}
      else assert.throws(()=>context(view=>view.compare()),/SOURCE_GIT_METADATA_UNSUPPORTED/);
    }finally{replacement.mock.restore();syncBuiltinESMExports();}
  }
}));
test('partial creation failure cleans known layout but unexpected contents are preserved for investigation',{skip:!enabled},()=>fixture(({context})=>{
  const before=privateRoots(),write=mock.method(fs,'writeSync',()=>{throw Error('synthetic-private-write-marker');});syncBuiltinESMExports();
  try{assert.throws(()=>context(()=>({})),/SOURCE_GIT_METADATA_UNSUPPORTED/);}finally{write.mock.restore();syncBuiltinESMExports();}
  assert.deepEqual(privateRoots(),before);
  let created,receipt;const original=fs.mkdtempSync;
  const temp=mock.method(fs,'mkdtempSync',(...args)=>{const path=original(...args);if(String(args[0]).startsWith('/tmp/kt-private-source-')){created=path;receipt=lstatSync(path,{bigint:true});}return path;});syncBuiltinESMExports();
  try{
    assert.throws(()=>context(()=>{writeFileSync(join(created,'unexpected'),'synthetic');return {};}),/SOURCE_GIT_METADATA_UNSUPPORTED/);
    assert.equal(readFileSync(join(created,'unexpected'),'utf8'),'synthetic');
  }finally{
    temp.mock.restore();syncBuiltinESMExports();
    if(created){const stat=lstatSync(created,{bigint:true});assert.equal(stat.dev,receipt.dev);assert.equal(stat.ino,receipt.ino);
      assert.ok(created.startsWith('/tmp/kt-private-source-'));rmSync(created,{recursive:true});}
  }
}));
test('quiet comparison rejects unexpected stdout instead of treating exit zero as sufficient',{skip:!enabled},()=>fixture(({context})=>{
  const original=childProcess.spawnSync,replacement=mock.method(childProcess,'spawnSync',(...args)=>{
    const result=original(...args);if(args[1][0]==='diff')result.stdout=Buffer.from('synthetic-private-output\n');return result;
  });syncBuiltinESMExports();
  try{assert.throws(()=>context(view=>view.compare()),/SOURCE_GIT_METADATA_UNSUPPORTED/);}
  finally{replacement.mock.restore();syncBuiltinESMExports();}
}));
test('privilege bits or group/world-writable executable metadata reject despite a matching binary hash',{skip:!enabled},()=>fixture(({root,context})=>{
  const copy=join(root,'git-copy');copyFileSync(process.env.KT_INDEX_TEST_GIT,copy);
  for(const mode of [0o4755,0o2755,0o0777]){
    chmodSync(copy,mode);
    assert.throws(()=>context(()=>({}),{git:{path:copy,digest:process.env.KT_INDEX_TEST_GIT_SHA256}}),/SOURCE_GIT_METADATA_UNSUPPORTED/);
  }
}));
