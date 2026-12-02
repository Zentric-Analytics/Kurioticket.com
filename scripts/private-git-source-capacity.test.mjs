import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,lstatSync,existsSync,rmSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createPrivateGitSourceGuard} from './lib/private-git-source-guard.mjs';

test('4234-entry mixed-directory local source workload and two concurrent private guards',{
  skip:process.platform!=='linux'||!process.env.KT_INDEX_TEST_GIT_SHA256,timeout:20000},async t=>{
  const root=mkdtempSync('/tmp/kt-source-workload-'),repo=join(root,'repo');mkdirSync(repo);
  const env={PATH:dirname(process.env.KT_INDEX_TEST_GIT)+':/usr/bin:/bin',HOME:root,LANG:'C',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
    GIT_ATTR_NOSYSTEM:'1',GIT_EXEC_PATH:process.env.GIT_EXEC_PATH};
  const git=args=>execFileSync(process.env.KT_INDEX_TEST_GIT,args,{cwd:repo,env,timeout:4000,maxBuffer:65536,stdio:['ignore','pipe','pipe']});
  try{
    git(['init','-q']);git(['config','core.autocrlf','false']);
    for(let group=0;group<128;group++)mkdirSync(join(repo,'src','group'+group),{recursive:true});
    writeFileSync(join(repo,'.gitattributes'),'* text=auto eol=lf\n');
    for(let index=0;index<4233;index++)writeFileSync(join(repo,'src','group'+index%128,'file'+index+'.txt'),'synthetic fixture '+index+'\n');
    git(['add','--all']);git(['-c','user.name=Synthetic Fixture','-c','user.email=fixture@example.invalid','commit','-q','-m','synthetic workload']);
    const request={root:repo,head:git(['rev-parse','HEAD']).toString().trim(),tree:git(['rev-parse','HEAD^{tree}']).toString().trim()};
    const index=join(repo,'.git','index'),bytes=readFileSync(index),identity=lstatSync(index,{bigint:true});
    const inspect=createPrivateGitSourceGuard({executable:process.env.KT_INDEX_TEST_GIT,sha256:process.env.KT_INDEX_TEST_GIT_SHA256,
      paths:{config:'/synthetic/disabled/config',attributes:'/synthetic/disabled/attributes',execPath:env.GIT_EXEC_PATH}},env);
    for(const concurrency of [1,2]){
      const started=performance.now(),results=await Promise.all(Array.from({length:concurrency},()=>inspect(request)));
      t.diagnostic(JSON.stringify({scope:'Local synthetic 4234-entry source workload, not Render capacity',concurrency,
        elapsedMs:performance.now()-started,results:results.map(result=>({ok:result.ok,reason:result.reason,clean:result.value?.clean,summary:result.value?.summary}))}));
      assert.deepEqual(readFileSync(index),bytes);const after=lstatSync(index,{bigint:true});
      for(const field of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(after[field],identity[field]);
      assert.equal(existsSync(join(repo,'.git','index.lock')),false);
      for(const result of results){assert.equal(result.ok,true);assert.equal(result.value.clean,true);assert.equal(result.value.summary.headEntries,4234);}
    }
  }finally{rmSync(root,{recursive:true,force:true});}
});
