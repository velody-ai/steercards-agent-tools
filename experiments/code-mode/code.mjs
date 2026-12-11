import { loadConfig, Runtime } from '../../dist/index.js';
import { evaluate } from './evaluate.mjs';

const boardId = Number(process.argv[2]);
if (!Number.isSafeInteger(boardId) || boardId < 1) throw new Error('Usage: node code.mjs BOARD_ID < query.js');
const chunks = [];
let size = 0;
for await (const chunk of process.stdin) {
  size += chunk.length;
  if (size > 16384) throw new Error('Program exceeds 16 KiB.');
  chunks.push(chunk);
}
const config = await loadConfig({ preferProjectFile: true });
let runtime;
try {
  const report = await evaluate(Buffer.concat(chunks).toString('utf8'), async (name, cardId, signal) => {
    runtime ??= new Runtime(config, { signal });
    const reply = await runtime.callTool(name === 'board' ? 'get_board' : 'get_card', { boardId, ...(cardId ? { cardId } : {}) });
    const product = reply.structuredContent;
    if (reply.isError || !product?.ok) throw new Error('Read failed.');
    return product.data;
  });
  console.log(JSON.stringify(report));
} catch { console.error('Query incomplete. Check the program, board permissions and execution limits.'); process.exitCode = 1; }
finally { await runtime?.close(); }
