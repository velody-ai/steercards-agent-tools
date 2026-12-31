import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema, ErrorCode, ListResourcesRequestSchema,
  ListToolsRequestSchema, McpError, ReadResourceRequestSchema,
  type CallToolResult, type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import type { Runtime } from './runtime.js';
import { packageInfo, readGuide } from './package.js';

export interface ServerOptions {
  mode: 'compact' | 'full';
  updateNotice?: string;
  checkUpdates?: () => Promise<string | undefined>;
}

const guideTopics = ['overview', 'discovery', 'exploration', 'cards', 'split-card', 'profiles', 'claims-runs', 'context', 'files', 'collaboration', 'card-work', 'codex-usage', 'setup', 'code-mode', 'live-link'] as const;
const guideUri = 'steercards://guide/';
// Keep the work contract visible even in hosts that show tool descriptions but
// omit initialize instructions or have an older installed Skill.
const cardWorkInstructions = [
  'Before actual card work, acquire any required claim, then set_agent_status with status:"working". Refresh every 5 minutes (10-minute stale threshold).',
  'Use waiting_for_input with the question when waiting for a person, error for blockers. Keep visible until resolved, even when the turn ends. Resume with working.',
  'Call clear_agent_status before completion, abandonment, handoff or claim release/transfer.',
  'Include current claimFence when required. On fence loss stop writing, including clears.',
  'Refresh neither renews leases nor sends a run heartbeat. No badge for read-only lookups or assignment alone.',
].join(' ');
const cardDiscoveryInstructions = [
  'Use search_cards for both titles and bodies, explore_cards for expressions or line evidence (rg on card.md).',
  'Start at a known workspace/board/path. Do not repeat known directory listings.',
  'When titles, snippets and links suffice, return the card list immediately. Do not reread matching content. Target gaps with sed/cat.',
  'Group by card ID/key, keeping URLs, statuses, matches and scope. Continue with cursor, same command and all input options or disclose partial coverage.',
  'Look up known keys directly. Use list_participant_cards by participant, get_board for properties.',
].join(' ');
const intakeInstructions = 'Honor project workflow and card requests. Handle ordinary chat and quick edits directly without a board or inbox lookup. Track substantive development when implementation begins, reusing related cards. Check inbox for requests, mentions, assignments or handoffs.';
const instructions = [
  intakeInstructions,
  'In compact mode search tools, describe the match, then call per live schema.',
  cardDiscoveryInstructions,
  'Read the Steercards guide as needed. Check isError and structuredContent. Never auto-retry uncertain writes. Inspect state first. Respect Retry-After and 120 requests/min.',
  cardWorkInstructions,
].join(' ');

export async function getGuide(topic = 'overview'): Promise<string> {
  if (!guideTopics.includes(topic as typeof guideTopics[number])) {
    throw new Error(`Unknown guide topic. Choose ${guideTopics.join(', ')}.`);
  }
  return readGuide(topic);
}

const compactTools: Tool[] = [
  {
    name: 'steercards_search_tools', title: 'Search Steercards tools',
    description: 'Search tool names and descriptions. Empty query browses. Describe a match before calling. ' + intakeInstructions + ' ' + cardDiscoveryInstructions,
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 } }, required: ['query'], additionalProperties: false },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'steercards_describe_tool', title: 'Describe a Steercards tool',
    description: 'Get full live metadata, inputSchema and outputSchema.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', minLength: 1 } }, required: ['name'], additionalProperties: false },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'steercards_call_tool', title: 'Call a Steercards tool',
    description: 'Use exact name and JSON arguments. May write or delete. Check isError and structuredContent. Never automatically retry uncertain writes. ' + cardWorkInstructions,
    inputSchema: { type: 'object', properties: { name: { type: 'string', minLength: 1 }, arguments: { type: 'object', additionalProperties: true } }, required: ['name', 'arguments'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'steercards_get_guide', title: 'Read the Steercards guide',
    description: 'Read the relevant workflow topic.',
    inputSchema: { type: 'object', properties: { topic: { type: 'string', enum: [...guideTopics], default: 'overview' } }, additionalProperties: false },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
];

function jsonResult(value: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
}

function stringArg(args: Record<string, unknown>, name: string): string {
  if (typeof args[name] !== 'string') throw new McpError(ErrorCode.InvalidParams, `${name} must be a string.`);
  return args[name] as string;
}

function assertKeys(args: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(args).some(key => !keys.includes(key))) throw new McpError(ErrorCode.InvalidParams, 'Unexpected argument.');
}

