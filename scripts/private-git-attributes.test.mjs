import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {mergePrivateGitAttributeFrames as merge} from './lib/private-git-attributes.mjs';

test('captured frame merge preserves per-file BOM and final line boundaries without aliasing source bytes',()=>{
  const lower=Buffer.from('*.txt text'),upper=Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from('*.txt -text\r\n')]);
  const result=merge([{role:'system-attributes',bytes:lower},{role:'global-attributes',bytes:upper}]);
  assert.equal(result.toString(),'*.txt text\n*.txt -text\r\n');result.fill(0);
  assert.equal(lower.toString(),'*.txt text');assert.equal(upper[0],0xef);
});
test('unknown, duplicate, reversed, oversized and NUL-containing frames fail closed',()=>{
  const system={role:'system-attributes',bytes:Buffer.alloc(0)},global={role:'global-attributes',bytes:Buffer.alloc(0)};
  assert.equal(merge([]).length,0);
  for(const frames of [[global,system],[system,system],[{role:'unknown',bytes:Buffer.alloc(0)}],
    [{...global,bytes:Buffer.alloc(1_048_577)}],[{...system,bytes:Buffer.from([0])}],null])
    assert.throws(()=>merge(frames),/SOURCE_GIT_ATTRIBUTE_FRAMES_UNSUPPORTED/);
});

const enabled=process.platform==='linux'&&!!process.env.KT_INDEX_TEST_GIT;
const cases=[
  ['override','*.txt text eol=lf','*.txt -text\n'],
  ['macro-redefinition','[attr]travel text eol=lf\n*.txt travel\n','[attr]travel -text eol=crlf\n'],
  ['unset','*.txt text eol=lf\n','*.txt !text !eol\n'],
  ['BOM-and-missing-newline','*.txt text',Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from('*.txt -text')])],
  ['root-and-quoted-paths','/*.txt custom=lower\n**/*.txt text\n','"with space.txt" custom=upper\n'],
];
for(const[name,lower,upper]of cases)test('real Git root-scoped frame oracle matches merged external frames: '+name,{skip:!enabled},()=>{
  const root=mkdtempSync('/tmp/kt-attribute-control-'),repo=join(root,'repo'),global=join(root,'global'),combined=join(root,'combined');
  mkdirSync(repo);mkdirSync(join(repo,'nested'));
  const env={PATH:'/usr/bin:/bin',HOME:root,LANG:'C',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
    GIT_ATTR_NOSYSTEM:'1',GIT_EXEC_PATH:process.env.GIT_EXEC_PATH};
  function git(args){return execFileSync(process.env.KT_INDEX_TEST_GIT,args,{cwd:repo,env,timeout:2000,maxBuffer:65536,stdio:['ignore','pipe','pipe']});}
  const check=()=>git(['check-attr','-z','text','eol','travel','custom','--','sample.txt','with space.txt','nested/sample.txt']);
  try{
    git(['init','-q']);writeFileSync(global,lower);writeFileSync(join(repo,'.gitattributes'),upper);
    git(['config','core.attributesFile',global]);const expected=check();
    writeFileSync(combined,merge([{role:'system-attributes',bytes:Buffer.from(lower)},{role:'global-attributes',bytes:Buffer.from(upper)}]));
    rmSync(join(repo,'.gitattributes'));git(['config','core.attributesFile',combined]);assert.deepEqual(check(),expected);
    // This oracle uses global + root worktree frames, which Git2.39 source
    // gives the same root match base and macro permission as external frames.
    // It does not attest the actual compiled system path or capture completeness.
    writeFileSync(join(repo,'nested','.gitattributes'),'*.txt text eol=lf\n');
    const nested=git(['check-attr','-z','text','eol','--','nested/sample.txt']).toString();
    assert.equal(nested,'nested/sample.txt\0text\0set\0nested/sample.txt\0eol\0lf\0');
  }finally{rmSync(root,{recursive:true,force:true});}
});
