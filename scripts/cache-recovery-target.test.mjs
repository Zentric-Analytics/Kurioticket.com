import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

const networkGuard = "data:text/javascript," + encodeURIComponent(
  'import net from "node:net"; net.Socket.prototype.connect = function () { throw Error("NETWORK_FORBIDDEN"); };');
const password = "private-fixture-password";
for (const [name, mode, url] of [
  ["remote host", "capture", `postgresql://fixture:${password}@db.example.invalid:5432/kurioticket_cache_test`],
  ["wrong source database", "capture", `postgresql://fixture:${password}@127.0.0.1:5432/important_database`],
  ["source as restore target", "verify", `postgresql://fixture:${password}@127.0.0.1:5432/kurioticket_cache_test`],
  ["query override", "capture", `postgresql://fixture:${password}@127.0.0.1:5432/kurioticket_cache_test?host=db.example.invalid&password=${password}`],
  ["fragment", "capture", `postgresql://fixture:${password}@127.0.0.1:5432/kurioticket_cache_test#${password}`],
  ["wrong protocol", "capture", `https://fixture:${password}@127.0.0.1:5432/kurioticket_cache_test`],
  ["malformed URL", "capture", `postgresql://${password}[@`],
]) {
  test(`recovery reader rejects ${name} without network or credential output`, () => {
    const result = spawnSync(process.execPath, ["--import", networkGuard, "--import", "jiti/register",
      "scripts/cache-recovery.integration.ts", mode, "unused-synthetic-recovery-expectation.json"], {
      encoding: "utf8", timeout: 15_000,
      env: { ...process.env, DATABASE_URL: url, JITI_TSCONFIG_PATHS: "./tsconfig.json" },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    const output = result.stdout + result.stderr;
    assert.match(output, /Only the|Connection query overrides|disposable database target/);
    assert.doesNotMatch(output, /NETWORK_FORBIDDEN/);
    assert.equal(output.includes(password), false, "Rejected targets must not echo credentials");
  });
}
