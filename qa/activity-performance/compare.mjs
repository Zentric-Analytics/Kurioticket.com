import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Both source checkouts must have their dependencies and generated Prisma client.
// Seed the same dedicated disposable database using seed.sql. Run this script
// with the loopback DATABASE_URL and ACTIVITY_BENCH_BASELINE_SOURCE, optionally
// ACTIVITY_BENCH_CANDIDATE_SOURCE and ACTIVITY_BENCH_PAIR_SAMPLES.
const baselineSource = process.env.ACTIVITY_BENCH_BASELINE_SOURCE;
assert.ok(baselineSource, 'Set ACTIVITY_BENCH_BASELINE_SOURCE');
const candidateSource = process.env.ACTIVITY_BENCH_CANDIDATE_SOURCE ?? process.cwd();
const worker = fileURLToPath(new URL('./reader.mjs', import.meta.url));
const samples = Number(process.env.ACTIVITY_BENCH_PAIR_SAMPLES || 32);
const scenarios = process.argv.length > 2 ? process.argv.slice(2) : [
  'directory_first', 'directory_desktop_next', 'all_first', 'all_next',
  'all_customer', 'all_admin', 'pages_offset_80', 'pages_offset_6000',
];
assert.ok(Number.isSafeInteger(samples) && samples >= 1 && samples <= 256);
function openWorker(arm, source) {
  const child = spawn(process.execPath, [worker], {
    cwd: path.resolve(source),
    env: { ...process.env, JITI_TSCONFIG_PATHS: './tsconfig.json', JITI_JSX: 'true',
      ...(process.env.ACTIVITY_BENCH_PLANS ? { ACTIVITY_BENCH_PLANS: path.resolve(`${process.env.ACTIVITY_BENCH_PLANS}-${arm}.json`) } : {}) },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const messages = [];
  let take;
  let fail;
  let terminalError;
  readline.createInterface({ input: child.stdout }).on('line', line => {
    if (!line.startsWith('{"benchmarkWorker":true')) return;
    const message = JSON.parse(line);
    if (take) { const resolve = take; take = undefined; fail = undefined; resolve(message); }
    else messages.push(message);
  });
  function ended(error) {
    terminalError = error;
    fail?.(error);
  }
  child.on('error', ended);
  child.stdin.on('error', ended);
  child.on('exit', (code, signal) => ended(new Error(`${arm} exited with ${code ?? signal}`)));
  const receive = () => {
    if (messages.length) return Promise.resolve(messages.shift());
    if (terminalError) return Promise.reject(terminalError);
    return new Promise((resolve, reject) => {
      take = resolve;
      fail = reject;
    });
  };
  return { ready: receive(), ask: async task => { child.stdin.write(task+'\n'); return receive(); }, close: () => child.stdin.end('close\n') };
}
const baseline = openWorker('baseline', baselineSource);
const candidate = openWorker('candidate', candidateSource);
try {
  await Promise.all([baseline.ready, candidate.ready]);
  function quantile(values, q) {
    return Number([...values].sort((a,b)=>a-b)[Math.ceil(values.length*q)-1].toFixed(2));
  }
  for (const task of scenarios) {
    const before = [], after = [];
    let signature;
    let statementCounts;
    for (let i=0; i<samples+5; i++) {
      // Alternate arms within each warmup or measured pair to share the same
      // fixture, connection state and background CPU window.
      let a, b;
      if (i%2 === 0) { a=await baseline.ask(task); b=await candidate.ask(task); }
      else { b=await candidate.ask(task); a=await baseline.ask(task); }
      assert.equal(a.result,b.result,task+' output differs across versions');
      signature ??= a.result;
      assert.equal(a.result, signature);
      statementCounts = [a.statements,b.statements];
      if (i >= 5) { before.push(a.elapsed); after.push(b.elapsed); }
    }
    console.log(JSON.stringify({task,samples,result:signature,statements:statementCounts,baseline:{p50:quantile(before,.5),p95:quantile(before,.95)},candidate:{p50:quantile(after,.5),p95:quantile(after,.95)}}));
  }
} finally {
  baseline.close();
  candidate.close();
}
