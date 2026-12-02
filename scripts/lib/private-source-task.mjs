import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';

const supervisor = new URL('./private-source-task-supervisor.mjs', import.meta.url);
function rejected(reason) { return Object.freeze({ ok: false, reason }); }

/**
 * Internal trusted-module runner, not an arbitrary-code/RPC interface. It gives
 * the future source adapter one owned Linux session for synchronous filesystem
 * work and non-detached Git children. Task modules must bound input-dependent
 * allocations and never create detached descendants. Simultaneous creator and
 * supervisor loss, hostile code escape and uninterruptible kernel I/O are not
 * solved by process-group signalling.
 */
export function runPrivateSourceTask(module, serialized, { timeoutMs = 2000, signal } = {}) {
  try {
    if (process.platform !== 'linux' || !(module instanceof URL) || module.protocol !== 'file:'
      || module.search || module.hash || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2000
      || (signal !== undefined && !(signal instanceof AbortSignal))) return Promise.resolve(rejected('unsupported'));
    // Callers supply already serialized bounded data; no getters/toJSON run
    // here before process supervision begins.
    if (typeof serialized !== 'string' || serialized.length > 65_536 || !serialized.isWellFormed() || Buffer.byteLength(serialized) > 65_536)
      return Promise.resolve(rejected('input-bound'));
    if (signal?.aborted) return Promise.resolve(rejected('cancelled'));
  } catch { return Promise.resolve(rejected('input-bound')); }
  return new Promise(resolve => {
    let child, reason, size = 0, errorBytes = 0, chunks = [], exited = false, settled = false, completion;
    let watchdog, escalation, cleanupDeadline;
    function groupSignal(name) {
      if (!Number.isSafeInteger(child?.pid) || child.pid <= 1) return;
      try { process.kill(-child.pid, name); } catch (error) { if (error.code !== 'ESRCH') reason ??= 'cleanup-failed'; }
    }
    function finish() {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog); clearTimeout(escalation); clearTimeout(cleanupDeadline);
      signal?.removeEventListener('abort', abort);
      child?.stdin?.destroy(); child?.stdout?.destroy(); child?.stderr?.destroy();
      child?.removeAllListeners('message');
      if (child?.connected) child.disconnect();
      child?.unref();
      if (!exited) reason ??= 'cleanup-timeout';
      let result;
      if (!reason) {
        try {
          const buffer = Buffer.concat(chunks, size);
          if (!completion || completion.bytes !== size || completion.digest !== createHash('sha256').update(buffer).digest('hex')) throw Error();
          const value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer));
          if (!value || Object.keys(value).length !== 2 || value.ok !== true || !Object.hasOwn(value, 'value')) throw Error();
          result = Object.freeze({ ok: true, value: value.value });
        } catch { reason = 'worker-failed'; }
      }
      resolve(result ?? rejected(reason));
    }
    function stop(cause) {
      if (settled) return;
      reason ??= cause;
      groupSignal('SIGTERM');
      escalation ??= setTimeout(() => groupSignal('SIGKILL'), 100);
      cleanupDeadline ??= setTimeout(() => { groupSignal('SIGKILL'); finish(); }, 500);
    }
    function abort() { stop('cancelled'); }
    try {
      child = fork(supervisor, [String(process.pid), module.href], {
        detached: true, execArgv: [], env: { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' },
        stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      });
      child.on('message', message => {
        if (message?.type === 'complete' && Object.keys(message).length === 3 && !completion
          && Number.isInteger(message.bytes) && message.bytes >= 0 && message.bytes <= 65_536
          && typeof message.digest === 'string' && /^[a-f0-9]{64}$/.test(message.digest)) completion = message;
        else if (message?.type === 'failed' && Object.keys(message).length === 2
          && ['input-bound', 'output-bound', 'spawn-failed', 'worker-failed'].includes(message.reason)) stop(message.reason);
        else stop('unexpected-ipc');
      });
      child.stdout.on('data', chunk => {
        const keep = Math.min(chunk.length, 65_536 - size);
        if (keep > 0) { chunks.push(chunk.subarray(0, keep)); size += keep; }
        if (keep !== chunk.length) stop('output-bound');
      });
      child.stderr.on('data', chunk => { errorBytes += chunk.length; if (errorBytes > 65_536) stop('output-bound'); });
      child.stdout.on('error', () => stop('worker-failed'));
      child.stderr.on('error', () => stop('worker-failed'));
      child.stdin.on('error', () => stop('worker-failed'));
      child.once('error', () => stop('spawn-failed'));
      child.once('exit', (code, signal) => {
        exited = true;
        if (code !== null || signal !== 'SIGKILL') reason ??= 'worker-failed';
        clearTimeout(watchdog);
        // Also clean a surviving helper if the supervisor crashed before its
        // own cleanup. Every negative PID was created by this invocation.
        groupSignal('SIGKILL');
        cleanupDeadline ??= setTimeout(() => { reason ??= 'cleanup-timeout'; finish(); }, 500);
      });
      child.once('close', finish);
      watchdog = setTimeout(() => stop('timeout'), timeoutMs);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      child.stdin.end(serialized);
    } catch { stop('spawn-failed'); }
  });
}
