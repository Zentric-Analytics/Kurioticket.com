import test from 'node:test';
import assert from 'node:assert/strict';
import {planPrivateGitWorktreeAttributes as plan} from './lib/private-git-worktree-attributes.mjs';
import {withPrivateGitExternalInputs} from './lib/private-git-external-inputs.mjs';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const paths=values=>values.map(value=>Buffer.from(value));

test('attribute plan covers HEAD removals and indexed additions, intents and unmerged paths',()=>{
  const result=plan('/private/repo',paths(['sample','removed/deep/file','nested/a']),paths(['added/new','nested/a','nested/a']));
  assert.deepEqual(result,['/private/repo/.gitattributes','/private/repo/added/.gitattributes',
    '/private/repo/nested/.gitattributes','/private/repo/removed/.gitattributes','/private/repo/removed/deep/.gitattributes']);
  assert.ok(Object.isFrozen(result));assert.deepEqual(plan('/private/repo',[],[]),['/private/repo/.gitattributes']);
});
test('raw unsupported names and ambiguous roots reject instead of losing or normalizing paths',()=>{
  for(const path of ['../a','a/../b','/a','a//b','a/./b','a\nfile','a/'.repeat(65)+'file'])
    assert.throws(()=>plan('/private/repo',paths([path]),[]),/SOURCE_GIT_WORKTREE_ATTRIBUTES_UNSUPPORTED/);
  for(const bytes of [Buffer.from([0xff]),Buffer.alloc(0),Buffer.alloc(4097,97)])
    assert.throws(()=>plan('/private/repo',[bytes],[]),/SOURCE_GIT_WORKTREE_ATTRIBUTES_UNSUPPORTED/);
  for(const root of ['/','/private/link/../repo','relative','/private/repo/','/private/\nrepo'])
    assert.throws(()=>plan(root,[],[]),/SOURCE_GIT_WORKTREE_ATTRIBUTES_UNSUPPORTED/);
});
test('distinct applicable directories and whole-input counts stay bounded',()=>{
  assert.throws(()=>plan('/private/repo',paths(Array.from({length:1024},(_,i)=>'directory'+i+'/file')),[]),/SOURCE_GIT_WORKTREE_ATTRIBUTES_UNSUPPORTED/);
  assert.throws(()=>plan('/private/repo',Array(10001).fill(Buffer.from('file')),[]),/SOURCE_GIT_WORKTREE_ATTRIBUTES_UNSUPPORTED/);
  assert.throws(()=>plan('/private/repo',Array(513).fill(Buffer.alloc(4096,97)),[]),/SOURCE_GIT_WORKTREE_ATTRIBUTES_UNSUPPORTED/);
});
test('repeated deep paths use a bounded union without repeatedly expanding every ancestor',t=>{
  const deep=Buffer.from(Array(29).fill('nested').join('/')+'/file');
  const started=performance.now(),result=plan('/private/repo',Array(5000).fill(deep),Array(5000).fill(deep));
  assert.equal(result.length,30);
  // Diagnostic measurement only; whole-task supervision remains the deadline.
  t.diagnostic(JSON.stringify({scope:'Pure repeated-path union, not total adapter capacity',inputPaths:10000,attributePaths:result.length,elapsedMs:performance.now()-started}));
});
test('more than sixteen applicable attribute paths are presence-bound and later appearance rejects',{skip:process.platform!=='linux'},()=>{
  const root=mkdtempSync('/tmp/kt-worktree-attrs-');
  try{
    const planned=plan(root,paths(Array.from({length:32},(_,i)=>'directory'+i+'/sample')),[]);
    for(let index=0;index<32;index++)mkdirSync(join(root,'directory'+index));
    writeFileSync(join(root,'.gitattributes'),'*.txt text\n');
    assert.equal(withPrivateGitExternalInputs(planned,snapshot=>snapshot.files.length),33);
    assert.throws(()=>withPrivateGitExternalInputs(planned,()=>{
      writeFileSync(join(root,'directory0','.gitattributes'),'*.txt -text\n');
    }),/SOURCE_GIT_EXTERNAL_INPUT_UNSUPPORTED/);
  }finally{rmSync(root,{recursive:true,force:true});}
});
test('absent worktree attribute retains Git index fallback rather than being replaced with empty file',{
  skip:process.platform!=='linux'||!process.env.KT_INDEX_TEST_GIT},()=>{
  const root=mkdtempSync('/tmp/kt-attribute-fallback-');
  const env={PATH:'/usr/bin:/bin',HOME:root,LANG:'C',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
    GIT_ATTR_NOSYSTEM:'1',GIT_EXEC_PATH:process.env.GIT_EXEC_PATH};
  const git=args=>execFileSync(process.env.KT_INDEX_TEST_GIT,args,{cwd:root,env,timeout:2000,maxBuffer:65536,stdio:['ignore','pipe','pipe']});
  try{
    git(['init','-q']);writeFileSync(join(root,'.gitattributes'),'*.txt text eol=lf\n');git(['add','--','.gitattributes']);
    rmSync(join(root,'.gitattributes'));const planned=plan(root,[],paths(['sample.txt','.gitattributes']));
    withPrivateGitExternalInputs(planned,snapshot=>{
      assert.equal(snapshot.files[0].exists,false);
      assert.equal(git(['check-attr','-z','text','eol','--','sample.txt']).toString(),'sample.txt\0text\0set\0sample.txt\0eol\0lf\0');
    });
  }finally{rmSync(root,{recursive:true,force:true});}
});
