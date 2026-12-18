import { DEFAULT_MCP_URL, configFromEnvironment, readEnvironment, validateMcpUrl, type Config, type ConfigOptions } from './config.js';
import { connectLocal, exchangePairingCode, listenLiveLink, registerSocketDelivery } from './live-link.js';
import { resolveRunner } from './live-runner.js';
import { singleWorkspace } from './profiles.js';
import { Runtime } from './runtime.js';
import { prepareProjectCredentials } from './setup-credentials.js';

interface Options extends ConfigOptions {
  code?: string;
  handle?: string;
  save?: boolean;
  workspace?: string;
  deviceName?: string;
  baseUrl?: string;
  exec?: string;
  runner?: string;
  newSession?: boolean;
  sessionStore?: string;
  once?: boolean;
  untilReplayDone?: boolean;
  afterSeq?: string;
}

async function pair(options: Options, baseUrl: string) {
  const credentials = options.save ? await prepareProjectCredentials({
    cwd: options.cwd, envFile: options.envFile, replaceAgentKey: true, editProfile: true,
  }) : undefined;
  try {
    const savedUrl = await credentials?.readMcpUrl();
    if (savedUrl && new URL(validateMcpUrl(savedUrl)).origin !== baseUrl) {
      throw new Error('The project MCP server differs from the pairing server. Review STEERCARDS_MCP_URL before saving.');
    }
    const result = await exchangePairingCode({ baseUrl, code: options.code!, deviceName: options.deviceName });
    if (credentials) {
      await credentials.protect();
      await credentials.save(result.token, result.profileId);
    }
    return { baseUrl, ...result };
  } finally { await credentials?.close(); }
}

async function connectExisting(options: Options, source: Awaited<ReturnType<typeof readEnvironment>>, baseUrl: string) {
  const handle = options.handle?.trim().replace(/^@/, '').trim();
  if (handle === '') throw new Error('Provide a non-empty bot handle, such as @codex.');
  if (handle && !source.get('STEERCARDS_AGENT_KEY')?.trim()) {
    throw new Error('No existing STEERCARDS_AGENT_KEY found in .env or the environment. Run steercards setup first, '
      + 'or pair a first-time machine with npx -y -- @steercards/agent-tools connect <6-digit-code> --save-env.');
  }
  const config = configFromEnvironment(source, options.url);
  const workspace = options.workspace ?? source.get('STEERCARDS_WORKSPACE_ID');
  if (workspace !== undefined && (!/^[1-9]\d*$/.test(workspace) || !Number.isSafeInteger(Number(workspace)))) {
    throw new Error('--workspace must be a positive safe integer.');
  }
  if (!handle) return register(config, baseUrl, workspace);

  const credentials = options.save ? await prepareProjectCredentials({
    cwd: options.cwd, envFile: options.envFile, replaceAgentKey: false, keepAgentKey: true, editProfile: true,
  }) : undefined;
  try {
    if (credentials && await credentials.readKey() !== config.agentKey) {
      throw new Error('The active Agent Key differs from the project .env key. Cannot save this profile.');
    }
    const connection = await connectLocal({ baseUrl, token: config.agentKey, handle,
      workspaceId: workspace ? Number(workspace) : undefined, deviceName: options.deviceName });
    await credentials?.saveProfile(connection.profileId);
    return connection;
  } finally { await credentials?.close(); }
}

async function register(config: Config, baseUrl: string, workspace?: string) {
  if (!config.agentProfileId) throw new Error('Set STEERCARDS_AGENT_PROFILE_ID or use profile set before listening.');
  let workspaceId = Number(workspace);
  if (!workspace) {
    const url = new URL(config.url).origin === baseUrl ? config.url : baseUrl + '/api/mcp';
    const runtime = new Runtime({ ...config, url }, { signal: AbortSignal.timeout(15000) });
    try { workspaceId = await singleWorkspace(runtime, config.agentKey); }
    finally { await runtime.close(); }
  }
  const connection = { baseUrl, workspaceId, profileId: config.agentProfileId, token: config.agentKey };
  await registerSocketDelivery(connection);
  return connection;
}

export async function liveCommand(options: Options) {
  if (options.runner !== undefined && options.exec !== undefined) throw new Error('Choose either --runner or --exec, not both.');
  if (options.sessionStore !== undefined && !options.sessionStore.trim()) throw new Error('--session-store requires a path.');
  if (options.exec !== undefined && !options.exec.trim()) throw new Error('--exec requires a command.');
  if (options.afterSeq !== undefined && (!/^\d+$/.test(options.afterSeq) || !Number.isSafeInteger(Number(options.afterSeq)))) {
    throw new Error('--after-seq must be a nonnegative safe integer.');
  }
  const source = await readEnvironment(options);
  const { get, cwd } = source;
  const runner = options.runner === undefined ? undefined : await resolveRunner(options.runner, options.env, cwd);
  const baseUrl = new URL(validateMcpUrl(options.baseUrl ?? options.url ?? get('STEERCARDS_BASE_URL') ??
    get('STEERCARDS_MCP_URL') ?? DEFAULT_MCP_URL)).origin;
  const connection = options.code ? await pair(options, baseUrl)
    : await connectExisting(options, source, baseUrl);
  const onStatus = (status: string, details?: Record<string, number | string>) => {
    process.stderr.write(JSON.stringify({ status, workspaceId: connection.workspaceId, profileId: connection.profileId, ...details }) + '\n');
  };
  if ('handle' in connection && typeof connection.handle === 'string') onStatus('connected_local', { handle: connection.handle });
  else onStatus(options.code ? 'paired' : 'registered');
  const controller = new AbortController();
  const abortLiveLink = () => controller.abort();
  process.once('SIGINT', abortLiveLink);
  process.once('SIGTERM', abortLiveLink);
  try {
    await listenLiveLink({ ...connection, cwd, exec: options.exec, once: options.once, untilReplayDone: options.untilReplayDone,
      runner, env: options.env, newSession: options.newSession, sessionStore: options.sessionStore,
      afterSeq: options.afterSeq === undefined ? undefined : Number(options.afterSeq), signal: controller.signal, onStatus });
  } finally {
    process.off('SIGINT', abortLiveLink);
    process.off('SIGTERM', abortLiveLink);
  }
}
