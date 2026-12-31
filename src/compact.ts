import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// CLI presentation only. Never reduce the SDK result or the data used to
// determine failure, update a card, or track a write.
export function compactRead(command: 'card' | 'search', result: unknown): unknown {
  if (!record(result) || result.ok !== true || !record(result.data)) return result;
  const data = result.data;
  if (command === 'card') {
    // The server renders the same card, sections and agent context as Markdown.
    // Keep the structured sources, revisions, omissions and truncation markers.
    if (!record(data.card) || !record(data.sections) || !Array.isArray(data.truncated)
      || typeof data.markdown !== 'string') return result;
    const { markdown, ...context } = data;
    return { ...result, data: context };
  }
  if (!Array.isArray(data.cards)) return result;
  const cards = data.cards.map(card => {
    if (!record(card) || typeof card.key !== 'string' || typeof card.url !== 'string'
      || !Array.isArray(card.statuses)) return card;
    const { id, key, title, url, boardId, archivedAt } = card;
    const statuses = card.statuses.map(status => record(status) && typeof status.name === 'string'
      ? { propertyName: status.propertyName, name: status.name } : status);
    return { id, key, title, url, boardId, statuses, archivedAt };
  });
  return { ...result, data: { ...data, cards } };
}

export function compactExploration(result: CallToolResult): CallToolResult | Record<string, unknown> {
  const { content, structuredContent, isError, ...extra } = result;
  const block = content[0];
  // Only collapse the exact duplicate sent by Steercards. Preserve unexpected
  // blocks, annotations and diagnostics verbatim for other upstream servers.
  if (isError || structuredContent?.ok !== true || content.length !== 1
    || block.type !== 'text' || Object.keys(block).length !== 2
    || block.text !== JSON.stringify(structuredContent)
    || Object.keys(extra).some(key => Object.hasOwn(structuredContent, key))) return result;
  return { ...structuredContent, ...extra };
}
