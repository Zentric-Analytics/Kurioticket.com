import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import fs,{mkdtempSync,mkdirSync,writeFileSync,readFileSync,statSync,renameSync,symlinkSync,linkSync,
  readdirSync,truncateSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {syncBuiltinESMExports} from 'node:module';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {capturePrivateGitExternalInputs as capture,verifyPrivateGitExternalInputs as verify,
  withPrivateGitExternalInputs as scope} from './lib/private-git-external-inputs.mjs';
import {privateGitComparisonConfig} from './lib/private-git-comparison-config.mjs';
import {runPrivateSourceTask} from './lib/private-source-task.mjs';

const linux=process.platform==='linux';
async function fixture(run) {
  const root=mkdtempSync(join(tmpdir(),'kt-external-input-')),path=join(root,'input');
  writeFileSync(path,'[core]\n filemode = true\n',{mode:0o600});
  try {await run({root,path});}finally {rmSync(root,{recursive:true,force:true});}
}
const rejects=paths=>assert.throws(()=>capture(paths),{message:'SOURCE_GIT_EXTERNAL_INPUT_UNSUPPORTED'});
test('captures stable present and missing inputs without writes and deduplicates paths', {skip:!linux},()=>fixture(({root,path})=>{
  const missing=join(root,'missing'),before=statSync(path,{bigint:true}),snapshot=capture([path,missing,path]);
  assert.equal(snapshot.files.length,2);assert.equal(snapshot.files[0].exists,true);assert.deepEqual(snapshot.files[0].bytes,readFileSync(path));
  assert.equal(snapshot.files[1].exists,false);assert.equal(snapshot.files[1].bytes,null);verify([path,missing,path],snapshot);
  const after=statSync(path,{bigint:true});for (const key of ['dev','ino','mode','uid','gid','size','mtimeNs','ctimeNs'])assert.equal(before[key],after[key]);
  assert.ok(Object.isFrozen(snapshot.files)&&Object.isFrozen(snapshot.files[0].ancestors));
}));
test('missing parent creation, input appearance, deletion and replacement reject stale evidence', {skip:!linux},()=>fixture(({root,path})=>{
  const nested=join(root,'new-parent','absent'),before=capture([nested]);mkdirSync(join(root,'new-parent'));
  assert.throws(()=>verify([nested],before),/SOURCE_GIT_EXTERNAL_INPUT_UNSUPPORTED/);
  const absent=capture([nested]);writeFileSync(nested,'created');assert.throws(()=>verify([nested],absent),/SOURCE_GIT_EXTERNAL_INPUT_UNSUPPORTED/);
  const original=capture([path]);renameSync(path,path+'.old');writeFileSync(path,original.files[0].bytes);
  assert.throws(()=>verify([path],original),/SOURCE_GIT_EXTERNAL_INPUT_UNSUPPORTED/);
  const present=capture([path]);rmSync(path);assert.throws(()=>verify([path],present),/SOURCE_GIT_EXTERNAL_INPUT_UNSUPPORTED/);
}));
test('synchronous use rejects source changes and captured-byte mutation', {skip:!linux},()=>fixture(({path})=>{
  assert.throws(()=>scope([path],snapshot=>{snapshot.files[0].bytes[0]^=1;return {}; }),/SOURCE_GIT_EXTERNAL_INPUT_UNSUPPORTED/);
  assert.throws(()=>scope([path],()=>{writeFileSync(path,'changed');return {}; }),/SOURCE_GIT_EXTERNAL_INPUT_UNSUPPORTED/);
}));
test('safe captured-byte use returns only the trusted callback result', {skip:!linux},()=>fixture(({path})=>{
  assert.deepEqual(scope([path],snapshot=>({files:snapshot.files.length,bytes:snapshot.totalBytes})),{files:1,bytes:24});
}));
test('shared ancestor sibling churn preserves capture while nearest-parent mutation still rejects',{skip:!linux},()=>fixture(({root,path})=>{
  const original=fs.openSync;let injected=0;
  const patched=mock.method(fs,'openSync',function(at,...args){
    const fd=original.call(this,at,...args);
    if(/^\/proc\/self\/fd\/\d+\/tmp$/.test(String(at))){
      const sibling=mkdtempSync('/tmp/kt-external-noise-');rmSync(sibling,{recursive:true});injected++;
    }return fd;
  });syncBuiltinESMExports();
  try{assert.equal(scope([path],snapshot=>snapshot.files.length),1);assert.ok(injected>=2);}
  finally{patched.mock.restore();syncBuiltinESMExports();}
  assert.throws(()=>scope([path],()=>writeFileSync(join(root,'sibling'),'synthetic')),/SOURCE_GIT_EXTERNAL_INPUT_UNSUPPORTED/);
}));
test('deep missing inputs cannot exceed the retained metadata budget with zero file bytes',{skip:!linux},()=>fixture(({root})=>{
  let parent=root;for(let index=0;index<20;index++){parent=join(parent,'a'.repeat(120)+index);mkdirSync(parent);}
  const paths=Array.from({length:200},(_,index)=>join(parent,'missing'+index)),count=readdirSync('/proc/self/fd').length;
  assert.throws(()=>capture(paths),/SOURCE_GIT_EXTERNAL_INPUT_UNSUPPORTED/);assert.equal(readdirSync('/proc/self/fd').length,count);
}));
test('input file and parent symlinks, hardlinks and directories fail before source use', {skip:!linux},()=>fixture(({root,path})=>{
  symlinkSync(path,path+'.symlink');rejects([path+'.symlink']);
  symlinkSync(root,join(root,'alias'));rejects([join(root,'alias','input')]);
  symlinkSync('missing',join(root,'dangling'));rejects([join(root,'dangling','input')]);
  linkSync(path,path+'.hardlink');rejects([path]);rejects([root]);
}));
test('null device is the sole supported empty character-device sentinel', {skip:!linux},()=>{
  const snapshot=capture(['/dev/null']);assert.equal(snapshot.totalBytes,0);assert.equal(snapshot.files[0].bytes.length,0);
  verify(['/dev/null'],snapshot);rejects(['/dev/zero']);
});
test('per-file, aggregate and input-count bounds reject without leaking descriptors', {skip:!linux},()=>fixture(({root,path})=>{
  const count=()=>readdirSync('/proc/self/fd').length,before=count();truncateSync(path,1_048_577);rejects([path]);assert.equal(count(),before);
  const paths=[];for (let i=0;i<9;i++){const next=join(root,'large-'+i);writeFileSync(next,'');truncateSync(next,1_048_576);paths.push(next);}
  rejects(paths);assert.equal(count(),before);rejects(Array(1041).fill(path));
}));
test('read and close errors remain fixed and close each owned descriptor once', {skip:!linux},()=>fixture(({path})=>{
  for (const mode of ['read','close']) {
    const before=readdirSync('/proc/self/fd').length,realClose=fs.closeSync,closed=new Set();
    const close=mock.method(fs,'closeSync',fd=>{assert.equal(closed.has(fd),false);closed.add(fd);realClose(fd);
      if(mode==='close'&&closed.size===1)throw Error('synthetic-private-close-marker');});
    const read=mode==='read'?mock.method(fs,'readSync',()=>{throw Error('synthetic-private-read-marker');}):null;
    syncBuiltinESMExports();
    try {rejects([path]);assert.ok(closed.size>1);}finally {close.mock.restore();read?.mock.restore();syncBuiltinESMExports();}
    assert.equal(readdirSync('/proc/self/fd').length,before);
  }
}));
test('parent-directory replacement during descriptor read rejects without leaking descriptors', {skip:!linux},()=>fixture(({root})=>{
  const home=join(root,'home'),path=join(home,'config');mkdirSync(home);writeFileSync(path,'original');
  const before=readdirSync('/proc/self/fd').length,realRead=fs.readSync;let replaced=false;
  const replacement=mock.method(fs,'readSync',(...args)=>{
    const bytes=realRead(...args);
    if(!replaced){replaced=true;renameSync(home,join(root,'previous-home'));mkdirSync(home);writeFileSync(path,'replacement');}
    return bytes;
  });syncBuiltinESMExports();
  try {rejects([path]);assert.equal(replaced,true);}finally {replacement.mock.restore();syncBuiltinESMExports();}
  assert.equal(readdirSync('/proc/self/fd').length,before);
}));
test('an async callback is invalid; continuation is not cancelled and native rejection is observed', {skip:!linux},()=>fixture(async({path})=>{
  let continued=false;assert.throws(()=>scope([path],async()=>{await new Promise(resolve=>setImmediate(resolve));continued=true;throw Error('synthetic-private-async-marker');}),/SOURCE_GIT_EXTERNAL_INPUT_UNSUPPORTED/);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(continued,true);
}));
test('invalid path representations reject with fixed diagnostics', {skip:!linux},()=>{
  for(const path of ['/','relative','/tmp/a/../b','/tmp/file/','/tmp/a\nb','/'+Array(65).fill('a').join('/'),'/'+ 'a'.repeat(4096),'\ud800',null])rejects([path]);
  rejects(null);assert.deepEqual(capture([]).files,[]);
});
test('captured global config is parsed through isolated stdin without startup include reads', {skip:!linux||!process.env.KT_INDEX_TEST_GIT},()=>fixture(({root,path})=>{
  const home=join(root,'home');mkdirSync(home);const global=join(home,'.gitconfig'),poison=join(root,'poison');
  writeFileSync(poison,'[malformed configuration');writeFileSync(global,`[include]\n path = ${poison}\n`);
  const env={PATH:'/usr/bin:/bin',HOME:home,LANG:'C',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
    GIT_CEILING_DIRECTORIES:root,GIT_EXEC_PATH:process.env.GIT_EXEC_PATH,GIT_TRACE:'0',GIT_TRACE2:'0',GIT_TRACE2_PERF:'0',GIT_TRACE2_EVENT:'0'};
  const parse=bytes=>execFileSync(process.env.KT_INDEX_TEST_GIT,['config','--file','-','--no-includes','--null','--list'],
    {cwd:root,env,input:bytes,timeout:1000,maxBuffer:65536,stdio:['pipe','pipe','pipe']});
  assert.deepEqual(scope([global],snapshot=>{
    assert.throws(()=>privateGitComparisonConfig(parse(snapshot.files[0].bytes)),/SOURCE_GIT_CONFIGURATION_UNSUPPORTED/);
    return {rejected:true};
  }),{rejected:true});
  const selected=scope([path],snapshot=>privateGitComparisonConfig(parse(snapshot.files[0].bytes)));
  assert.deepEqual(selected.keys,['core.filemode']);assert.equal(selected.config,'[core]\n\tfilemode = true\n');
}));
test('captured-input and isolated Git parsing lifecycle completes inside the supervised budget', {skip:!linux||!process.env.KT_INDEX_TEST_GIT,timeout:5000},async t=>fixture(async({root,path})=>{
  const attributes=join(root,'attributes');writeFileSync(attributes,'*.txt text eol=lf\n');
  const taskFile=join(root,'capture-task.mjs'),external=new URL('./lib/private-git-external-inputs.mjs',import.meta.url),config=new URL('./lib/private-git-comparison-config.mjs',import.meta.url);
  writeFileSync(taskFile,`import {withPrivateGitExternalInputs} from ${JSON.stringify(external.href)};
    import {privateGitComparisonConfig} from ${JSON.stringify(config.href)};import {execFileSync} from 'node:child_process';
    export default input=>{const start=performance.now(),value=withPrivateGitExternalInputs(input.paths,snapshot=>{
      const env={PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_EXEC_PATH:input.exec,GIT_CEILING_DIRECTORIES:input.root,
        GIT_TRACE:'0',GIT_TRACE2:'0',GIT_TRACE2_PERF:'0',GIT_TRACE2_EVENT:'0'};
      const records=execFileSync(input.git,['config','--file','-','--no-includes','--null','--list'],{cwd:input.root,env,input:snapshot.files[0].bytes,
        timeout:1000,maxBuffer:65536,stdio:['pipe','pipe','pipe']});const selected=privateGitComparisonConfig(records);
      return {files:snapshot.files.length,bytes:snapshot.totalBytes,keys:selected.keys,missing:snapshot.files[2].exists===false};});return {...value,elapsedMs:performance.now()-start};};`);
  const input=JSON.stringify({root,paths:[path,attributes,join(root,'absent','input')],git:process.env.KT_INDEX_TEST_GIT,exec:process.env.GIT_EXEC_PATH});
  const start=performance.now(),result=await runPrivateSourceTask(pathToFileURL(taskFile),input);
  assert.equal(result.ok,true);assert.equal(result.value.files,3);assert.deepEqual(result.value.keys,['core.filemode']);assert.equal(result.value.missing,true);
  assert.ok(performance.now()-start<2500);
  t.diagnostic(JSON.stringify({scope:'Local isolated captured-input/parse lifecycle, not a complete Git comparison or Render capacity proof',...result.value,totalMs:performance.now()-start}));
}));
