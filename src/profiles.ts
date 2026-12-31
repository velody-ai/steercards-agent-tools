import { DEFAULT_MCP_URL, profileIdPattern, type Config } from './config.js';
import { Runtime } from './runtime.js';
import { prepareProjectCredentials, type ProjectCredentials } from './setup-credentials.js';

type Result = Awaited<ReturnType<Runtime['callTool']>>;
type Profile = { id: string; handle: string; displayName: string; isTemporary?: boolean; deactivatedAt: number | null };
export type ProfileStatus = {
  id: string;
  source: Config['profileSource'];
  verified: boolean;
  handle?: string;
  displayName?: string;
};
type Product = {
  ok?: boolean;
  error?: { code?: string };
  data?: { workspaces?: { id: number }[]; profile?: Profile; profiles?: Profile[] };
};
const advice = 'Check the profile, key binding and read permissions, or use profile set or profile clear.';

export function profileStatus(config: Config, verified = false): ProfileStatus | null {
  return config.agentProfileId ? { id: config.agentProfileId, source: config.profileSource, verified } : null;
}

function product(result: Result): Product {
  let value: Product = result.structuredContent ?? {};
  for (const item of result.content) {
    if (item.type !== 'text') continue;
    try {
      const parsed = JSON.parse(item.text);
      if (parsed?.ok === false) return parsed;
      if (!result.structuredContent && parsed?.ok === true) value = parsed;
    } catch { /* Plain text is not a product response. */ }
  }
  return value;
}

function checked(result: Result, key: string) {
  const response = product(result);
  if (result.isError || response.ok !== true) {
    const code = response.error?.code;
    const safe = typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,79}$/.test(code) && !code.includes(key);
    throw new Error(`${safe ? code : 'Profile check failed'}. ${advice}`);
  }
  return response.data;
}

function onlyWorkspace(data: Product['data']) {
  const list = data?.workspaces;
  if (!Array.isArray(list) || list.length !== 1 || !Number.isSafeInteger(list[0]?.id) || list[0].id < 1) {
    throw new Error('Choose --workspace ID using call list_workspaces.');
  }
  return list[0].id;
}

export async function singleWorkspace(runtime: Runtime, key: string) {
  return onlyWorkspace(checked(await runtime.callTool('list_workspaces'), key));
}

async function profiles(runtime: Runtime, key: string, workspaceId: number) {
  const list = checked(await runtime.callTool('list_agent_profiles', { workspaceId }), key)?.profiles;
  if (!Array.isArray(list)) throw new Error('Invalid list_agent_profiles response.');
  return list;
}

export async function diagnose(runtime: Runtime, config: Config) {
  const profile = profileStatus(config);
  try {
    const catalog = await runtime.listTools();
    const result = await runtime.callTool('list_workspaces');
    const base = { toolCount: catalog.length, keySource: config.keySource };
    if (!profile) {
      const connected = !result.isError && product(result).ok !== false;
      return { ...base, connected, profile, result };
    }
    const data = checked(result, config.agentKey);
    profile.verified = true;
    try {
      if (!catalog.some(tool => tool.name === 'list_agent_profiles')) return { ...base, connected: true, profile, result };
      const list = await profiles(runtime, config.agentKey, onlyWorkspace(data));
      const match = list.find(item => item.id === profile.id);
      if (match && typeof match.handle === 'string' && typeof match.displayName === 'string'
        && !match.handle.includes(config.agentKey) && !match.displayName.includes(config.agentKey)) {
        profile.handle = match.handle;
        profile.displayName = match.displayName;
      }
    } catch { /* Metadata access is optional and independent of the workspace probe. */ }
    return { ...base, connected: true, profile, result };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Connection failed.';
    return { connected: false, result: undefined, keySource: config.keySource, profile,
      error: profile && !message.includes(advice) ? `${message} ${advice}` : message };
  }
}

export function validateSelector(selector: string) {
  if (!profileIdPattern.test(selector) && !/^@?[a-z][a-z0-9_-]{0,31}$/.test(selector)) {
    throw new Error('Use a lowercase profile UUID, handle or @handle.');
  }
}

