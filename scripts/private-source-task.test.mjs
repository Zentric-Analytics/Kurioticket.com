import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn, fork } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { runPrivateSourceTask as run } from './lib/private-source-task.mjs';

const linux = process.platform === 'linux';
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'kt-source-task-'));
  return { root, module(body) { const file = join(root, 'task.mjs'); writeFileSync(file, body); return pathToFileURL(file); },
    close() { rmSync(root, { recursive: true, force: true }); } };
}
function live(pid) {
  try { const text = readFileSync(`/proc/${pid}/stat`, 'utf8'); return !['Z', 'X'].includes(text.slice(text.lastIndexOf(') ') + 2).split(' ')[0]); }
  catch (error) { if (error.code === 'ENOENT' || error.code === 'ESRCH') return false; throw error; }
}
function group(pid) {
  const text = readFileSync(`/proc/${pid}/stat`, 'utf8'), fields = text.slice(text.lastIndexOf(') ') + 2).split(' ');
  return { parent: Number(fields[1]), group: Number(fields[2]), session: Number(fields[3]) };
}
async function until(predicate, limit = 1500) {
  const end = performance.now() + limit;
  while (!predicate()) { if (performance.now() > end) throw Error('Synthetic control deadline'); await wait(10); }
}
test('rejects unsupported inputs before creating any worker', async () => {
  const taskModuleURL = new URL('./lib/private-source-task-supervisor.mjs', import.meta.url);
  assert.equal((await run(taskModuleURL, '{}', { timeoutMs: 2001 })).ok, false);
  assert.equal((await run(taskModuleURL, 'x'.repeat(65_537))).ok, false);
  assert.equal((await run(new URL('https://example.invalid/task'), '{}')).ok, false);
  let touched = false;
  assert.equal((await run(taskModuleURL, { toJSON() { touched = true; throw Error(); } })).ok, false);
  assert.equal(touched, false);
  assert.equal((await run(taskModuleURL, '"\ud800"')).ok, false);
});
test('does not start an already cancelled task', { skip: !linux }, async () => {
  const f = fixture();
  try {
    const task = f.module('export default () => { throw Error("must not run") };');
    const controller = new AbortController(); controller.abort();
    assert.deepEqual(await run(task, '{}', { signal: controller.signal }), { ok: false, reason: 'cancelled' });
  } finally { f.close(); }
});
test('returns bounded task result after group cleanup', { skip: !linux, timeout: 5000 }, async () => {
  const f = fixture();
  try { assert.deepEqual(await run(f.module('export default input => ({count: input.count, pid: process.pid > 1});'), '{"count":7}'),
    { ok: true, value: { count: 7, pid: true } }); }
  finally { f.close(); }
});
test('unresolved task without other handles remains supervised until timeout', { skip: !linux, timeout: 5000 }, async () => {
  const f = fixture();
  try { assert.deepEqual(await run(f.module('export default async()=>{await new Promise(()=>{});};'), '{}', {timeoutMs:500}),
    {ok:false,reason:'timeout'}); }
  finally { f.close(); }
});
test('escaped JSON surrogate preserves input semantics without malformed UTF8 transport', { skip: !linux, timeout: 5000 }, async () => {
  const f = fixture();
  try { assert.deepEqual(await run(f.module('export default input=>input;'), '"\\ud800"'), {ok:true,value:'\ud800'}); }
  finally { f.close(); }
});
test('BOM-prefixed input rejects before importing the task module',{skip:!linux,timeout:5000},async()=>{
  const f=fixture(),marker=join(f.root,'must-not-import');
  const task=f.module(`import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(marker)},'unexpected');export default()=>({});`);
  try {assert.deepEqual(await run(task,'\ufeff{}'),{ok:false,reason:'worker-failed'});assert.equal(existsSync(marker),false);}
  finally {f.close();}
});
test('BOM-prefixed result channel rejects rather than normalizing malformed protocol',{skip:!linux,timeout:5000},async()=>{
  const f=fixture(),task=f.module(`import {writeSync} from 'node:fs';export default()=>{writeSync(3,Buffer.from('\ufeff{"ok":true,"value":7}'));process.exit(0);};`);
  try {assert.deepEqual(await run(task,'{}'),{ok:false,reason:'worker-failed'});}finally {f.close();}
});
for (const mode of ['normal', 'timeout', 'busy', 'overflow', 'stderr-overflow', 'crash', 'supervisor-crash', 'throw', 'stream-error', 'logged', 'forged-crash']) {
  test('cleans synthetic TERM-ignoring descendant: ' + mode, { skip: !linux, timeout: 5000 }, async () => {
    const f = fixture(), pidFile = join(f.root, 'descendant');
    const bodies = { normal: 'child.unref();return {count:1};', timeout: 'await new Promise(()=>{});', busy: 'while(true){}',
      overflow: 'process.stdout.write(Buffer.alloc(70000));await new Promise(()=>{});',
      'stderr-overflow': 'process.stderr.write(Buffer.alloc(70000));await new Promise(()=>{});',
      crash: 'process.kill(process.pid,"SIGKILL");', 'supervisor-crash': 'process.kill(process.ppid,"SIGKILL");await new Promise(()=>{});',
      throw: 'throw Error("synthetic-private-exception-marker");',
      'stream-error': 'process.stdout.destroy(new Error("synthetic-private-stream-error"));await new Promise(resolve=>setImmediate(resolve));return {count:1};',
      logged: 'process.stdout.write("invalid-private-marker");child.unref();return {count:1};',
      'forged-crash': 'process.stdout.write(JSON.stringify({ok:true,value:{forged:true}}),()=>process.kill(process.pid,"SIGKILL"));await new Promise(()=>{});' };
    const task = f.module(`import {spawn} from 'node:child_process';import {writeFileSync} from 'node:fs';
      export default async () => {const child=spawn(process.execPath,['-e','process.on("SIGTERM",()=>{});process.stdout.write("ready");setInterval(()=>{},100)'],{stdio:['ignore','pipe','ignore']});
      await new Promise(resolve=>child.stdout.once('data',resolve));
      writeFileSync(${JSON.stringify(pidFile)},String(child.pid));${bodies[mode]}}`);
    try {
      const start = performance.now(), result = await run(task, '{}', { timeoutMs: ['timeout','busy'].includes(mode) ? 500 : 1500 });
      assert.ok(performance.now() - start < 2500);
      assert.equal(result.ok, ['normal','logged'].includes(mode));
      if (['timeout','busy'].includes(mode)) assert.equal(result.reason, 'timeout');
      if (mode.includes('overflow')) assert.equal(result.reason, 'output-bound');
      assert.equal(JSON.stringify(result).includes('private'), false);
      assert.ok(existsSync(pidFile), 'Task reached its synthetic child');
      const pid = Number(readFileSync(pidFile, 'utf8')); await until(() => !live(pid));
    } finally { f.close(); }
  });
}
for (const stream of ['stdout','stderr']) test('late inherited '+stream+' overflow cannot follow an accepted result', { skip: !linux, timeout: 5000 }, async () => {
  const f = fixture(), marker = join(f.root, 'late-child');
  const task = f.module(`import {spawn} from 'node:child_process';import {writeFileSync} from 'node:fs';
    export default()=>{const child=spawn(process.execPath,['-e','setTimeout(()=>{process.${stream}.write(Buffer.alloc(70000),()=>process.exit(0));},50)'],
      {stdio:['ignore',${stream==='stdout'?'"inherit"':'"ignore"'},${stream==='stderr'?'"inherit"':'"ignore"'}]});
      writeFileSync(${JSON.stringify(marker)},String(child.pid));return {count:1};};`);
  try {
    const result = await run(task, '{}', { timeoutMs: 1500 });
    assert.deepEqual(result, { ok: false, reason: 'output-bound' });
    const pid = Number(readFileSync(marker,'utf8')); await until(()=>!live(pid));
  } finally { f.close(); }
});
test('helper-held diagnostic pipe fails closed and is cleaned at timeout', { skip: !linux, timeout: 5000 }, async () => {
  const f = fixture(), marker = join(f.root, 'held-pipe');
  const task = f.module(`import {spawn} from 'node:child_process';import {writeFileSync} from 'node:fs';
    export default async()=>{const child=spawn(process.execPath,['-e','process.on("SIGTERM",()=>{});process.stdout.write("ready");setInterval(()=>{},100)'],
      {stdio:['ignore','inherit','ignore']});writeFileSync(${JSON.stringify(marker)},String(child.pid));return {count:1};};`);
  try {
    assert.deepEqual(await run(task, '{}', { timeoutMs: 500 }), { ok: false, reason: 'timeout' });
    const pid = Number(readFileSync(marker,'utf8')); await until(()=>!live(pid));
  } finally { f.close(); }
});
test('real Git index snapshot executes in the supervised non-detached worker', { skip: !linux || !process.env.KT_INDEX_TEST_GIT, timeout: 5000 }, async () => {
  const f = fixture();
  const captureURL = new URL('./lib/private-git-index-snapshot.mjs', import.meta.url);
  const task = f.module(`import {mkdirSync,writeFileSync} from 'node:fs';import {join} from 'node:path';import {execFileSync} from 'node:child_process';
    import {capturePrivateGitIndexSource,verifyPrivateGitIndexSource} from ${JSON.stringify(captureURL.href)};
    export default input=>{mkdirSync(input.root);const env={PATH:'/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_EXEC_PATH:input.exec};
      const git=args=>execFileSync(input.git,args,{cwd:input.root,env,encoding:'utf8',timeout:1000,maxBuffer:65536,stdio:['ignore','pipe','pipe']});
      const version=git(['--version']).trim();git(['init','-q']);writeFileSync(join(input.root,'synthetic'),'synthetic');git(['add','--','synthetic']);
      const path=join(input.root,'.git','index'),snapshot=capturePrivateGitIndexSource(path);verifyPrivateGitIndexSource(path,snapshot);
      return {version,entries:snapshot.format.entries,hasIpc:typeof process.send==='function'};};`);
  try {
    const input = JSON.stringify({root:join(f.root,'repo'),git:process.env.KT_INDEX_TEST_GIT,exec:process.env.GIT_EXEC_PATH});
    assert.deepEqual(await run(task, input), {ok:true,value:{version:'git version 2.39.5',entries:1,hasIpc:false}});
  } finally { f.close(); }
});
test('cancellation stops already running task and descendant', { skip: !linux, timeout: 5000 }, async () => {
  const f = fixture(), marker = join(f.root, 'running'), controller = new AbortController();
  const task = f.module(`import {writeFileSync} from 'node:fs';export default async()=>{writeFileSync(${JSON.stringify(marker)},String(process.pid));await new Promise(()=>{});};`);
  try {
    const pending = run(task, '{}', { signal: controller.signal }); await until(() => existsSync(marker));
    const pid = Number(readFileSync(marker, 'utf8')); controller.abort();
    assert.deepEqual(await pending, { ok: false, reason: 'cancelled' }); await until(() => !live(pid));
  } finally { f.close(); }
});
for (const mode of ['pending','busy','import-busy']) test('creator death cleans separate session during '+mode, { skip: !linux, timeout: 5000 }, async () => {
  const f = fixture(), marker = join(f.root, 'running');
  const setup=`const child=spawn(process.execPath,['-e','process.on("SIGTERM",()=>{});process.stdout.write("ready");setInterval(()=>{},100)'],{stdio:['ignore','pipe','ignore']});
    await new Promise(resolve=>child.stdout.once('data',resolve));
    writeFileSync(${JSON.stringify(marker)},JSON.stringify({task:process.pid,supervisor:process.ppid,descendant:child.pid}));`;
  const task = f.module(`import {writeFileSync} from 'node:fs';import {spawn} from 'node:child_process';`
    +(mode==='import-busy'?setup+'while(true){};export default()=>({});':`export default async()=>{${setup}${mode==='busy'?'while(true){}':'await new Promise(()=>{});'}};`));
  const controllerFile = join(f.root, 'creator.mjs');
  writeFileSync(controllerFile, `import {runPrivateSourceTask} from ${JSON.stringify(new URL('./lib/private-source-task.mjs', import.meta.url).href)};
    await runPrivateSourceTask(new URL(${JSON.stringify(task.href)}),'{}', {timeoutMs:2000});`);
  const creator = spawn(process.execPath, [controllerFile], { stdio: 'ignore' });
  try {
    await until(() => existsSync(marker)); const pids = JSON.parse(readFileSync(marker, 'utf8'));
    const supervisor = group(pids.supervisor), taskGroup = group(pids.task), descendant = group(pids.descendant);
    assert.equal(supervisor.parent, creator.pid);
    assert.equal(taskGroup.parent, pids.supervisor); assert.equal(descendant.parent, pids.task);
    for (const observed of [supervisor, taskGroup, descendant]) {
      assert.equal(observed.group, pids.supervisor); assert.equal(observed.session, pids.supervisor);
    }
    creator.kill('SIGKILL'); await until(() => !live(pids.supervisor) && !live(pids.task) && !live(pids.descendant));
  } finally { creator.kill('SIGKILL'); f.close(); }
});
test('startup creator mismatch rejects before importing task code', { skip: !linux, timeout: 5000 }, async () => {
  const f = fixture(), marker = join(f.root, 'must-not-exist');
  const task = f.module(`import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(marker)},'unexpected');export default()=>({});`);
  const child = fork(new URL('./lib/private-source-task-supervisor.mjs', import.meta.url), ['1', task.href],
    { detached: true, execArgv: [], stdio: ['pipe', 'ignore', 'ignore', 'ipc'], env: { PATH: '/usr/bin:/bin' } });
  try {
    await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
    assert.equal(existsSync(marker), false);
  } finally { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); f.close(); }
});
