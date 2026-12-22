import { usageChange, type Change } from './usage.js';
import variant from '@jitl/quickjs-singlefile-cjs-release-asyncify';
import { newQuickJSAsyncWASMModuleFromVariant } from 'quickjs-emscripten-core';
import type { Runtime } from './runtime.js';

// Each of these server tools resolves or checks its target against boardId.
const reads = new Set(['get_board', 'get_card', 'get_card_context', 'list_comments', 'list_archived_cards']);
const writes = new Set(['move_card', 'start_card', 'submit_card', 'set_card_task', 'create_card', 'update_card', 'add_comment', 'set_card_property_value', 'archive_card', 'restore_card', 'set_agent_status', 'clear_agent_status', 'finish_agent_run']);
type WriteReceipt = { tool: string; cardId?: number; outcome: 'confirmed' | 'unconfirmed' };

export async function runCode(source: string, runtime: Pick<Runtime, 'callTool'>, boardId: number, allowWrite: boolean, signal: AbortSignal, onWrite?: (change:Change)=>void, defaultProfileId?:string) {
  if (Buffer.byteLength(source) > 16384) throw new Error('Program exceeds 16 KiB.');
  const module = await newQuickJSAsyncWASMModuleFromVariant(variant.default);
  const vm = module.newContext();
  vm.runtime.setMemoryLimit(12 << 20);
  vm.runtime.setMaxStackSize(256 << 10);
  // A CPU-bound guest prevents the event loop from delivering the abort event.
  const deadline = performance.now() + 8000;
  vm.runtime.setInterruptHandler(() => signal.aborted || performance.now() >= deadline);
  const receipts: WriteReceipt[] = [];
  let calls = 0;
  let complete = true;
  let failure: string | undefined;
  try {
    const bridge = vm.newAsyncifiedFunction('invoke', async (toolArg, jsonArg) => {
      if (failure) throw new Error('Sequence stopped.');
      try {
        if (!toolArg || vm.typeof(toolArg) !== 'string' || !jsonArg || vm.typeof(jsonArg) !== 'string') throw new Error('Expected tool name and JSON arguments.');
        const tool = vm.getString(toolArg);
        const writing = writes.has(tool);
        if (!reads.has(tool) && !writing) throw new Error('Unsupported board tool.');
        if (writing && !allowWrite) throw new Error('Writing requires --write.');
        const json = vm.getString(jsonArg);
        if (Buffer.byteLength(json) > 512 * 1024) throw new Error('Arguments exceed 512 KiB.');
        const args = JSON.parse(json);
        if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Expected a JSON object.');
        if (Object.hasOwn(args, 'boardId') && args.boardId !== boardId) throw new Error('Board differs from --board.');
        if (calls >= 20 || signal.aborted || performance.now() >= deadline) throw new Error('Call or time limit reached.');
        calls++;
        const receipt: WriteReceipt = { tool, ...(Number.isSafeInteger(args.cardId) ? { cardId: args.cardId } : {}), outcome: 'unconfirmed' };
        if (writing) receipts.push(receipt);
        const reply = await runtime.callTool(tool, { ...args, boardId }).catch(() => { throw new Error('Tool request failed.'); });
        const product = reply.structuredContent ?? (reply.content[0]?.type === 'text' ? JSON.parse(reply.content[0].text) : undefined);
        if (reply.isError || product?.ok !== true) {
          const code = product?.error?.code;
          throw new Error(typeof code === 'string' && /^[A-Z0-9_]{1,80}$/.test(code) ? code : 'Tool returned an error.');
        }
        if (writing) {
          receipt.outcome = 'confirmed';
          const change = usageChange(tool,product.data,args,defaultProfileId);
          if (change.cardId) receipt.cardId = change.cardId;
          onWrite?.(change);
        }
        if (product.data?.nextCursor || product.data?.complete === false) complete = false;
        const result = JSON.stringify(product.data);
        if (result === undefined || Buffer.byteLength(result) > 512 * 1024) throw new Error('Tool result missing or exceeds 512 KiB.');
        return vm.newString(result);
      } catch (error) {
        failure = error instanceof SyntaxError ? 'Invalid JSON.' : error instanceof Error ? error.message : 'Call failed.';
        throw new Error('Sequence stopped.');
      }
    });
    bridge.consume(handle => vm.setProp(vm.global, 'invoke', handle));
    const program = `const call = (name, args = {}) => JSON.parse(invoke(name, JSON.stringify(args)));
const board = () => invoke("get_board", "{}");
const card = id => {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("Expected a positive card ID.");
  return invoke("get_card", JSON.stringify({cardId:id}));
};
JSON.stringify((() => {\n${source}\n})())`;
    const evaluated = await vm.evalCodeAsync(program, 'program.js', { type: 'global' });
    if (evaluated.error) {
      evaluated.error.dispose();
      throw new Error('Program failed or exceeded its execution limit.');
    }
    const json = evaluated.value.consume(value => vm.typeof(value) === 'string' ? vm.getString(value) : undefined);
    if (failure) throw new Error(failure);
    if (json === undefined || Buffer.byteLength(json) > 16384) throw new Error('Return a JSON result of at most 16 KiB.');
    return { ok: true, result: JSON.parse(json), complete, calls, writes: receipts };
  } catch (error) {
    return { ok: false, complete: false, error: failure ?? (error instanceof Error ? error.message : 'Program failed.'), calls, writes: receipts };
  } finally { vm.dispose(); }
}
