import { clients, type Client } from './install.js';
import { packageInfo } from './package.js';

const tagsUrl = 'https://registry.npmjs.org/-/package/@steercards%2Fagent-tools/dist-tags';

function stableParts(version: unknown): number[] | undefined {
  if (typeof version !== 'string' || version.length > 50 || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) return;
  const parts = version.split('.').map(Number);
  if (parts.every(Number.isSafeInteger)) return parts;
}

function setupCommand(client: string, version: string): string {
  return `npx -y -- @steercards/agent-tools@${version} setup --client ${client} --cwd .`;
}

export function legacyLauncherNotice(client: string): string | undefined {
  if (!clients.includes(client as Client)) return;
  return `Steercards Agent Tools ${packageInfo.version} started from an older npm launcher. Tell the user once that reconnecting can still download code until they explicitly pin this installation. If they choose to pin the running version, use the project directory:\n${setupCommand(client, packageInfo.version)}\nThen reconnect MCP.`;
}

/** Read public metadata only. This request never carries Steercards credentials. */
export async function checkForUpdate(client: string, installed = packageInfo.version, request = fetch): Promise<string | undefined> {
  const current = stableParts(installed);
  if (!current || !clients.includes(client as Client)) return;
  try {
    const response = await request(tagsUrl, {
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) { await response.body?.cancel(); return; }
    const { latest } = await response.json();
    const next = stableParts(latest);
    if (!next) return;
    const index = next.findIndex((part, i) => part !== current[i]);
    if (index < 0 || next[index] < current[index]) return;
    return `Steercards Agent Tools ${installed} is running. Version ${latest} is available. Tell the user once in their language. If they choose to update, run this command in the configured project directory:\n${setupCommand(client, latest)}`;
  } catch {
    // Registry availability is independent of the user's MCP connection.
    return;
  }
}

// An exclusive slot per project/client prevents concurrent CLI commands from
// printing the same notice. Only the public registry is contacted.
export async function projectUpdateNotice(launcher: string): Promise<string | undefined> {
  const { basename, dirname, join } = await import('node:path');
  const { readFile, open, stat, unlink, rename } = await import('node:fs/promises');
  const dir = dirname(launcher);
  const client = basename(launcher, '.mjs');
  if (basename(dir) !== 'cli' || basename(dirname(dir)) !== '.steercards' || !clients.includes(client as Client)) return;
  const cache = join(dir, '.' + client + '-update.json');
  const lock = cache + '.' + Math.floor(Date.now() / 86_400_000) + '.lock';
  let handle;
  try {
    const cached = await stat(cache).catch(() => undefined);
    if (cached && Date.now() - cached.mtimeMs < 86_400_000) return;
    handle = await open(lock, 'wx', 0o600);
    let previous;
    try { previous = JSON.parse(await readFile(cache, 'utf8')); } catch { /* First check. */ }
    const notice = await checkForUpdate(client);
    const last = notice ?? previous?.notice ?? null;
    await handle.writeFile(JSON.stringify({ notice: last }));
    await handle.close();
    await rename(lock, cache);
    handle = undefined;
    if (notice !== previous?.notice) return notice;
  } catch { /* Update metadata is optional. */ }
  finally { if (handle) { await handle.close(); await unlink(lock).catch(() => {}); } }
}
