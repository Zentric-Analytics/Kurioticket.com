import { writeSync, closeSync } from 'node:fs';

// Non-detached task process inside the supervisor's owned session. Only FD3
// carries a result; task stdout/stderr are separate bounded diagnostic streams.
let bytes = 0, chunks = [];
// An unresolved async task is still running even when it temporarily owns no
// event-loop handles. Only explicit completion or group supervision ends it.
setInterval(() => {}, 1000);
function fail() { process.exit(1); }
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
process.stdin.on('error', fail);
process.stdin.on('data', chunk => {
  bytes += chunk.length;
  if (bytes > 65_536) fail(); else chunks.push(chunk);
});
process.stdin.once('end', async () => {
  try {
    const input = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, bytes)));
    chunks = [];
    const task = await import(process.argv[2]);
    if (typeof task.default !== 'function') fail();
    const value = await task.default(input), serialized = JSON.stringify({ ok: true, value });
    if (typeof serialized !== 'string' || serialized.length > 65_536) fail();
    const result = Buffer.from(serialized);
    if (result.length > 65_536) fail();
    let offset = 0;
    while (offset < result.length) { const count = writeSync(3, result, offset, result.length - offset); if (!count) fail(); offset += count; }
    closeSync(3); process.exit(0);
  } catch { fail(); }
});
