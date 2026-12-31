import { tsImport } from 'tsx/esm/api';
import { parentPort } from 'node:worker_threads';
import { once } from 'node:events';

// Keep the real MCP transport so tests observe the headers sent by the CLI.
const names = ['get_card', 'get_card_context', 'get_card_by_number', 'get_board', 'move_card', 'set_agent_status', 'search_cards', 'explore_cards'];
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  const rpc = await request.json();
  if (rpc.id === undefined) return new Response(null, { status: 202 });
  let result;
  if (rpc.method === 'initialize') {
    result = { protocolVersion: rpc.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } };
  } else if (rpc.method === 'tools/list') {
    result = { tools: names.map(name => ({
      name, inputSchema: { type: 'object', properties: { boardId: { type: 'integer' } } },
      outputSchema: { type: 'object' }, annotations: { readOnlyHint: name === 'search_cards' },
    })) };
  } else if (rpc.method === 'tools/call') {
    parentPort.postMessage([rpc.params.name, rpc.params.arguments, request.headers.get('x-agent-profile-id')]);
    [result] = await once(parentPort, 'message');
  } else throw new Error(`Unexpected method ${rpc.method}`);
  return Response.json({ jsonrpc: '2.0', id: rpc.id, result });
};
await tsImport('../../src/cli.ts', import.meta.url);
