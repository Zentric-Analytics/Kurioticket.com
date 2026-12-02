/** Await bounded callback completion and suppress the corresponding raw error event. */
export async function writeDiagnosticOutput(stdout, text, { milliseconds = 3500,
  schedule = (callback, delay) => { const timer = setTimeout(callback, delay); return () => clearTimeout(timer); },
} = {}) {
  let cancel, onError;
  try {
    await new Promise((resolve, reject) => {
      onError = reject; stdout.on?.('error', onError);
      cancel = schedule(() => reject(new Error('Diagnostic output deadline exceeded')), milliseconds);
      stdout.write(text, error => error ? reject(error) : resolve());
    });
  } finally {
    cancel?.();
    // Writable can emit error after its failed callback, in the next tick.
    if (onError) setImmediate(() => stdout.removeListener?.('error', onError));
  }
}