/** Low-level Server preserves arbitrary upstream JSON Schemas and tool metadata. */
export function createServer(runtime: Runtime, { mode, updateNotice, checkUpdates }: ServerOptions): Server {
  if (mode !== 'compact' && mode !== 'full') throw new Error('Server mode must be compact or full.');
  const server = new Server({ name: packageInfo.name, version: packageInfo.version }, {
    capabilities: {
      tools: checkUpdates && mode === 'compact' ? { listChanged: true } : {},
      resources: {}, ...(checkUpdates ? { logging: {} } : {}),
    },
    instructions: updateNotice ? updateNotice + '\n\n' + instructions : instructions,
  });
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    if (mode === 'full') return { tools: await runtime.listTools({ refresh: true }) };
    const tools = structuredClone(compactTools);
    if (updateNotice) tools[0].description = updateNotice + '\n\n' + tools[0].description;
    return { tools };
  });
  server.setRequestHandler(CallToolRequestSchema, async request => {
    const args = request.params.arguments ?? {};
    if (mode === 'full') return runtime.callTool(request.params.name, args);
    switch (request.params.name) {
      case 'steercards_search_tools': {
        assertKeys(args, ['query', 'limit']);
        const query = stringArg(args, 'query');
        if (args.limit !== undefined && (!Number.isInteger(args.limit) || Number(args.limit) < 1 || Number(args.limit) > 100)) {
          throw new McpError(ErrorCode.InvalidParams, 'limit must be an integer from 1 to 100.');
        }
        return jsonResult({ tools: await runtime.searchTools(query, args.limit as number | undefined) });
      }
      case 'steercards_describe_tool':
        assertKeys(args, ['name']);
        return jsonResult({ tool: await runtime.describeTool(stringArg(args, 'name')) });
      case 'steercards_call_tool': {
        assertKeys(args, ['name', 'arguments']);
        const name = stringArg(args, 'name');
        if (!args.arguments || typeof args.arguments !== 'object' || Array.isArray(args.arguments)) {
          throw new McpError(ErrorCode.InvalidParams, 'arguments must be a JSON object.');
        }
        return runtime.callTool(name, args.arguments as Record<string, unknown>);
      }
      case 'steercards_get_guide': {
        assertKeys(args, ['topic']);
        const topic = args.topic === undefined ? 'overview' : stringArg(args, 'topic');
        return jsonResult({ topic, guide: await getGuide(topic) });
      }
      default: throw new McpError(ErrorCode.InvalidParams, 'Unknown local tool.');
    }
  });
  // Resources cannot collide with any dynamically mirrored upstream tool name.
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: guideTopics.map(topic => ({ uri: `${guideUri}${topic}`, name: `Steercards guide: ${topic}`, mimeType: 'text/markdown' })),
  }));
  server.setRequestHandler(ReadResourceRequestSchema, async request => {
    const topic = request.params.uri.startsWith(guideUri) ? request.params.uri.slice(guideUri.length) : '';
    if (!guideTopics.includes(topic as typeof guideTopics[number])) throw new McpError(ErrorCode.InvalidParams, 'Unknown guide resource.');
    return { contents: [{ uri: request.params.uri, mimeType: 'text/markdown', text: await getGuide(topic) }] };
  });
  let timer: NodeJS.Timeout | undefined;
  if (checkUpdates) {
    const notifyIfChanged = async () => {
      const notice = await checkUpdates();
      if (!timer || !notice || notice === updateNotice) return;
      updateNotice = notice;
      process.stderr.write(notice + '\n');
      await server.sendLoggingMessage({ level: 'notice', logger: 'steercards', data: notice });
      if (mode === 'compact') await server.sendToolListChanged();
    };
    server.oninitialized = () => {
      if (!timer) timer = setInterval(() => { void notifyIfChanged().catch(() => {}); }, 24 * 60 * 60 * 1000).unref();
    };
  }
  server.onclose = () => {
    clearInterval(timer);
    timer = undefined;
    void runtime.close().catch(() => {});
  };
  return server;
}

export async function startServer(runtime: Runtime, options: ServerOptions): Promise<Server> {
  const server = createServer(runtime, options);
  await server.connect(new StdioServerTransport());
  // SDK 1's stdio transport does not close itself on stdin EOF. Explicitly
  // release upstream HTTP resources when the host disconnects.
  const onEnd = () => { void server.close().catch(() => {}); };
  const onClose = server.onclose;
  server.onclose = () => { process.stdin.off('end', onEnd); onClose?.(); };
  process.stdin.once('end', onEnd);
  if (process.stdin.readableEnded) onEnd();
  return server;
}
