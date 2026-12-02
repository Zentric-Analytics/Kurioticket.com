import test from 'node:test';
import assert from 'node:assert/strict';
import {planPrivateGitInputs as plan,selectPrivateGitSourceEnvironment as select} from './lib/private-git-input-plan.mjs';

const disabled={GIT_CONFIG_NOSYSTEM:'1',GIT_ATTR_NOSYSTEM:'1'};
const runtime={config:'/synthetic/etc/gitconfig',attributes:'/synthetic/etc/gitattributes'};
test('source environment selection never reads unrelated credentials or diagnostic destinations',()=>{
  const env={HOME:'/synthetic/home',GIT_CONFIG_NOSYSTEM:'1'};
  for(const key of ['DATABASE_URL','GIT_TRACE','GIT_TRACE2_EVENT'])Object.defineProperty(env,key,{enumerable:true,get(){throw Error('synthetic-private-marker');}});
  const selected=select(env);assert.deepEqual({...selected},{HOME:'/synthetic/home',GIT_CONFIG_NOSYSTEM:'1'});assert.ok(Object.isFrozen(selected));
});
test('unknown Git override rejects before reading its possibly private value',()=>{
  const env={};Object.defineProperty(env,'GIT_CONFIG_VALUE_0',{enumerable:true,get(){assert.fail('must not read private command config');}});
  assert.throws(()=>select(env),/SOURCE_GIT_INPUT_PLAN_UNSUPPORTED/);
});
test('plans explicit runtime system paths, both global configs and independent attributes in order',()=>{
  const result=plan('/synthetic/repo',{HOME:'/synthetic/home',XDG_CONFIG_HOME:'/synthetic/xdg'},runtime);
  assert.deepEqual(result.config.map(entry=>entry.path),['/synthetic/etc/gitconfig','/synthetic/xdg/git/config','/synthetic/home/.gitconfig']);
  assert.deepEqual(result.attributes.map(entry=>entry.path),['/synthetic/etc/gitattributes','/synthetic/xdg/git/attributes']);
  assert.equal(result.requiresLocalConfig,true);assert.equal(result.requiresWorktreeAttributes,true);assert.ok(Object.isFrozen(result.paths));
});
test('global override bypasses user config only, not default home attributes',()=>{
  const result=plan('/repo',{...disabled,HOME:'/home/fixture',GIT_CONFIG_GLOBAL:'/dev/null'});
  assert.deepEqual(result.config,[{role:'explicit-global-config',path:'/dev/null'}]);
  assert.deepEqual(result.attributes,[{role:'global-attributes',path:'/home/fixture/.config/git/attributes'}]);
});
test('HOME absence, empty HOME and empty XDG preserve distinct Git default semantics',()=>{
  assert.deepEqual(plan('/repo',disabled).paths,[]);
  assert.deepEqual(plan('/repo',{...disabled,HOME:''}).paths,['/.config/git/config','/.gitconfig','/.config/git/attributes']);
  assert.deepEqual(plan('/repo',{...disabled,HOME:'/home/fixture',XDG_CONFIG_HOME:''}).paths,
    ['/home/fixture/.config/git/config','/home/fixture/.gitconfig','/home/fixture/.config/git/attributes']);
  assert.deepEqual(plan('/repo',{...disabled,XDG_CONFIG_HOME:'/xdg'}).paths,['/xdg/git/config','/xdg/git/attributes']);
});
test('canonical relative paths use original cwd and literal tilde is not expanded twice',()=>{
  const result=plan('/repo',{...disabled,HOME:'home',XDG_CONFIG_HOME:'xdg',GIT_CONFIG_GLOBAL:'~/config'});
  assert.deepEqual(result.paths,['/repo/~/config','/repo/xdg/git/attributes']);
});
test('system-disable booleans support explicit text forms without inferring integer extensions',()=>{
  for(const value of ['1','true','TRUE','yes','on'])assert.deepEqual(plan('/repo',{GIT_CONFIG_NOSYSTEM:value,GIT_ATTR_NOSYSTEM:value}).paths,[]);
  for(const value of ['','0','false','NO','off'])assert.equal(plan('/repo',{GIT_CONFIG_NOSYSTEM:value,GIT_ATTR_NOSYSTEM:value},runtime).paths.length,2);
  for(const value of ['2','-1',' 1','1k'])assert.throws(()=>plan('/repo',{...disabled,GIT_CONFIG_NOSYSTEM:value}),/SOURCE_GIT_INPUT_PLAN_UNSUPPORTED/);
});
test('missing build/runtime policy cannot silently assume system paths',()=>{
  assert.throws(()=>plan('/repo',{}),{message:'SOURCE_GIT_RUNTIME_PATHS_UNVERIFIED'});
  assert.throws(()=>plan('/repo',{GIT_CONFIG_NOSYSTEM:'1'}),{message:'SOURCE_GIT_RUNTIME_PATHS_UNVERIFIED'});
  assert.throws(()=>plan('/repo',{...disabled,GIT_EXEC_PATH:'/trusted/git-core'}),{message:'SOURCE_GIT_RUNTIME_PATHS_UNVERIFIED'});
  assert.deepEqual(plan('/repo',{...disabled,GIT_EXEC_PATH:'/trusted/git-core'},{execPath:'/trusted/git-core'}).paths,[]);
});
test('rejects unsupported inherited Git identities, command config and raw noncanonical paths',()=>{
  for(const key of ['GIT_DIR','GIT_COMMON_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_CONFIG_PARAMETERS','GIT_CONFIG_KEY_0','GIT_ATTR_SOURCE','GIT_NAMESPACE'])assert.throws(()=>plan('/repo',{...disabled,[key]:'synthetic-private-marker'}),/SOURCE_GIT_INPUT_PLAN_UNSUPPORTED/);
  assert.throws(()=>plan('/repo',{...disabled,GIT_CONFIG_COUNT:'1'}),/SOURCE_GIT_INPUT_PLAN_UNSUPPORTED/);
  for(const value of ['', '../elsewhere','/home/link/../file','/home//file','/home/./file','/home/file/','/home/a\nb','\ud800'])
    assert.throws(()=>plan('/repo',{...disabled,GIT_CONFIG_GLOBAL:value}),/SOURCE_GIT_INPUT_PLAN_UNSUPPORTED/);
});
test('diagnostic targets and unrelated environment values never enter the private file plan',()=>{
  const result=plan('/repo',{...disabled,GIT_CONFIG_COUNT:'0',GIT_TRACE:'/synthetic/private-trace',GIT_TRACE2_EVENT:'synthetic-private-marker',
    PROVIDER_SECRET:'synthetic-private-marker'});
  assert.equal(JSON.stringify(result).includes('synthetic-private-marker'),false);
  assert.deepEqual(result.paths,[]);
});
test('bounds source-root depth, environment entries and expanded path bytes even for empty plans',()=>{
  assert.throws(()=>plan('/'+Array(65).fill('a').join('/'),disabled),/SOURCE_GIT_INPUT_PLAN_UNSUPPORTED/);
  const excessive={...disabled};for(let i=0;i<513;i++)excessive['IGNORED_'+i]='x';
  assert.throws(()=>plan('/repo',excessive),/SOURCE_GIT_INPUT_PLAN_UNSUPPORTED/);
  assert.throws(()=>plan('/repo',{...disabled,HOME:'a'.repeat(4096)}),/SOURCE_GIT_INPUT_PLAN_UNSUPPORTED/);
});
