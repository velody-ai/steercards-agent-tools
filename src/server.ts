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
  'Before actual card work, after acquiring any required claim, call set_agent_status with status:"working" and refresh it every 5 minutes, before the 10-minute stale threshold.',
  'When waiting for a person, use status:"waiting_for_input" with the question; on a blocking error use status:"error"; resume with status:"working".',
  'Keep waiting/error visible while awaiting an answer or resolution, even when the turn ends.',
  'Call clear_agent_status before completing, abandoning or handing off the work.',
  'On claim-managed cards include the current claimFence, and clear before releasing or transferring a valid claim; after fence loss stop writing and never clear another owner\'s status.',
  'Status refresh does not renew a claim lease or send a run heartbeat.',
  'Do not create a badge for read-only lookups or assignment alone. Describe these tools for their current inputs.',
].join(' ');
const cardDiscoveryInstructions = [
  'Use search_cards for simple card finding: its query searches both titles and bodies, with supported scope/status/approval/archive filters.',
  'Use explore_cards for multiple expressions, scoped investigation, evidence passages or line numbers; search card.md with rg, optionally -C 2 for context.',
  'Start directly in a known workspace/board/path. Use ls only to discover an unknown location or inspect directory/card-title metadata; find returns paths/keys only. Do not repeat known directory listings.',
  'If titles, snippets and source URLs establish relevance, return the card list immediately. Do not reread matching content with cat/get_card merely to confirm it; read only ambiguous cards or missing passages with targeted sed/cat. Go deeper only for detailed analysis.',
  'Comments are secondary when the body is insufficient or history/discussion is requested.',
  'Deduplicate by stable card ID/current key; preserve source URLs/statuses, grouped matches, searched scope and cursor limits. Continue an incomplete page with the same command and all input options, or disclose partial results. This is not semantic search or proof of all-card coverage.',
  'Use direct lookup for known keys, list_participant_cards for active board cards by participant, and get_board/live schemas for other property structure. Read the exploration guide when needed.',
].join(' ');
const intakeInstructions = 'Follow the agreed project workflow. By default, handle ordinary chat and quick edits directly without a board or inbox lookup. Track substantive development when implementation begins, reuse an existing card for related work, and honor explicit card requests. Check the profile inbox when requested or when a mention, assignment or handoff needs attention.';
const instructions = intakeInstructions + ' Steercards tools use progressive discovery. In compact mode search tool metadata, describe the selected tool to obtain its current schema, then call it with matching arguments. ' + cardDiscoveryInstructions + ' Read the Steercards guide for workflows. Tool schemas are fetched from the authenticated upstream server. Respect isError and structuredContent. Never automatically retry a mutation after a network failure; read current state first. The upstream rate limit is 120 requests per minute; follow Retry-After. ' + cardWorkInstructions;

export async function getGuide(topic = 'overview'): Promise<string> {
  if (!guideTopics.includes(topic as typeof guideTopics[number])) {
    throw new Error(`Unknown guide topic. Choose ${guideTopics.join(', ')}.`);
  }
  return readGuide(topic);
}

const compactTools: Tool[] = [
  {
    name: 'steercards_search_tools', title: 'Search Steercards tools',
    description: intakeInstructions + ' Search the live upstream catalog by tool name and description. ' + cardDiscoveryInstructions + ' Returns compact metadata without schemas; describe a match before calling it. An empty query browses the catalog.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 } }, required: ['query'], additionalProperties: false },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'steercards_describe_tool', title: 'Describe a Steercards tool',
    description: 'Get the selected upstream tool’s full current metadata, inputSchema, and outputSchema. The upstream schema is the authority for arguments.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', minLength: 1 } }, required: ['name'], additionalProperties: false },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'steercards_call_tool', title: 'Call a Steercards tool',
    description: 'Call a discovered upstream tool by its exact name with a JSON arguments object. Returns the upstream content, structuredContent, and isError unchanged. May write or delete data depending on the selected tool. Never automatically retry an uncertain mutation. ' + cardWorkInstructions,
    inputSchema: { type: 'object', properties: { name: { type: 'string', minLength: 1 }, arguments: { type: 'object', additionalProperties: true } }, required: ['name', 'arguments'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'steercards_get_guide', title: 'Read the Steercards guide',
    description: 'Read agent workflow guidance. Start with overview, then select a topic for the task.',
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
