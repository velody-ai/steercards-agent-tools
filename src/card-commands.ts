import { Runtime } from './runtime.js';

function product(result: Awaited<ReturnType<Runtime['callTool']>>) {
  return result.structuredContent ?? (result.content[0]?.type === 'text' ? JSON.parse(result.content[0].text) : undefined);
}

export async function readCards(runtime: Runtime, command: 'search' | 'card', term: string, workspaceId?: number, limit = 20, boardId?: number) {
  if (command === 'card') return product(await runtime.callTool('get_card_context', { card: term, workspaceId, boardId }));
  if (workspaceId === undefined) {
    const scope = product(await runtime.callTool('list_workspaces'));
    if (!scope?.ok) return scope;
    const choices = scope.data.workspaces;
    if (choices.length !== 1) throw new Error('Choose --workspace ID using call list_workspaces.');
    workspaceId = choices[0].id;
  }
  if (boardId !== undefined) {
    const schema = (await runtime.describeTool('search_cards')).inputSchema;
    if (!schema.properties?.boardId) throw new Error('This server does not support board-scoped search. Use explore --board ID.');
  }
  const result = product(await runtime.callTool('search_cards', { query: term, limit, workspaceId, boardId }));
  if (!result?.ok) return result;
  return { ...result, scope: { workspaceId, boardId, limit }, possiblyTruncated: result.data.cards.length === limit };
}
