import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { parse } from 'dotenv';

/** Verified against the product HTTP route and production deployment workflow. */
export const DEFAULT_MCP_URL = 'https://steercards.com/api/mcp';

export const profileIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface Config {
  agentProfileId?: string;
  profileSource?: 'environment' | 'env-file';
  url: string;
  agentKey: string;
  cwd: string;
  envFile: string;
  keySource: 'environment' | 'env-file';
}

export interface ConfigOptions {
  /** A managed project launcher selects its configured file before inherited shell credentials. */
  preferProjectFile?: boolean;
  cwd?: string;
  envFile?: string;
  url?: string;
  /** Supply an isolated environment for embedding or tests. Never mutated. */
  env?: NodeJS.ProcessEnv;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function validateMcpUrl(value: string): string {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new ConfigError('STEERCARDS_MCP_URL must be an absolute HTTP(S) URL.'); }
  if (url.username || url.password || url.search || url.hash) {
    throw new ConfigError('STEERCARDS_MCP_URL must not contain credentials, a query, or a fragment.');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new ConfigError('STEERCARDS_MCP_URL requires HTTPS, except for localhost.');
  }
  return url.href;
}

/** Read one selected file only; do not traverse parents or hydrate process.env. */
export async function readEnvironment(options: ConfigOptions = {}) {
  const cwd = resolve(options.cwd ?? process.cwd());
  try {
    if (!(await stat(cwd)).isDirectory()) throw new Error();
  } catch { throw new ConfigError('The selected working directory does not exist or is not a directory.'); }
  const envFile = options.envFile && isAbsolute(options.envFile)
    ? options.envFile : resolve(cwd, options.envFile ?? '.env');
  let file: Record<string, string> = {};
  try { file = parse(await readFile(envFile)); }
  catch (error) {
    if (options.envFile !== undefined || (error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new ConfigError('Unable to read the selected environment file.');
    }
  }
  const env = options.env ?? process.env;
  const projectKey = options.preferProjectFile && file.STEERCARDS_AGENT_KEY !== undefined;
  const get = (name: string) => projectKey ? file[name] : env[name] ?? file[name];
  const fromShell = (name: string) => !projectKey && env[name] !== undefined;
  return { cwd, envFile, get, fromShell };
}

export async function loadConfig(options: ConfigOptions = {}): Promise<Config> {
  return configFromEnvironment(await readEnvironment(options), options.url);
}

export function configFromEnvironment(source: Awaited<ReturnType<typeof readEnvironment>>, endpoint?: string): Config {
  const { cwd, envFile, get, fromShell } = source;
  const fromEnvironment = fromShell('STEERCARDS_AGENT_KEY');
  const agentKey = get('STEERCARDS_AGENT_KEY');
  if (!agentKey || /\s/.test(agentKey)) {
    throw new ConfigError('Set STEERCARDS_AGENT_KEY to a nonempty Agent Key without whitespace.');
  }
  const url = validateMcpUrl(endpoint ?? get('STEERCARDS_MCP_URL') ?? DEFAULT_MCP_URL);
  const shellProfile = fromShell('STEERCARDS_AGENT_PROFILE_ID');
  const agentProfileId = get('STEERCARDS_AGENT_PROFILE_ID');
  if (agentProfileId && !profileIdPattern.test(agentProfileId)) {
    const fix = shellProfile ? 'Correct or unset the environment variable.' : 'Fix the selected file or use profile set or profile clear for the project .env.';
    throw new ConfigError(`STEERCARDS_AGENT_PROFILE_ID must be a lowercase UUID. ${fix}`);
  }
  return { url, agentKey, cwd, envFile,
    ...(agentProfileId ? { agentProfileId, profileSource: shellProfile ? 'environment' : 'env-file' } : {}),
    keySource: fromEnvironment ? 'environment' : 'env-file' };
}
