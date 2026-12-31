import type { Runtime } from './runtime.js';

export function product(result: Awaited<ReturnType<Runtime['callTool']>>) {
  if (result.structuredContent !== undefined) return result.structuredContent;
  const first = result.content[0];
  if (first?.type === 'text') {
    try { return JSON.parse(first.text); } catch { /* Preserve non-JSON content blocks. */ }
  }
  return result.content;
}

const sections = ['body', 'relations', 'pullRequests', 'humanChecks', 'reports', 'comments'];

export function contextOptions(include?: string, budget?: string) {
  const requested = include?.split(',').map(section => section.trim());
  if (requested?.some(section => !sections.includes(section))) {
    throw new Error('--include expects comma-separated card sections: ' + sections.join(', '));
  }
  if (budget !== undefined && (!/^[1-9]\d*$/.test(budget) || Number(budget) < 2048 || Number(budget) > 32000)) {
    throw new Error('--budget must be an integer from 2048 to 32000 (UTF-8 bytes).');
  }
  return {
    ...(requested && { include: [...new Set(requested)] }),
    ...(budget !== undefined && { budgetTokens: Number(budget) }),
  };
}

export async function readCards(runtime: Runtime, command: 'search' | 'card', term: string, workspaceId?: number, limit = 20, boardId?: number, context?: ReturnType<typeof contextOptions>) {
  if (command === 'card') return product(await runtime.callTool('get_card_context', { card: term, workspaceId, boardId, ...context }));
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

type Board = {
  groupingPropertyId: number | null;
  properties: { id: number; type: string; options: { id: number; name: string }[] }[];
  groups: { optionId: number; cardIds: number[] }[];
};

function rejectsBrief(message: string) {
  return /(?:unknown|unrecognized|unexpected|unsupported|additional) (?:fields?|keys?|arguments?|parameters?|propert(?:y|ies))[:\s"'`]*brief\b|\bbrief\b["'`]* (?:is )?not (?:allowed|supported)/i.test(message);
}

export async function moveCard(runtime: Runtime, key: string, status: string, workspaceId?: number, boardId?: number) {
  const lookup = boardId === undefined
    ? await runtime.callTool('get_card_by_number', { key, workspaceId })
    : await runtime.callTool('get_card', { card: key, workspaceId, boardId });
  const detail = product(lookup);
  if (lookup.isError || detail?.ok === false) return { result: lookup, args: {} };
  const card = detail?.data?.card;
  if (!card?.id || !card.boardId || (boardId !== undefined && boardId !== card.boardId)) {
    throw new Error(`Card ${key} not found on the requested board.`);
  }

  const snapshot = await runtime.callTool('get_board', { boardId: card.boardId });
  const data = product(snapshot);
  if (snapshot.isError || data?.ok === false) return { result: snapshot, args: {} };
  const board: Board = data?.data?.board;
  const property = board?.properties.find(p => p.id === board.groupingPropertyId);
  if (property?.type !== 'status') throw new Error('Board is not grouped by status.');
  const target = status.trim();
  const matches = property.options.filter(option => option.name.trim() === target);
  if (!target || !matches.length) {
    throw new Error(`Unknown or missing status. Available statuses: ${property.options.map(o => o.name).join(', ')}`);
  }
  if (matches.length > 1) throw new Error(`Duplicate status name. Candidate option IDs: ${matches.map(o => o.id).join(', ')}`);
  const sources = board.groups.filter(group => group.cardIds.includes(card.id));
  if (sources.length !== 1) throw new Error(`Cannot determine current status for ${key} on this board.`);
  const args = { boardId: card.boardId, cardId: card.id, propertyId: property.id,
    fromOptionId: sources[0].optionId, toOptionId: matches[0].id, beforeCardId: null };
  let result;
  try {
    result = await runtime.callTool('move_card', { ...args, brief: true });
  } catch (error) {
    if (!(error instanceof Error && rejectsBrief(error.message))) throw error;
  }
  if (result) {
    const reply = product(result);
    if (!result.isError && reply?.ok !== false) return { result, args };
    // Only retry a validation rejection. Never infer failure from echoed card data.
    const first = result.content[0];
    const message = reply?.error?.message ?? reply?.error ?? reply?.message
      ?? (first?.type === 'text' ? first.text : '');
    if (typeof message !== 'string' || !rejectsBrief(message)) return { result, args };
  }
  return { result: await runtime.callTool('move_card', args), args };
}
