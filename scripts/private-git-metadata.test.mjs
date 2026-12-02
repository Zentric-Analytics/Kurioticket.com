import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, renameSync, symlinkSync, linkSync, readdirSync,
  statSync, truncateSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { pathToFileURL } from 'node:url';
import { capturePrivateGitMetadata as capture, verifyPrivateGitMetadata as verify, withPrivateGitMetadata as scope } from './lib/private-git-metadata.mjs';
import { runPrivateSourceTask } from './lib/private-source-task.mjs';

const enabled = process.platform === 'linux' && !!process.env.KT_INDEX_TEST_GIT;
async function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), 'kt-git-metadata-')), repo = join(root, 'repo'); mkdirSync(repo);
  const env = { PATH: '/usr/bin:/bin', HOME: root, LANG: 'C', LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_EXEC_PATH: process.env.GIT_EXEC_PATH };
  function git(args) { return execFileSync(process.env.KT_INDEX_TEST_GIT, args,
    { cwd: repo, env, timeout: 2000, maxBuffer: 65536, stdio: ['ignore', 'pipe', 'pipe'] }); }
  try {
    assert.equal(git(['--version']).toString().trim(), 'git version 2.39.5');
    git(['init', '-q']); writeFileSync(join(repo, 'synthetic'), 'synthetic'); git(['add', '--', 'synthetic']);
    await run({ root, repo, git, gitdir: join(repo, '.git') });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const rejects = root => assert.throws(() => capture(root), { message: 'SOURCE_GIT_METADATA_UNSUPPORTED' });

test('real Git metadata inventory is stable and leaves source index and lock state unchanged', { skip: !enabled }, () => fixture(({ repo, gitdir }) => {
  const indexPath = join(gitdir, 'index'), before = statSync(indexPath, { bigint: true }), bytes = readFileSync(indexPath);
  const snapshot = capture(repo); verify(repo, snapshot);
  assert.ok(snapshot.entries > 10 && snapshot.objects > 0 && snapshot.hashedBytes < 8_388_608);
  assert.deepEqual(Object.keys(snapshot.files).sort(), ['HEAD', 'config', 'index']);
  assert.deepEqual(snapshot.files.index.bytes, bytes); assert.ok(Object.isFrozen(snapshot.files));
  const after = statSync(indexPath, { bigint: true });
  for (const key of ['dev','ino','size','mtimeNs','ctimeNs']) assert.equal(before[key], after[key]);
  assert.throws(() => statSync(join(gitdir, 'index.lock')), { code: 'ENOENT' });
}));
test('metadata content changes and retained selected-buffer mutation invalidate prior evidence', { skip: !enabled }, () => fixture(({ repo, gitdir }) => {
  const snapshot = capture(repo); snapshot.files.HEAD.bytes[0] ^= 1;
  assert.throws(() => verify(repo, snapshot), /SOURCE_GIT_METADATA_UNSUPPORTED/);
  const next = capture(repo); writeFileSync(join(gitdir, 'config'), Buffer.concat([next.files.config.bytes, Buffer.from('\n')]));
  assert.throws(() => verify(repo, next), /SOURCE_GIT_METADATA_UNSUPPORTED/);
}));
test('object files are stat-bound rather than read or retained as snapshot bytes', { skip: !enabled }, () => fixture(({ repo, gitdir }) => {
  const object = join(gitdir, 'objects', 'synthetic-pack'); writeFileSync(object, ''); truncateSync(object, 16_777_216);
  const snapshot = capture(repo);
  assert.ok(snapshot.hashedBytes < 1_048_576); assert.ok(snapshot.objects >= 2);
  writeFileSync(object, 'changed');
  assert.throws(() => verify(repo, snapshot), /SOURCE_GIT_METADATA_UNSUPPORTED/);
}));
test('object change rejects with old mtime restored, without claiming object-integrity verification', { skip: !enabled }, () => fixture(({ repo, gitdir }) => {
  const object = join(gitdir, 'objects', 'synthetic-object'); writeFileSync(object, 'one'); utimesSync(object, 1796200713, 1796200713);
  const before = capture(repo); writeFileSync(object, 'two'); utimesSync(object, 1796200713, 1796200713);
  assert.throws(() => verify(repo, before), /SOURCE_GIT_METADATA_UNSUPPORTED/);
}));
for (const name of ['index.lock','commondir','config.worktree','worktrees','shallow','info/grafts','info/attributes',
  'objects/info/alternates','objects/info/http-alternates','refs/replace','objects/pack/synthetic.promisor']) {
  test('rejects unsupported repository view: '+name, { skip: !enabled }, () => fixture(({ repo, gitdir }) => {
    writeFileSync(join(gitdir, name), 'synthetic'); rejects(repo);
  }));
}
test('rejects root and metadata symlinks, hardlinks and Git-directory indirection', { skip: !enabled }, () => fixture(({ root, repo, gitdir }) => {
  symlinkSync(repo, join(root, 'alias')); rejects(join(root, 'alias'));
  symlinkSync('missing', join(gitdir, 'dangling')); rejects(repo); rmSync(join(gitdir, 'dangling'));
  linkSync(join(gitdir, 'config'), join(gitdir, 'config-copy')); rejects(repo); rmSync(join(gitdir, 'config-copy'));
  renameSync(gitdir, join(root, 'git-store')); writeFileSync(gitdir, 'gitdir: ../git-store\n'); rejects(repo);
}));
test('rejects non-ASCII metadata names and oversized non-object data, closing every owned FD', { skip: !enabled }, () => fixture(({ repo, gitdir }) => {
  const count = () => readdirSync('/proc/self/fd').length;
  const before = count(); writeFileSync(join(gitdir, 'non-ascii-é'), 'synthetic'); rejects(repo); assert.equal(count(), before);
  rmSync(join(gitdir, 'non-ascii-é')); writeFileSync(join(gitdir, 'large'), ''); truncateSync(join(gitdir, 'large'), 1_048_577);
  rejects(repo); assert.equal(count(), before);
}));
test('unsupported root representations fail with fixed diagnostics', { skip: process.platform !== 'linux' }, () => {
  for (const root of ['/', 'relative', '/tmp/../tmp', '/tmp/a\nb', '/'+Array(65).fill('a').join('/'), '/'+ 'a'.repeat(4096), null]) rejects(root);
});
test('aggregate non-object byte budget rejects before unbounded retention', { skip: !enabled }, () => fixture(({ repo, gitdir }) => {
  const bytes = Buffer.alloc(1_048_576);
  for (let i = 0; i < 9; i++) writeFileSync(join(gitdir, 'synthetic-'+i), bytes);
  const count = readdirSync('/proc/self/fd').length; rejects(repo);
  assert.equal(readdirSync('/proc/self/fd').length, count);
}));
test('directory enumeration budget and injected read failure close iterator and descriptors', { skip: !enabled }, () => fixture(({ repo }) => {
  for (const mode of ['count','read-error','close-error']) {
    const count = readdirSync('/proc/self/fd').length; let reads = 0, closes = 0;
    const replacement = mock.method(fs, 'opendirSync', () => ({
      readSync() { reads++; if (mode==='read-error') throw Error('synthetic-private-read-marker');
        return mode==='count'?{name:'synthetic-'+reads}:null; },
      closeSync() { closes++; if (mode==='close-error') throw Error('synthetic-private-close-marker'); },
    }));
    syncBuiltinESMExports();
    try { rejects(repo); assert.equal(closes,1); assert.ok(reads<=100_001); }
    finally { replacement.mock.restore(); syncBuiltinESMExports(); }
    assert.equal(readdirSync('/proc/self/fd').length, count);
  }
}));
test('root pathname replacement during traversal rejects the anchored original snapshot', { skip: !enabled }, () => fixture(({ root, repo }) => {
  const original = fs.opendirSync; let replaced = false;
  const count = readdirSync('/proc/self/fd').length;
  const replacement = mock.method(fs, 'opendirSync', (...args) => {
    const iterator = original(...args);
    if (!replaced) { replaced = true; renameSync(repo,join(root,'original-repo')); mkdirSync(repo); }
    return iterator;
  });
  syncBuiltinESMExports();
  try { rejects(repo); assert.equal(replaced,true); }
  finally { replacement.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(readdirSync('/proc/self/fd').length,count);
}));
test('file read and terminal close errors stay fixed and do not leak or double-close descriptors', { skip: !enabled }, () => fixture(({ repo }) => {
  for (const mode of ['read','close']) {
    const count = readdirSync('/proc/self/fd').length, original = fs.closeSync, closed = new Set();
    const close = mock.method(fs,'closeSync',fd=>{
      assert.equal(closed.has(fd),false);closed.add(fd);original(fd);
      if (mode==='close' && closed.size===1) throw Error('synthetic-private-close-marker');
    });
    const read = mode==='read'?mock.method(fs,'readSync',()=>{throw Error('synthetic-private-read-marker');}):null;
    syncBuiltinESMExports();
    try { rejects(repo); assert.ok(closed.size>1); }
    finally { close.mock.restore();read?.mock.restore();syncBuiltinESMExports(); }
    assert.equal(readdirSync('/proc/self/fd').length,count);
  }
}));
test('synchronous scope retains physical root, Git and object descriptors until post-validation', { skip: !enabled }, () => fixture(({ repo }) => {
  const before = readdirSync('/proc/self/fd').length;
  const value = scope(repo,(snapshot,lease)=>{
    assert.deepEqual(readFileSync(lease.gitPath+'/HEAD'),snapshot.files.HEAD.bytes);
    assert.equal(readFileSync(lease.worktreePath+'/synthetic','utf8'),'synthetic');
    assert.ok(statSync(lease.objectsPath).isDirectory());
    return {entries:snapshot.entries};
  });
  assert.ok(value.entries>10);assert.equal(readdirSync('/proc/self/fd').length,before);
}));
test('unrelated shared-ancestor sibling changes do not invalidate the repository identity',{skip:!enabled},()=>fixture(({repo})=>{
  const original=fs.openSync;let injected=0;
  const patched=mock.method(fs,'openSync',function(path,...args){
    const fd=original.call(this,path,...args);
    if(/^\/proc\/self\/fd\/\d+\/tmp$/.test(String(path))){
      const sibling=mkdtempSync('/tmp/kt-unrelated-ancestor-');rmSync(sibling,{recursive:true});injected++;
    }
    return fd;
  });syncBuiltinESMExports();
  try{assert.ok(scope(repo,snapshot=>snapshot.entries)>10);assert.ok(injected>=2);}
  finally{patched.mock.restore();syncBuiltinESMExports();}
}));
test('Git 2.39.5 subprocesses can read the held worktree, index and object-store anchors', { skip: !enabled }, () => fixture(({ repo,git,gitdir }) => {
  const oid=git(['hash-object','synthetic']).toString().trim(), before=readFileSync(join(gitdir,'index'));
  assert.match(oid,/^[a-f0-9]{40}$/);
  scope(repo,(_snapshot,lease)=>{
    const env={PATH:'/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_EXEC_PATH:process.env.GIT_EXEC_PATH,
      GIT_DIR:lease.gitPath,GIT_WORK_TREE:lease.worktreePath,GIT_OBJECT_DIRECTORY:lease.objectsPath};
    const execute=args=>execFileSync(process.env.KT_INDEX_TEST_GIT,args,{cwd:lease.worktreePath,env,encoding:'utf8',timeout:1000,maxBuffer:65536,stdio:['ignore','pipe','pipe']});
    assert.equal(execute(['cat-file','-t',oid]).trim(),'blob');
    assert.match(execute(['ls-files','--stage']),/^100644 [a-f0-9]{40} 0\tsynthetic\n$/);
    return {count:1};
  });
  assert.deepEqual(readFileSync(join(gitdir,'index')),before);
}));
test('scope reads original physical worktree after pathname replacement, then rejects changed source', { skip: !enabled }, () => fixture(({ root,repo }) => {
  const count = readdirSync('/proc/self/fd').length; let invoked = false;
  assert.throws(()=>scope(repo,(snapshot,lease)=>{
    invoked=true;renameSync(repo,join(root,'original-repo'));mkdirSync(repo);writeFileSync(join(repo,'synthetic'),'replacement');
    assert.equal(readFileSync(lease.worktreePath+'/synthetic','utf8'),'synthetic');
    return {entries:snapshot.entries};
  }),/SOURCE_GIT_METADATA_UNSUPPORTED/);
  assert.equal(invoked,true);assert.equal(readdirSync('/proc/self/fd').length,count);
}));
test('scope rejects changed metadata, mutable snapshot bytes and async return values', { skip: !enabled }, () => fixture(({ repo,gitdir }) => {
  assert.throws(()=>scope(repo,snapshot=>{snapshot.files.HEAD.bytes[0]^=1;return {}; }),/SOURCE_GIT_METADATA_UNSUPPORTED/);
  assert.throws(()=>scope(repo,()=>Promise.resolve({})),/SOURCE_GIT_METADATA_UNSUPPORTED/);
  assert.throws(()=>scope(repo,()=>{writeFileSync(join(gitdir,'config'),'changed');return {}; }),/SOURCE_GIT_METADATA_UNSUPPORTED/);
}));
test('invalid async continuation is not cancelled but its later native rejection is observed', { skip: !enabled }, () => fixture(async ({repo}) => {
  let continued=false;
  assert.throws(()=>scope(repo,async()=>{
    await new Promise(resolve=>setImmediate(resolve));continued=true;throw Error('synthetic-private-async-marker');
  }),/SOURCE_GIT_METADATA_UNSUPPORTED/);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(continued,true);
}));
test('4234 synthetic object-file inventory verifies inside the supervised task budget', { skip: !enabled, timeout: 10000 }, async t => fixture(async ({ root, repo, gitdir }) => {
  const fanout = join(gitdir,'objects','synthetic-inventory'); mkdirSync(fanout);
  for (let i=0;i<4234;i++) writeFileSync(join(fanout,String(i).padStart(5,'0')),'synthetic');
  const taskFile = join(root,'metadata-task.mjs'), source = new URL('./lib/private-git-metadata.mjs',import.meta.url);
  writeFileSync(taskFile,`import {withPrivateGitMetadata} from ${JSON.stringify(source.href)};
    export default input=>{const start=performance.now(),stats=withPrivateGitMetadata(input.root,snapshot=>
      ({entries:snapshot.entries,objects:snapshot.objects,hashedBytes:snapshot.hashedBytes,inventoryBytes:snapshot.inventoryBytes}));
      return {...stats,metadataMs:performance.now()-start};};`);
  const start = performance.now(), result = await runPrivateSourceTask(pathToFileURL(taskFile),JSON.stringify({root:repo}));
  assert.equal(result.ok,true); assert.ok(result.value.objects>=4234); assert.ok(result.value.hashedBytes<1_048_576);
  assert.ok(performance.now()-start<2500);
  t.diagnostic(JSON.stringify({scope:'Local repeated synthetic object-file inventory; not realistic object diversity, Render capacity or source acceptance',...result.value,totalMs:performance.now()-start}));
}));