function matchHandle(list: Profile[], selector: string, temporary = false) {
  const matches = list.filter(item => item.handle === selector.replace(/^@/, ''));
  if (!matches.length) throw new Error('Profile handle not found. Check --workspace ID.');
  if (matches.length !== 1) throw new Error('Ambiguous profile handle. Use a profile UUID.');
  const match = matches[0];
  if (match.deactivatedAt != null) throw new Error('Profile is inactive. Choose an active profile.');
  if (typeof match.id !== 'string' || !profileIdPattern.test(match.id)) throw new Error('Invalid profile UUID from server.');
  if (temporary && match.isTemporary !== true) throw new Error('Target is not a temporary profile.');
  return match.id;
}

type TemporaryCommand =
  | { action: 'create'; name: string; parent?: string; handle?: string; bio?: string }
  | { action: 'list'; parent?: string; all?: boolean }
  | { action: 'end'; target: string };

export async function temporaryProfile(config: Config, command: TemporaryCommand, workspaceId?: number) {
  if (command.action === 'end') validateSelector(command.target);
  else if (command.parent !== undefined) validateSelector(command.parent);
  const runtime = new Runtime(config);
  const key = config.agentKey;
  try {
    const workspace = workspaceId ?? await singleWorkspace(runtime, key);
    async function listTemporary(parentProfileId?: string, includeInactive?: boolean) {
      const list = checked(await runtime.callTool('list_temporary_agent_profiles', {
        workspaceId: workspace, parentProfileId, includeInactive,
      }), key)?.profiles;
      if (!Array.isArray(list)) throw new Error('Invalid list_temporary_agent_profiles response.');
      return list;
    }

    let data: Product['data'];
    if (command.action === 'end') {
      const profileId = profileIdPattern.test(command.target) ? command.target
        : matchHandle(await listTemporary(), command.target, true);
      data = checked(await runtime.callTool('end_temporary_agent_profile', { workspaceId: workspace, profileId }), key);
    } else {
      const parent = command.parent ?? (command.action === 'create' ? config.agentProfileId : undefined);
      const parentProfileId = parent && !profileIdPattern.test(parent)
        ? matchHandle(await profiles(runtime, key, workspace), parent) : parent;
      if (command.action === 'list') return { profiles: await listTemporary(parentProfileId, command.all) };
      data = checked(await runtime.callTool('create_temporary_agent_profile', {
        workspaceId: workspace, parentProfileId, name: command.name, handle: command.handle, bio: command.bio,
      }), key);
    }
    if (data?.profile?.isTemporary !== true) throw new Error('Invalid temporary profile response.');
    return { profile: data.profile };
  } finally { await runtime.close(); }
}

async function resolveHandle(config: Config, selector: string, workspaceId: number | undefined, signal: AbortSignal) {
  const runtime = new Runtime(config, { signal });
  try {
    workspaceId ??= await singleWorkspace(runtime, config.agentKey);
    const list = await profiles(runtime, config.agentKey, workspaceId);
    return matchHandle(list, selector);
  } finally { await runtime.close(); }
}

/** Use only the locked project key and endpoint, even when replacing a broken default. */
export async function setProfile(credentials: ProjectCredentials, selector: string, workspaceId?: number, url?: string) {
  validateSelector(selector);
  const config: Config = {
    cwd: credentials.cwd, envFile: credentials.envFile, agentKey: await credentials.readKey(),
    keySource: 'env-file', url: url ?? await credentials.readMcpUrl() ?? DEFAULT_MCP_URL,
  };
  const signal = AbortSignal.timeout(15000);
  const agentProfileId = profileIdPattern.test(selector) ? selector : await resolveHandle(config, selector, workspaceId, signal);
  const candidate: Config = { ...config, agentProfileId, profileSource: 'env-file' };
  const runtime = new Runtime(candidate, { signal });
  try { checked(await runtime.callTool('list_workspaces'), config.agentKey); }
  finally { await runtime.close(); }
  await credentials.saveProfile(agentProfileId);
  return profileStatus(candidate, true);
}

export async function updateProjectProfile(options: { cwd?: string; envFile?: string; url?: string; dryRun?: boolean }, selector: string | null, workspaceId?: number) {
  const credentials = await prepareProjectCredentials({ cwd: options.cwd, envFile: options.envFile, editProfile: true, dryRun: options.dryRun });
  try {
    if (options.dryRun) { await credentials.readKey(); return null; }
    if (selector === null) { await credentials.saveProfile(null); return null; }
    return await setProfile(credentials, selector, workspaceId, options.url);
  } finally { await credentials.close(); }
}
