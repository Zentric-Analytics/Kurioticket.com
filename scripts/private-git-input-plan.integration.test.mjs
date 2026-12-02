import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,posix} from 'node:path';
import {execFileSync} from 'node:child_process';
import {planPrivateGitInputs as plan} from './lib/private-git-input-plan.mjs';
import {privateGitEffectiveConfig} from './lib/private-git-effective-config.mjs';
import {privateGitComparisonConfig} from './lib/private-git-comparison-config.mjs';
import {withPrivateGitExternalInputs} from './lib/private-git-external-inputs.mjs';

const enabled=process.platform==='linux'&&!!process.env.KT_INDEX_TEST_GIT;
function fixture(run){
  const root=mkdtempSync(join(tmpdir(),'kt-git-input-plan-')),repo=join(root,'repo'),home=join(root,'home'),xdg=join(root,'xdg'),privateRoot=join(root,'private');
  for(const path of [repo,home,privateRoot,join(xdg,'git')])mkdirSync(path,{recursive:true});
  const system=join(root,'system');writeFileSync(system,'[core]\n filemode = false\n');
  writeFileSync(join(xdg,'git','config'),'[core]\n filemode = true\n');writeFileSync(join(xdg,'git','attributes'),'*.txt text eol=lf\n');
  writeFileSync(join(home,'.gitconfig'),'[core]\n autocrlf = input\n');
  const env={PATH:'/usr/bin:/bin',HOME:home,XDG_CONFIG_HOME:xdg,GIT_CONFIG_SYSTEM:system,GIT_ATTR_NOSYSTEM:'1',
    GIT_EXEC_PATH:process.env.GIT_EXEC_PATH,LANG:'C',LC_ALL:'C'};
  const runtime={execPath:process.env.GIT_EXEC_PATH};
  const git=(args,original=env)=>execFileSync(process.env.KT_INDEX_TEST_GIT,args,{cwd:repo,env:original,timeout:2000,maxBuffer:65536,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  function check(original){
    const selected=plan(repo,original,runtime),actual=privateGitEffectiveConfig(Buffer.from(git(['config','--no-includes','--show-scope','--show-origin','--null','--list'],original)));
    assert.deepEqual(selected.config.map(entry=>entry.path),actual.layers.filter(layer=>layer.scope!=='local').map(layer=>posix.resolve(repo,layer.path)));
    return selected;
  }
  try{assert.equal(git(['--version']).trim(),'git version 2.39.5');git(['init','-q']);git(['config','core.filemode','false']);
    run({root,repo,home,xdg,system,privateRoot,env,runtime,git,check});}
  finally{rmSync(root,{recursive:true,force:true});}
}
test('planned external config paths match real Git origins and captured parsing preserves precedence',{skip:!enabled},()=>fixture(({root,repo,privateRoot,env,check,git})=>{
  const selected=check(env),output=join(privateRoot,'config');
  const isolated={PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
    GIT_CEILING_DIRECTORIES:root,GIT_EXEC_PATH:process.env.GIT_EXEC_PATH,GIT_TRACE:'0',GIT_TRACE2:'0',GIT_TRACE2_EVENT:'0',GIT_TRACE2_PERF:'0'};
  const parse=bytes=>privateGitComparisonConfig(execFileSync(process.env.KT_INDEX_TEST_GIT,['config','--file','-','--no-includes','--null','--list'],
    {cwd:privateRoot,env:isolated,input:bytes,timeout:1000,maxBuffer:65536,stdio:['pipe','pipe','pipe']}));
  const config=withPrivateGitExternalInputs(selected.paths,snapshot=>selected.config.map(entry=>{
    const source=snapshot.files.find(file=>file.path===entry.path);assert.equal(source.exists,true);return parse(source.bytes).config;
  }).join(''))+parse(readFileSync(join(repo,'.git','config'))).config;
  writeFileSync(output,config,{flag:'wx',mode:0o600});
  assert.equal(git(['config','--file',output,'--get','core.filemode']).trim(),'false');
  assert.equal(git(['config','--file',output,'--get','core.autocrlf']).trim(),'input');
}));
test('relative HOME/XDG/system and literal tilde global paths match Git file selection',{skip:!enabled},()=>fixture(({repo,env,check,git})=>{
  for(const path of ['relative-home','relative-xdg/git','~'])mkdirSync(join(repo,path),{recursive:true});
  writeFileSync(join(repo,'relative-home','.gitconfig'),'[core]\n filemode = false\n');
  writeFileSync(join(repo,'relative-xdg','git','config'),'[core]\n filemode = false\n');
  writeFileSync(join(repo,'relative-xdg','git','attributes'),'*.txt text eol=lf\n');
  writeFileSync(join(repo,'relative-system'),'[core]\n filemode = true\n');
  writeFileSync(join(repo,'~','global'),'[core]\n autocrlf = false\n');
  const original={...env,HOME:'relative-home',XDG_CONFIG_HOME:'relative-xdg',GIT_CONFIG_SYSTEM:'relative-system',GIT_CONFIG_GLOBAL:'~/global'};
  const selected=check(original);assert.deepEqual(selected.config.map(entry=>entry.path),[join(repo,'relative-system'),join(repo,'~','global')]);
  assert.equal(git(['check-attr','-z','text','eol','--','synthetic.txt'],original),'synthetic.txt\0text\0set\0synthetic.txt\0eol\0lf\0');
}));
test('empty XDG fallback and missing HOME agree with actual Git lookup',{skip:!enabled},()=>fixture(({home,env,check})=>{
  mkdirSync(join(home,'.config','git'),{recursive:true});writeFileSync(join(home,'.config','git','config'),'[core]\n filemode = true\n');
  const fallback=check({...env,XDG_CONFIG_HOME:''});assert.ok(fallback.paths.includes(join(home,'.config','git','attributes')));
  const noHome={...env};delete noHome.HOME;const selected=check(noHome);assert.equal(selected.config.length,2);
}));
test('text boolean disable flags match Git system-file inclusion',{skip:!enabled},()=>fixture(({env,system,check})=>{
  for(const flag of ['true','YES','on','1'])assert.equal(check({...env,GIT_CONFIG_NOSYSTEM:flag}).config.some(entry=>entry.path===system),false);
  for(const flag of ['','false','NO','off','0'])assert.equal(check({...env,GIT_CONFIG_NOSYSTEM:flag}).config.some(entry=>entry.path===system),true);
}));
test('symlink followed by dot-dot proves blind normalization can select a different config',{skip:!enabled},()=>fixture(({root,repo,env,git,runtime})=>{
  const elsewhere=join(root,'elsewhere');mkdirSync(join(elsewhere,'nested'),{recursive:true});
  symlinkSync(join(elsewhere,'nested'),join(repo,'link'));writeFileSync(join(elsewhere,'config'),'[core]\n filemode = true\n');
  writeFileSync(join(repo,'config'),'[core]\n filemode = false\n');
  const original={...env,GIT_CONFIG_GLOBAL:'link/../config'};
  assert.equal(git(['config','--global','--get','core.filemode'],original).trim(),'true');
  assert.equal(git(['config','--file',posix.resolve(repo,original.GIT_CONFIG_GLOBAL),'--get','core.filemode']).trim(),'false');
  assert.throws(()=>plan(repo,original,runtime),/SOURCE_GIT_INPUT_PLAN_UNSUPPORTED/);
}));
