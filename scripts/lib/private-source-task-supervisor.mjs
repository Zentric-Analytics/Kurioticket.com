import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Internal child entry point, never an operator-facing command. The creator
// alone creates this detached session; do not accept an arbitrary group/PID.
let owned = false, stopping = false, completed = false;
function stop() {
  if (stopping) return;
  stopping = true;
  if (!owned) process.exit(1);
  // Install our TERM handler before signalling the group. Keep the supervisor
  // alive to enforce KILL even when a child ignores TERM or the creator dies.
  setTimeout(() => {
    try { process.kill(-process.pid, 'SIGKILL'); } catch { process.exit(1); }
  }, 100);
  try { process.kill(-process.pid, 'SIGTERM'); } catch { process.exit(1); }
}
function fail(reason = 'worker-failed') {
  if (stopping) return;
  if (process.connected) { try { process.send({ type: 'failed', reason }); } catch { /* no raw diagnostic */ } }
  stop();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('disconnect', stop);
process.on('uncaughtException', () => fail());
process.on('unhandledRejection', () => fail());

try {
  const creator = Number(process.argv[2]), taskModule = new URL(process.argv[3]);
  if (process.platform !== 'linux' || !process.connected || !Number.isSafeInteger(creator)
    || creator <= 1 || process.ppid !== creator || taskModule.protocol !== 'file:' || taskModule.search || taskModule.hash) throw Error();
  const stat = readFileSync('/proc/self/stat', 'utf8');
  if (stat.length > 4096) throw Error();
  const fields = stat.slice(stat.lastIndexOf(') ') + 2).split(' ');
  if (Number(fields[2]) !== process.pid || Number(fields[3]) !== process.pid) throw Error();
  owned = true;
  setInterval(() => { if (process.ppid !== creator || !process.connected) stop(); }, 25);
  let bytes = 0, chunks = [];
  process.stdin.on('data', chunk => {
    if (stopping) return;
    bytes += chunk.length;
    if (bytes > 65_536) { chunks = []; fail('input-bound'); } else chunks.push(chunk);
  });
  process.stdin.once('error', () => fail());
  process.stdin.once('end', () => {
    if (stopping || process.ppid !== creator || !process.connected) { stop(); return; }
    try {
      // Potentially blocking import/filesystem/Git work stays in a separate
      // non-detached child. This supervisor remains responsive to creator loss.
      const worker = spawn(process.execPath, [fileURLToPath(new URL('./private-source-task-worker.mjs', import.meta.url)), taskModule.href], {
        detached: false, env: { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' },
        stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
      });
      let resultBytes = 0, resultChunks = [], logs = 0, errors = 0, successfulExit = false, resultEnded = false, workerClosed = false;
      function complete() {
        if (stopping || completed || !successfulExit || !resultEnded || !workerClosed) return;
        try {
          const result = Buffer.concat(resultChunks, resultBytes);
          const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(result));
          if (!parsed || Object.keys(parsed).length !== 2 || parsed.ok !== true || !Object.hasOwn(parsed, 'value')) throw Error();
          completed = true;
          const control = { type: 'complete', bytes: resultBytes, digest: createHash('sha256').update(result).digest('hex') };
          const delivery = setTimeout(stop, 100);
          process.stdout.write(result, () => {
            if (stopping || !process.connected) { stop(); return; }
            process.send(control, error => { clearTimeout(delivery); if (error) fail(); else stop(); });
          });
        } catch { fail(); }
      }
      worker.stdout.on('data', chunk => { logs += chunk.length; if (logs > 65_536) fail('output-bound'); });
      worker.stderr.on('data', chunk => { errors += chunk.length; if (errors > 65_536) fail('output-bound'); });
      worker.stdio[3].on('data', chunk => {
        if (stopping) return;
        resultBytes += chunk.length;
        if (resultBytes > 65_536) { resultChunks = []; fail('output-bound'); } else resultChunks.push(chunk);
      });
      worker.stdio[3].once('end', () => { resultEnded = true; complete(); });
      for (const stream of [worker.stdin, worker.stdout, worker.stderr, worker.stdio[3]]) stream.once('error', () => fail());
      worker.once('error', () => fail('spawn-failed'));
      worker.once('exit', (code, signal) => {
        if (code !== 0 || signal) fail(); else { successfulExit = true; complete(); }
      });
      // exit may precede remaining diagnostic data/errors. Never publish a
      // success until all worker streams close; inherited helper pipes can
      // therefore fail closed under the creator's existing timeout.
      worker.once('close', () => { workerClosed = true; complete(); });
      worker.stdin.end(Buffer.concat(chunks, bytes)); chunks = [];
    } catch { fail(); }
  });
} catch { stop(); }
