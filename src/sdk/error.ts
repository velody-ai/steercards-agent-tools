import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

export class SteercardsError extends Error {
  override name = 'SteercardsError';
  constructor(
    readonly code: string,
    message: string,
    readonly toolName: string,
    readonly details?: unknown,
    readonly rawResult?: CallToolResult,
    readonly status?: number,
  ) {
    super(message);
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function payload(result: CallToolResult): unknown {
  if (result.structuredContent !== undefined) return result.structuredContent;
  for (const block of result.content) {
    if (block.type !== 'text') continue;
    try {
      return JSON.parse(block.text);
    } catch {
      /* Skip non-JSON annotations. */
    }
  }
}

export function unwrap(name: string, result: CallToolResult, key?: string): unknown {
  const body = payload(result);
  if (!result.isError && record(body) && body.ok === true && 'data' in body) return body.data;

  // The same error can appear in text, structured content and metadata.
  const safe = key
    ? (JSON.parse(
        JSON.stringify(result, (_, value) =>
          typeof value === 'string' ? value.replaceAll(key, () => '[redacted]') : value,
        ),
      ) as CallToolResult)
    : result;
  const failure = payload(safe);
  if (safe.isError || (record(failure) && failure.ok === false)) {
    const error = record(failure) && record(failure.error) ? failure.error : {};
    throw new SteercardsError(
      typeof error.code === 'string' ? error.code : 'TOOL_ERROR',
      typeof error.message === 'string' ? error.message : 'Steercards tool call failed.',
      name,
      error.details,
      safe,
      typeof error.status === 'number' ? error.status : undefined,
    );
  }
  throw new SteercardsError('INVALID_RESPONSE', 'Expected a Steercards JSON result.', name, undefined, safe);
}
