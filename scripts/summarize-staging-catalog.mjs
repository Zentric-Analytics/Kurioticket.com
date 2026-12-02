import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseCatalogArguments, resolveCatalogContext } from './lib/staging-catalog-context.mjs';
import { readPrivateCatalogCapture } from './lib/private-catalog-capture.mjs';
import { summarizeCatalogCapture, parseCatalogCaptureSummary } from './lib/catalog-capture-summary.mjs';
import { canonicalJson } from './lib/catalog-artifact.mjs';
import { writeDiagnosticOutput } from './lib/diagnostic-output.mjs';
import { runCatalogProcess } from './staging-catalog-readonly.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export function parseCaptureSummaryArguments(argv) {
  const base = [], special = {};
  for (let i = 0; i < argv.length; i++) {
    if (['--capture-directory', '--exit-code'].includes(argv[i])) {
      const key = argv[i]; assert.ok(!Object.hasOwn(special, key));
      assert.equal(typeof argv[i + 1], 'string'); special[key] = argv[++i];
    } else base.push(argv[i]);
  }
  const args = parseCatalogArguments(base); assert.equal(args.check, false);
  assert.equal(typeof special['--capture-directory'], 'string'); assert.equal(special['--exit-code'], '0');
  return { args, directory: special['--capture-directory'], exitStatus: 0 };
}

/** No database import/connection and no environment reads or output on import. */
export async function runCaptureSummaryCli({ argv = process.argv.slice(2), env = process.env,
  execute = (program, args) => execFileSync(program, args, { cwd: root, encoding: 'utf8', maxBuffer: 65536, timeout: 2000 }),
  loadContext = resolveCatalogContext,
  ownerUid = () => process.getuid?.(), readCapture = readPrivateCatalogCapture,
  stdout = process.stdout, stderr = process.stderr, outputOptions,
} = {}) {
  try {
    const { args, directory, exitStatus } = parseCaptureSummaryArguments(argv);
    const context = await loadContext(args, env, execute);
    const expected = { mode: context.mode, sourceSha: context.sourceSha, sourceTree: context.sourceTree, databaseResource: context.resource };
    const captured = readCapture(directory, { ownerUid: ownerUid(), exitStatus });
    const summary = summarizeCatalogCapture(captured.bytes, expected, captured.evidence);
    const text = `${canonicalJson(summary)}\n`;
    parseCatalogCaptureSummary(Buffer.from(text));
    await writeDiagnosticOutput(stdout, text, outputOptions);
    return 0;
  } catch {
    stderr.write('CATALOG_SUMMARY_FAILED\n'); return 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const status = await runCatalogProcess({ run: runCaptureSummaryCli });
  if (status !== 0) process.exit(1);
}
