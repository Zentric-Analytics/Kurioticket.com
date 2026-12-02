import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { privateGitEffectiveConfig as inspect } from './lib/private-git-effective-config.mjs';
import { privateGitComparisonConfig } from './lib/private-git-comparison-config.mjs';

const enabled=process.platform==='linux' && !!process.env.KT_INDEX_TEST_GIT;
function fixture(run) {
  const root=mkdtempSync(join(tmpdir(),'kt-effective-config-')),repo=join(root,'repo'),home=join(root,'home'),xdg=join(root,'xdg'),system=join(root,'system');
  mkdirSync(repo);mkdirSync(home);mkdirSync(join(xdg,'git'),{recursive:true});
  writeFileSync(system,'[core]\n filemode = false\n');
  writeFileSync(join(xdg,'git','config'),'[core]\n filemode = true\n');
  writeFileSync(join(home,'.gitconfig'),'[core]\n autocrlf = input\n');
  const env={PATH:'/usr/bin:/bin',HOME:home,XDG_CONFIG_HOME:xdg,LANG:'C',LC_ALL:'C',GIT_CONFIG_SYSTEM:system,
    GIT_EXEC_PATH:process.env.GIT_EXEC_PATH,GIT_ATTR_NOSYSTEM:'1'};
  const git=(args,changes={})=>execFileSync(process.env.KT_INDEX_TEST_GIT,args,
    {cwd:repo,env:{...env,...changes},timeout:2000,maxBuffer:65536,stdio:['ignore','pipe','pipe']});
  const discover=changes=>git(['config','--no-includes','--show-scope','--show-origin','--null','--list'],changes);
  try {
    assert.equal(git(['--version']).toString().trim(),'git version 2.39.5');
    git(['init','-q']);git(['config','core.filemode','false']);
    run({root,repo,home,xdg,system,git,discover});
  } finally {rmSync(root,{recursive:true,force:true});}
}
test('Git 2.39.5 effective provenance framing preserves actual four-layer order and overrides', {skip:!enabled},()=>fixture(({root,repo,home,xdg,system,git,discover})=>{
  const result=inspect(discover());
  assert.deepEqual(result.layers.map(layer=>layer.scope),['system','global','global','local']);
  assert.deepEqual(result.layers.map(layer=>layer.path),[system,join(xdg,'git','config'),join(home,'.gitconfig'),'.git/config']);
  const privateFile=join(root,'selected');writeFileSync(privateFile,result.config,{flag:'wx',mode:0o600});
  assert.equal(git(['config','--file',privateFile,'--get','core.filemode']).toString().trim(),'false');
  assert.equal(git(['config','--file',privateFile,'--get','core.autocrlf']).toString().trim(),'input');
  assert.ok(result.layers.at(-1).path.endsWith('.git/config'));assert.ok(repo.length>0);
}));
test('explicit global override bypasses default HOME/XDG config and command environment rejects', {skip:!enabled},()=>fixture(({root,discover})=>{
  const global=join(root,'explicit-global');writeFileSync(global,'[core]\n autocrlf = false\n');
  const result=inspect(discover({GIT_CONFIG_GLOBAL:global}));
  assert.deepEqual(result.layers.map(layer=>layer.scope),['system','global','local']);
  assert.equal(result.layers[1].path,global);
  assert.throws(()=>inspect(discover({GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.filemode',GIT_CONFIG_VALUE_0:'true'})),/SOURCE_GIT_EFFECTIVE_CONFIGURATION_UNSUPPORTED/);
}));
test('ordinary Git startup can read a global include before no-includes builtin handling', {skip:!enabled},()=>fixture(({root,home,discover})=>{
  const poison=join(root,'poison');writeFileSync(poison,'[malformed configuration');
  writeFileSync(join(home,'.gitconfig'),`[include]\n path = ${poison}\n`);
  assert.throws(()=>discover(),error=>error.status===128 && error.stderr.toString().includes('bad config line 1'));
}));
test('isolated stdin parsing rejects captured includes without reading poisoned global target', {skip:!enabled},()=>fixture(({root,home})=>{
  const poison=join(root,'poison');writeFileSync(poison,'[malformed configuration');
  const raw=Buffer.from(`[include]\n path = ${poison}\n`);writeFileSync(join(home,'.gitconfig'),raw);
  const env={PATH:'/usr/bin:/bin',HOME:home,LANG:'C',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
    GIT_EXEC_PATH:process.env.GIT_EXEC_PATH,GIT_CEILING_DIRECTORIES:root,GIT_TRACE:'0',GIT_TRACE2:'0',GIT_TRACE2_PERF:'0',GIT_TRACE2_EVENT:'0'};
  const records=execFileSync(process.env.KT_INDEX_TEST_GIT,['config','--file','-','--no-includes','--null','--list'],
    {cwd:root,env,input:raw,timeout:2000,maxBuffer:65536,stdio:['pipe','pipe','pipe']});
  assert.throws(()=>privateGitComparisonConfig(records),/SOURCE_GIT_CONFIGURATION_UNSUPPORTED/);
}));
test('global config override does not disable default XDG attributes or worktree precedence', {skip:!enabled},()=>fixture(({root,repo,xdg,git})=>{
  const empty=join(root,'empty-global');writeFileSync(empty,'');
  writeFileSync(join(xdg,'git','attributes'),'*.txt text eol=lf\n');
  const check=()=>git(['check-attr','-z','text','eol','--','synthetic.txt'],{GIT_CONFIG_GLOBAL:empty}).toString();
  assert.equal(check(),'synthetic.txt\0text\0set\0synthetic.txt\0eol\0lf\0');
  writeFileSync(join(repo,'.gitattributes'),'*.txt eol=crlf\n');
  assert.equal(check(),'synthetic.txt\0text\0set\0synthetic.txt\0eol\0crlf\0');
}));
