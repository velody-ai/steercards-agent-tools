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
    return `Steercards Agent Tools ${installed} is running. Version ${latest} is available. Tell the user once in their language. If they choose to update, run this command in the configured project directory:\n${setupCommand(client, latest)}\nThen reconnect MCP.`;
  } catch {
    // Registry availability is independent of the user's MCP connection.
    return;
  }
}
