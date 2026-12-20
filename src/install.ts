import { readFile, readdir, mkdir, lstat, rename, rm, mkdtemp, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { zipSync } from 'fflate';
import { validateMcpUrl } from './config.js';
import { packageRoot, packageInfo } from './package.js';

export { packageRoot, packageInfo } from './package.js';
export const skillRoot = join(packageRoot, 'skills', 'steercards');
export const skillNames = ['steercards', 'steercards-live-link', 'steercard-connect-bot'] as const;
export type SkillName = typeof skillNames[number];
export const skillRoots: Record<SkillName, string> = {
  steercards: skillRoot,
  'steercard-connect-bot': join(packageRoot, 'skills', 'steercard-connect-bot'),
  'steercards-live-link': join(packageRoot, 'skills', 'steercards-live-link'),
};

export function selectedSkill(value = 'steercards'): SkillName {
  if (!skillNames.includes(value as SkillName)) throw new Error(`Unknown skill. Choose ${skillNames.join(', ')}.`);
  return value as SkillName;
}

export const clients = ['claude-code', 'codex', 'codex-app', 'codex-cli', 'cursor', 'claude-desktop', 'grok-bot', 'generic'] as const;
export type Client = typeof clients[number];

export function isShellClient(client: string): boolean {
  return client === 'grok-bot' || client === 'generic';
}

export function skillDirectory(client: string): string {
  switch (client) {
    case 'claude-code':
    case 'grok-bot': return '.claude';
    case 'codex':
    case 'codex-cli':
    case 'codex-app':
    case 'generic': return '.agents';
    case 'cursor': return '.cursor';
    default: throw new Error('For Claude Desktop use skill export and upload the ZIP, or read steercards_get_guide through MCP.');
  }
}

export function clientConfig(client: string, options: { cwd?: string; local?: boolean; mode?: string; url?: string; envFile?: string; runtimePath?: string } = {}): string {
  if (!clients.includes(client as Client)) throw new Error(`Unknown client. Choose ${clients.join(', ')}.`);
  if (isShellClient(client)) throw new Error(`Use setup --client ${client} for the project CLI. This client has no MCP configuration.`);
  const mode = options.mode ?? 'compact';
  if (!['compact', 'full'].includes(mode)) throw new Error('Mode must be compact or full.');
  const cwd = resolve(options.cwd ?? process.cwd());
  // Node 22 pre-scans --env-file even after the script path. Protect both the
  // local Node process and the outer npx process before passing CLI options.
  const executable = options.local ? join(packageRoot, 'dist', 'cli.js') : options.runtimePath;
  const args = executable ? ['--', executable] : ['-y', '--', `${packageInfo.name}@${packageInfo.version}`];
  args.push('serve');
  if (options.runtimePath) args.push('--client', client.startsWith('codex') ? 'codex' : client);
  args.push('--cwd', cwd, '--mode', mode);
  if (options.envFile) args.push('--env-file', resolve(cwd, options.envFile));
  if (options.url) {
    args.push('--url', validateMcpUrl(options.url));
  }
  const command = executable ? process.execPath : 'npx';
  if (client.startsWith('codex')) return `[mcp_servers.steercards]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\n`;
  return JSON.stringify({ mcpServers: { steercards: { ...(client === 'cursor' ? { type: 'stdio' } : {}), command, args } } }, null, 2) + '\n';
}

async function skillFiles(root: string, prefix = ''): Promise<Record<string, Buffer>> {
  const result: Record<string, Buffer> = {};
  for (const entry of (await readdir(join(root, prefix), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(result, await skillFiles(root, path));
    else if (entry.isFile()) result[path] = await readFile(join(root, path));
    else throw new Error('Skill source must contain only regular files and directories.');
  }
  return result;
}

export async function bundledSkillFiles(client: string, skill: SkillName, source?: string) {
  const root = source ?? skillRoots[skill];
  await assertNoSymlink(root);
  const files = await skillFiles(root);
  if (!source && client === 'grok-bot' && skill === 'steercards') {
    const guide = join(packageRoot, 'skills', 'grok-bot', skill, 'SKILL.md');
    await assertNoSymlink(guide);
    files['SKILL.md'] = await readFile(guide);
  }
  return files;
}

async function assertNoSymlink(path: string): Promise<void> {
  let current = resolve(path);
  while (true) {
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error('Refusing to install through a symbolic link.'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

export async function installSkill(options: { client: string; cwd?: string; global?: boolean; home?: string; source?: string; skill?: string }): Promise<{ path: string; status: 'installed' | 'unchanged' }> {
  const skill = selectedSkill(options.skill);
  const dir = skillDirectory(options.client);
  const base = options.global ? (options.home ?? homedir()) : resolve(options.cwd ?? process.cwd());
  const target = join(base, dir, 'skills', skill);
  await assertNoSymlink(target);
  const files = await bundledSkillFiles(options.client, skill, options.source);
  try {
    const existing = await skillFiles(target);
    if (Object.keys(existing).length === Object.keys(files).length && Object.entries(files).every(([name, data]) => existing[name] && Buffer.from(data).equals(existing[name]))) return { path: target, status: 'unchanged' };
    throw new Error(`Existing skill differs at ${target}. Review and remove or move that directory before reinstalling.`);
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  await mkdir(dirname(target), { recursive: true });
  const stage = await mkdtemp(join(dirname(target), '.steercards-'));
  try {
    for (const [name, data] of Object.entries(files)) {
      await mkdir(dirname(join(stage, name)), { recursive: true });
      await writeFile(join(stage, name), data, { flag: 'wx' });
    }
    // Reject races with existing installs, including an empty directory.
    try { await lstat(target); throw new Error('Skill destination was created during installation; retry after reviewing it.'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    await rename(stage, target);
  } finally { await rm(stage, { recursive: true, force: true }); }
  return { path: target, status: 'installed' };
}

export async function exportSkill(output: string, source?: string, skillName?: string): Promise<string> {
  const skill = selectedSkill(skillName);
  const files = await skillFiles(source ?? skillRoots[skill]);
  const entries = Object.fromEntries(Object.entries(files).map(([name, bytes]) => [`${skill}/${name}`, bytes]));
  const target = resolve(output);
  await writeFile(target, zipSync(entries), { flag: 'wx' });
  return target;
}
