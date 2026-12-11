import { newAsyncContext } from 'quickjs-emscripten';

// The guest receives only JSON and numeric IDs. Credentials, OS APIs and the
// remote transport belong to the host. No module loader is installed.
export async function evaluate(source, read, { timeoutMs = 8000 } = {}) {
  if (Buffer.byteLength(source) > 16384) throw new Error('Program exceeds 16 KiB.');
  const vm = await newAsyncContext();
  const signal = AbortSignal.timeout(timeoutMs);
  const deadline = performance.now() + timeoutMs;
  vm.runtime.setMemoryLimit(12 << 20);
  vm.runtime.setMaxStackSize(256 << 10);
  vm.runtime.setInterruptHandler(() => performance.now() >= deadline);
  let calls = 0;
  let complete = true;
  const start = performance.now();
  try {
    for (const name of ['board', 'card']) {
      const fn = vm.newAsyncifiedFunction(name, async (...args) => {
        if (args.length !== (name === 'card' ? 1 : 0)) throw new Error('Unexpected arguments.');
        const id = name === 'card' && vm.typeof(args[0]) === 'number' ? vm.getNumber(args[0]) : undefined;
        if (name === 'card' && (!Number.isSafeInteger(id) || id < 1)) throw new Error('Expected a positive card ID.');
        if (calls >= 20 || signal.aborted) { complete = false; throw new Error('Read budget exceeded.'); }
        calls++;
        try {
          const data = await read(name, id, signal);
          if (data.nextCursor || data.complete === false) complete = false;
          const json = JSON.stringify(data);
          if (Buffer.byteLength(json) > 512 * 1024) throw new Error('Read exceeds 512 KiB.');
          return vm.newString(json);
        } catch { complete = false; throw new Error('Scoped read failed or exceeded its budget.'); }
      });
      fn.consume(handle => vm.setProp(vm.global, name, handle));
    }
    const expression = 'JSON.stringify((() => {\n' + source + '\n})())';
    const result = await vm.evalCodeAsync(expression, 'query.js', { type: 'global' });
    if (result.error) { result.error.dispose(); throw new Error('Query failed or exceeded its budget.'); }
    const json = result.value.consume(value => vm.typeof(value) === 'string' ? vm.getString(value) : undefined);
    if (json === undefined || Buffer.byteLength(json) > 16384) throw new Error('Expected a JSON result of at most 16 KiB.');
    return { result: JSON.parse(json), complete, reads: calls, outputBytes: Buffer.byteLength(json), elapsedMs: Math.round(performance.now() - start) };
  } finally { vm.dispose(); }
}
