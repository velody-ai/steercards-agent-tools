import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { applyEdits, createScanner, getNodeValue, modify, parseTree, SyntaxKind, type Node, type ParseError } from 'jsonc-parser';
import { parse as parseToml } from 'smol-toml';
import { pathToFileURL } from 'node:url';
import { validateMcpUrl } from './config.js';
import { zipSync } from 'fflate';
import { legacySkillHashes } from './legacy-skill.js';
import { bundledSkillFiles, clientConfig, clients, isShellClient, skillDirectory, packageInfo, packageRoot, skillNames, skillRoots, type SkillName } from './install.js';

export interface SetupOptions {
  client: string;
  cwd?: string;
  local?: boolean;
  /** Install a project CLI. The library retains its legacy setup API for existing callers. */
  cliOnly?: boolean;
  mode?: string;
  url?: string;
  envFile?: string;
  dryRun?: boolean;
  home?: string;
  grokBotWorkflowsDir?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

export interface SetupReport {
  client: string;
  version: string;
  status: 'installed' | 'updated' | 'unchanged' | 'dry-run';
  paths: { grokBotSkill?: string; config?: string; skill?: string; skillZip?: string; skills?: Partial<Record<SkillName, string>>; skillZips?: Partial<Record<SkillName, string>>; manifest: string };
  cliPath?: string;
  actions: string[];
  nextSteps: string[];
}

export interface ManagedRefreshReport {
  status: 'skipped' | 'updated' | 'unchanged' | 'blocked';
  desktopSkillUploadRequired?: boolean;
}

/** Internal dependency injection for isolated upgrade, race, and failure tests. */
export interface SetupDependencies {
  /** Legacy single-skill fixture. Production setup installs the bundled skill. */
  source?: string;
  grokBotWorkflowsDir?: string;
  /** Complete bundle override for isolated multi-skill tests. */
  sources?: Partial<Record<SkillName, string>>;
  version?: string;
  beforeCommit?: () => Promise<void>;
  beforeWrite?: (path: string, index: number) => Promise<void>;
  /** Runs under the config lock after all destinations are checked; dry runs never redeem codes. */
  afterPreflight?: (context: { cwd: string; envFile?: string; url?: string; dryRun: boolean }) => Promise<void>;
}

type ObjectValue = Record<string, unknown>;
type Snapshot = { bytes: Buffer; mode: number } | null;
type Fields = Record<'command' | 'args' | 'type', string>;
const retiredSkill = 'steercards-workflow';
type RecordedSkill = SkillName | typeof retiredSkill;
interface Manifest {
  schemaVersion: 2 | 3;
  launcherHash?: string;
  client: string;
  version: string;
  options: { cwd: string; local: boolean; mode: string; url?: string; envFile?: string };
  paths: SetupReport['paths'];
  config?: { format: 'toml' | 'jsonc'; fields: Fields; blockHash?: string };
  skills: Partial<Record<RecordedSkill, SkillOwnership>>;
}
interface SkillOwnership { files: Record<string, string>; zipHash?: string }

const startMarker = '# >>> steercards setup managed block >>>';
const endMarker = '# <<< steercards setup managed block <<<';
const fieldNames = ['command', 'args', 'type'] as const;
const absent = 'absent';
const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const object = (value: unknown): value is ObjectValue => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value: ObjectValue, name: string) => Object.prototype.hasOwnProperty.call(value, name);
const fields = (value: ObjectValue): Fields => Object.fromEntries(fieldNames.map(name => [name, own(value, name) ? hash(JSON.stringify(value[name])) : absent])) as Fields;
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const sameSnapshot = (left: Snapshot, right: Snapshot) => left === null ? right === null : right !== null && left.bytes.equals(right.bytes);

// JSONC deliberately builds null-prototype objects. Compare values, while keeping
// TOML date/time instances intact so their distinct types remain significant.
function semanticValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(semanticValue);
  if (object(value) && [null, Object.prototype].includes(Object.getPrototypeOf(value))) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, semanticValue(child)]));
  return value;
}

async function canonicalBase(path: string): Promise<string> {
  const absolute = resolve(path);
  try { return await realpath(absolute); }
  catch (error) {
    if (!missing(error)) throw error;
    const parent = dirname(absolute);
    if (parent === absolute) throw error;
    return join(await canonicalBase(parent), basename(absolute));
  }
}

async function noSymlink(path: string): Promise<void> {
  let current = resolve(path);
  while (true) {
    try {
      if ((await lstat(current)).isSymbolicLink()) throw new Error(`Refusing a symbolic link in setup path: ${path}`);
    } catch (error) { if (!missing(error)) throw error; }
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

async function snapshot(path: string): Promise<Snapshot> {
  await noSymlink(path);
  try {
    const stat = await lstat(path);
    if (!stat.isFile()) throw new Error(`Expected a regular setup file: ${path}`);
    return { bytes: await readFile(path), mode: stat.mode & 0o777 };
  } catch (error) { if (missing(error)) return null; throw error; }
}

async function grokBotSkillPath(options: SetupOptions, dependencies: SetupDependencies) {
  if (options.client !== 'grok-bot') return;
  const env = options.env ?? process.env;
  const explicit = dependencies.grokBotWorkflowsDir ?? options.grokBotWorkflowsDir ?? env.GROK_BOT_WORKFLOWS_DIR;
  if (explicit === '') return;
  const roots = explicit ? [resolve(explicit)] : [join(options.home ?? homedir(), 'agent-data', 'workflows')];
  const linuxRoot = '/home/box/agent-data/workflows';
  if (!explicit && !options.home && process.platform === 'linux' && roots[0] !== linuxRoot) roots.push(linuxRoot);
  for (const root of roots) {
    // Grok Bot may link agent-data, but the workflows directory itself must be real.
    let resolvedRoot: string;
    try {
      const stat = await lstat(root);
      if (stat.isSymbolicLink()) throw new Error(`Refusing a symbolic link in setup path: ${root}`);
      if (!stat.isDirectory()) throw new Error('Expected a Grok Bot workflows directory.');
      resolvedRoot = await realpath(root);
    } catch (error) {
      if (!missing(error)) throw error;
      if (!explicit) continue;
      resolvedRoot = join(await canonicalBase(dirname(root)), basename(root));
    }
    const destination = join(resolvedRoot, 'steercards');
    await noSymlink(destination);
    return destination;
  }
}

async function checkSkillTree(path: string, prefix = '', names = new Set<string>()): Promise<Set<string> | undefined> {
  await noSymlink(path);
  try {
    const stat = await lstat(path);
    if (!stat.isDirectory()) throw new Error(`Expected a skill directory: ${path}`);
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (entry.isDirectory()) await checkSkillTree(join(path, entry.name), prefix + entry.name + '/', names);
      else if (entry.isFile()) names.add(prefix + entry.name);
      else throw new Error(`Refusing a symbolic link or special file in skill directory: ${path}`);
    }
    return names;
  } catch (error) { if (missing(error)) return; throw error; }
}

function parseJsonc(text: string): ObjectValue {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { allowTrailingComma: true, disallowComments: false });
  if (!tree || errors.length || tree.type !== 'object') throw new Error('Client configuration must be a valid JSON/JSONC object. Fix its syntax and retry setup.');
  function unique(node: Node): void {
    if (node.type === 'object') {
      const keys = new Set<string>();
      for (const child of node.children ?? []) {
        const key = child.children?.[0]?.value as string;
        if (keys.has(key)) throw new Error('Client configuration contains duplicate JSON keys. Resolve them and retry setup.');
        keys.add(key);
      }
    }
    for (const child of node.children ?? []) unique(child);
  }
  unique(tree);
  return getNodeValue(tree) as ObjectValue;
}

function parseConfig(text: string, toml: boolean): ObjectValue {
  if (!toml) return parseJsonc(text);
  try { return parseToml(text) as ObjectValue; }
  catch { throw new Error('Client configuration must be valid TOML without duplicate tables or fields. Fix its syntax and retry setup.'); }
}

function serverFrom(config: ObjectValue, key: string): ObjectValue | undefined {
  if (!own(config, key)) return undefined;
  if (!object(config[key])) throw new Error(`Client configuration ${key} must be an object/table.`);
  const servers = config[key];
  if (!own(servers, 'steercards')) return undefined;
  if (!object(servers.steercards)) throw new Error('Existing steercards MCP configuration must be an object/table. Move or fix it before setup.');
  return servers.steercards;
}

function changedConfiguration(text: string, original: ObjectValue, generatedText: string, desired: ObjectValue, toml: boolean, previous: Manifest | undefined, rawConfig: string): { text: string; blockHash?: string } {
  const key = toml ? 'mcp_servers' : 'mcpServers';
  const current = serverFrom(original, key);
  const currentFields = fields(current ?? {});
  const fromRawConfig = current && !previous && isDeepStrictEqual(currentFields, fields(serverFrom(parseConfig(rawConfig, toml), key)!));
  if (previous) {
    if (!current || !isDeepStrictEqual(currentFields, previous.config?.fields)) throw new Error('Managed steercards MCP fields were changed. Restore them from your setup version or move the configuration before retrying; no files were changed.');
  } else if (current && !fromRawConfig && !isDeepStrictEqual(currentFields, fields(desired))) {
    throw new Error('An unmanaged steercards MCP configuration differs from this setup. Review and move its entry before retrying; no files were changed.');
  }
  let result: string;
  let blockHash: string | undefined;
  if (toml) {
    const block = `${startMarker}\n${generatedText.trimEnd()}\n${endMarker}\n`;
    blockHash = hash(block);
    if (previous) {
      const start = text.indexOf(`${startMarker}\n`);
      const end = text.indexOf(`${endMarker}\n`, start);
      if (start < 0 || end < 0 || text.indexOf(startMarker, start + startMarker.length) >= 0 || text.indexOf(endMarker, end + endMarker.length) >= 0) throw new Error('The managed steercards TOML block was changed or is ambiguous. Restore its markers before retrying; no files were changed.');
      const oldBlock = text.slice(start, end + endMarker.length + 1);
      if (hash(oldBlock) !== previous.config?.blockHash) throw new Error('The managed steercards TOML block was edited. Restore it or move the entry before retrying; no files were changed.');
      result = text.slice(0, start) + block + text.slice(end + endMarker.length + 1);
    } else {
      if (text.includes(startMarker) || text.includes(endMarker)) throw new Error('Unmanaged steercards setup markers already exist. Review and move the block before retrying.');
      if (current) {
        const previousText = fromRawConfig ? rawConfig : generatedText;
        const start = text.indexOf(previousText);
        if (start < 0 || text.indexOf(previousText, start + previousText.length) >= 0) throw new Error('Existing steercards TOML matches the server but has unmanaged formatting. Move its table or use the exact generated config before retrying setup.');
        result = text.slice(0, start) + block + text.slice(start + previousText.length);
      } else result = text + (text ? (text.endsWith('\n') ? '\n' : '\n\n') : '') + block;
    }
  } else {
    result = text;
    const formattingOptions = { insertSpaces: !/^\t+/m.test(text), tabSize: 2, eol: text.includes('\r\n') ? '\r\n' : '\n' };
    if (!current) result = applyEdits(result, modify(result, [key, 'steercards'], desired, { formattingOptions }));
    else for (const name of fieldNames) {
      if (isDeepStrictEqual(current[name], desired[name]) && own(current, name) === own(desired, name)) continue;
      result = applyEdits(result, modify(result, [key, 'steercards', name], desired[name], { formattingOptions }));
    }
    if (!result.endsWith('\n')) result += '\n';
  }
  const expected = { ...original };
  const updated = { ...(current ?? {}) };
  for (const name of fieldNames) {
    if (own(desired, name)) updated[name] = desired[name];
    else delete updated[name];
  }
  expected[key] = { ...(original[key] as ObjectValue | undefined), steercards: updated };
  if (!isDeepStrictEqual(semanticValue(parseConfig(result, toml)), semanticValue(expected))) throw new Error('Setup could not preserve the existing client configuration safely. Move the steercards entry and retry; no files were changed.');
  return { text: result, blockHash };
}

// Only remove a whole entry if the manifest owns every field in it.
function migrateConfig(text: string, toml: boolean, previous: Manifest | undefined): string | undefined {
  const key = toml ? 'mcp_servers' : 'mcpServers';
  const original = parseConfig(text, toml);
  const current = serverFrom(original, key);
  if (!current) return text;
  if (!previous || previous.schemaVersion === 3 || !isDeepStrictEqual(fields(current), previous.config?.fields)
      || Object.keys(current).some(name => !fieldNames.some(field => field === name))) return;
  let result: string;
  if (toml) {
    const start = text.indexOf(startMarker);
    const end = text.indexOf(endMarker, start);
    if (start < 0 || end < 0 || text.lastIndexOf(startMarker) !== start || text.lastIndexOf(endMarker) !== end) return;
    const after = end + endMarker.length + 1;
    if (hash(text.slice(start, after)) !== previous.config?.blockHash) return;
    result = text.slice(0, start) + text.slice(after);
  } else {
    const edits = modify(text, [key, 'steercards'], undefined, {});
    // The manifest hashes JSON values. Comments in bytes that would be removed
    // may belong to the user, including notes attached to neighboring entries.
    for (const edit of edits) {
      const scanner = createScanner(text.slice(edit.offset, edit.offset + edit.length));
      for (let token = scanner.scan(); token !== SyntaxKind.EOF; token = scanner.scan()) {
        if (token === SyntaxKind.LineCommentTrivia || token === SyntaxKind.BlockCommentTrivia) return;
      }
    }
    result = applyEdits(text, edits);
  }
  const rest = { ...(original[key] as ObjectValue) };
  delete rest.steercards;
  const expected = { ...original, [key]: rest };
  const parsed = parseConfig(result, toml);
  if (toml && !Object.keys(rest).length && !own(parsed, key)) delete expected[key];
  if (isDeepStrictEqual(semanticValue(parsed), semanticValue(expected))) return result;
}

function retiredPath(paths: SetupReport['paths']): string {
  if (paths.skill) return join(dirname(paths.skill), retiredSkill);
  return join(dirname(paths.skillZip!), `${retiredSkill}-skill.zip`);
}

function validateSkillFiles(files: ObjectValue): asserts files is Record<string, string> {
  for (const [path, digest] of Object.entries(files)) {
    if (!path || isAbsolute(path) || path.includes('\\') || path.split('/').some(part => !part || part === '.' || part === '..') || typeof digest !== 'string') throw new Error('Setup manifest has invalid skill ownership.');
  }
}

function readManifest(bytes: Buffer, client: string, paths: SetupReport['paths']): Manifest {
  let value: ObjectValue;
  try { value = JSON.parse(bytes.toString('utf8')) as ObjectValue; }
  catch { throw new Error('Setup manifest is invalid. Review or move it before retrying.'); }
  const invalid = () => new Error('Setup manifest does not match this installation. Review or move it before retrying.');
  if (!object(value) || ![1, 2, 3].includes(value.schemaVersion as number) || value.client !== client || typeof value.version !== 'string' || !object(value.paths) || !object(value.options) || typeof value.options.local !== 'boolean' || typeof value.options.mode !== 'string' || value.options.cwd !== dirname(dirname(dirname(paths.manifest)))) throw invalid();
  const { skills: recordedPaths, skillZips: recordedZips, ...legacyPaths } = value.paths;
  const { skills: expectedPaths, skillZips: expectedZips, ...expectedLegacy } = paths;
  if (!isDeepStrictEqual(legacyPaths, expectedLegacy)) throw invalid();
  if (isShellClient(client)) {
    if ((client !== 'grok-bot' && value.schemaVersion !== 3) || value.config !== undefined) throw invalid();
  } else {
    if (!object(value.config) || !object(value.config.fields)) throw invalid();
    for (const name of fieldNames) if (typeof value.config.fields[name] !== 'string') throw new Error('Setup manifest has invalid configuration ownership.');
    if (value.config.format !== (client === 'codex' ? 'toml' : 'jsonc') || (value.schemaVersion !== 3 && client === 'codex' && typeof value.config.blockHash !== 'string')) throw new Error('Setup manifest has invalid configuration ownership.');
  }
  if (value.schemaVersion === 3 && (typeof value.launcherHash !== 'string' || !/^[a-f0-9]{64}$/.test(value.launcherHash))) throw invalid();
  let ownership: ObjectValue;
  if (value.schemaVersion === 1) {
    if (recordedPaths !== undefined || recordedZips !== undefined || !object(value.skill)) throw invalid();
    ownership = { steercards: value.skill };
  } else {
    const skills = value.skills === undefined && client === 'grok-bot' ? {} : value.skills;
    if (!object(skills) || (client === 'claude-desktop' && !own(skills, 'steercards'))) throw invalid();
    ownership = skills;
    const recorded = client === 'claude-desktop' ? recordedZips : recordedPaths ?? {};
    const expected = client === 'claude-desktop' ? expectedZips : expectedPaths;
    if (!object(recorded) || (client === 'claude-desktop' ? recordedPaths : recordedZips) !== undefined || Object.keys(ownership).some(name => !own(recorded, name))) throw invalid();
    for (const [name, path] of Object.entries(recorded)) {
      const destination = name === retiredSkill ? retiredPath(paths) : expected?.[name as SkillName];
      if (typeof destination !== 'string' || path !== destination) throw invalid();
    }
  }
  for (const [name, skill] of Object.entries(ownership)) {
    if ((name !== retiredSkill && !skillNames.includes(name as SkillName)) || !object(skill) || !object(skill.files) || !own(skill.files, 'SKILL.md') || (client === 'claude-desktop' && typeof skill.zipHash !== 'string')) throw new Error('Setup manifest has invalid skill ownership.');
    validateSkillFiles(skill.files);
  }
  if (value.options.url !== undefined && typeof value.options.url !== 'string' || value.options.envFile !== undefined && typeof value.options.envFile !== 'string') throw new Error('Setup manifest has invalid options.');
  return { ...value, schemaVersion: value.schemaVersion === 3 ? 3 : 2, skills: ownership } as unknown as Manifest;
}

async function atomicWrite(path: string, data: Buffer, mode: number, ensureDirectory: (path: string) => Promise<void>): Promise<void> {
  await ensureDirectory(dirname(path));
  await noSymlink(path);
  const stage = join(dirname(path), `.${basename(path)}.steercards-${randomUUID()}.tmp`);
  try {
    await writeFile(stage, data, { flag: 'wx', mode });
    await rename(stage, path);
  } finally { await rm(stage, { force: true }); }
}

/** @deprecated Reconnect only checks for updates. Use setup explicitly to install a release. */
export async function refreshManagedSetup(_options: SetupOptions, _dependencies: SetupDependencies = {}): Promise<ManagedRefreshReport> {
  return { status: 'skipped' };
}

/** Install the project CLI or MCP and the matching skill, preserving unrelated client data. */
export async function setup(options: SetupOptions, dependencies: SetupDependencies = {}): Promise<SetupReport> {
  if (!clients.includes(options.client as typeof clients[number])) throw new Error(`Unknown client. Choose ${clients.join(', ')}.`);
  const client = options.client.startsWith('codex') ? 'codex' : options.client;
  const cwd = await canonicalBase(options.cwd ?? process.cwd());
  const version = dependencies.version ?? packageInfo.version;
  const sources = dependencies.sources ?? { steercards: dependencies.source ?? skillRoots.steercards };
  if (!sources.steercards || Object.keys(sources).some(name => !skillNames.includes(name as SkillName))) throw new Error('Setup sources must include steercards and only supported skill names.');
  const managedNames = skillNames.filter(name => sources[name] !== undefined);
  const toml = client === 'codex';
  let configPath: string | undefined;
  let skillPath: string | undefined;
  let zipPath: string | undefined;
  if (client === 'claude-desktop') {
    const platform = options.platform ?? process.platform;
    if (platform !== 'darwin' && platform !== 'win32') throw new Error('Claude Desktop setup supports macOS and Windows. Choose a supported client on this platform.');
    const home = await canonicalBase(options.home ?? homedir());
    const base = platform === 'darwin' ? join(home, 'Library', 'Application Support') : await canonicalBase((options.env ?? process.env).APPDATA ?? join(home, 'AppData', 'Roaming'));
    configPath = join(base, 'Claude', 'claude_desktop_config.json');
    zipPath = join(cwd, '.steercards', 'steercards-skill.zip');
  } else {
    if (client === 'claude-code') configPath = join(cwd, '.mcp.json');
    if (client === 'codex') configPath = join(cwd, '.codex', 'config.toml');
    if (client === 'cursor') configPath = join(cwd, '.cursor', 'mcp.json');
    skillPath = join(cwd, skillDirectory(client), 'skills', 'steercards');
  }
  const skillPaths = skillPath ? Object.fromEntries(skillNames.map(name => [name, join(dirname(skillPath!), name)])) as Record<SkillName, string> : undefined;
  const zipPaths = zipPath ? Object.fromEntries(skillNames.map(name => [name, join(dirname(zipPath!), `${name}-skill.zip`)])) as Record<SkillName, string> : undefined;
  const expectedPaths: SetupReport['paths'] = { ...(configPath ? { config: configPath } : {}), ...(skillPath ? { skill: skillPath, skills: skillPaths } : { skillZip: zipPath, skillZips: zipPaths }), manifest: join(cwd, '.steercards', 'setup', `${client}.json`) };
  const paths: SetupReport['paths'] = { ...expectedPaths, ...(skillPaths ? { skills: Object.fromEntries(managedNames.map(name => [name, skillPaths[name]])) } : { skillZips: Object.fromEntries(managedNames.map(name => [name, zipPaths![name]])) }) };
  const workflow = await grokBotSkillPath(options, dependencies);
  const lockPath = !configPath || (options.cliOnly && client === 'claude-desktop') ? `${paths.manifest}.lock` : `${configPath}.steercards-setup.lock`;
  const baselines = new Map<string, Snapshot>();
  const remember = async (path: string): Promise<Snapshot> => {
    if (!baselines.has(path)) baselines.set(path, await snapshot(path));
    return baselines.get(path)!;
  };
  const lockPaths = workflow ? [lockPath, join(dirname(workflow), '.steercards-setup.lock')] : [lockPath];
  for (const path of lockPaths) await noSymlink(path);
  const manifestBefore = await remember(paths.manifest);
  const previous = manifestBefore ? readManifest(manifestBefore.bytes, client, expectedPaths) : undefined;
  if (previous && Object.keys(previous.skills).some(name => name !== retiredSkill && !managedNames.includes(name as SkillName))) throw new Error('Setup sources omit a previously managed skill. No files were changed.');
  const cliOnly = !configPath || options.cliOnly || previous?.schemaVersion === 3;
  const effective = {
    cwd,
    local: options.local ?? previous?.options.local ?? false,
    mode: options.mode ?? previous?.options.mode ?? 'compact',
    ...((options.url ?? previous?.options.url) !== undefined ? { url: options.url ?? previous?.options.url } : {}),
    ...((options.envFile ?? previous?.options.envFile) !== undefined ? { envFile: resolve(cwd, (options.envFile ?? previous?.options.envFile)!) } : {}),
  };
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Setup requires an exact stable package version.');
  const runtimePath = effective.local ? undefined : join(cwd, '.steercards', 'runtime', client, version, 'cli.mjs');
  const plan = new Map<string, Buffer | null>();
  let config: Manifest['config'];
  let configWrite: string | undefined;
  let reviewConfig = false;
  if (configPath) {
    const generatedText = clientConfig(client, { ...effective, runtimePath });
    const desired = serverFrom(parseConfig(generatedText, toml), toml ? 'mcp_servers' : 'mcpServers')!;
    const configBefore = await remember(configPath);
    const configText = configBefore?.bytes.toString('utf8') ?? (toml ? '' : '{}\n');
    config = { format: toml ? 'toml' : 'jsonc', fields: fields(desired) };
    if (!cliOnly) {
      const after = changedConfiguration(configText, parseConfig(configText, toml), generatedText, desired, toml, previous, clientConfig(client, effective));
      if (after.blockHash) config.blockHash = after.blockHash;
      configWrite = after.text;
    } else if (configBefore) {
      let migrated: string | undefined;
      if (client !== 'claude-desktop') {
        try { migrated = migrateConfig(configText, toml, previous); }
        catch { /* Preserve malformed user configuration. */ }
      }
      if (migrated === undefined) reviewConfig = true;
      else if (migrated !== configText) configWrite = migrated;
    }
  } else if (!['compact', 'full'].includes(effective.mode)) {
    throw new Error('Mode must be compact or full.');
  }
  const retired = previous?.skills[retiredSkill];
  let retainedWorkflow: string | undefined;
  if (retired) {
    const root = retiredPath(paths);
    const ownedFiles = skillPath
      ? Object.entries(retired.files).map(([name, digest]) => [join(root, name), digest] as const)
      : [[root, retired.zipHash!] as const];
    const removals: string[] = [];
    for (const [path, digest] of ownedFiles) {
      const before = await remember(path);
      if (!before) continue;
      if (hash(before.bytes) !== digest) {
        retainedWorkflow = root;
        break;
      }
      removals.push(path);
    }
    // Keep a customized skill intact, including its original references.
    if (!retainedWorkflow) for (const path of removals) plan.set(path, null);
  }
  if (runtimePath) {
    const bundle = await readFile(join(packageRoot, 'dist', 'pinned-runtime.mjs'));
    const existing = await remember(runtimePath);
    if (existing && !existing.bytes.equals(bundle)) throw new Error('The existing pinned runtime differs from this release. Review it before retrying; no files were changed.');
    plan.set(runtimePath, bundle);
  }
  if (configPath && configWrite !== undefined) plan.set(configPath, Buffer.from(configWrite));
  let cliPath: string | undefined;
  let launcherHash: string | undefined;
  if (cliOnly) {
    cliPath = join(cwd, '.steercards', 'cli', client + '.mjs');
    const defaults = ['--project-file', '--cwd', cwd];
    if (effective.url) defaults.push('--url', validateMcpUrl(effective.url));
    if (effective.envFile) defaults.push('--env-file', effective.envFile);
    const target = runtimePath ? '../runtime/' + client + '/' + version + '/cli.mjs' : pathToFileURL(join(packageRoot, 'dist', 'cli.js')).href;
    const makeLauncher = (target: string) => Buffer.from('process.argv.splice(2, 0, ' + defaults.map(arg => JSON.stringify(arg)).join(', ') + ');\n'
      + 'await import(' + JSON.stringify(target) + ');\n');
    const launcher = makeLauncher(target);
    const existing = await remember(cliPath);
    launcherHash = hash(launcher);
    // Without a manifest, accept only the exact generated launcher for an older pin.
    const pin = existing?.bytes.toString().match(/\/runtime\/[^/]+\/(\d+\.\d+\.\d+)\/cli\.mjs/)?.[1];
    const legacyLauncher = client === 'grok-bot' && !previous?.launcherHash && pin && existing?.bytes.equals(makeLauncher(`../runtime/${client}/${pin}/cli.mjs`));
    if (existing && !legacyLauncher && !existing.bytes.equals(launcher) && hash(existing.bytes) !== previous?.launcherHash) throw new Error('Project CLI launcher was edited. Back it up and review it before updating.');
    plan.set(cliPath, launcher);
  }
  async function planSkill(directory: string, skillName: SkillName, files: Record<string, Buffer>, previousSkill?: SkillOwnership) {
    const existing = await checkSkillTree(directory);
    const untracked = existing && !previousSkill;
    for (const [name, digest] of Object.entries(previousSkill?.files ?? {})) {
      const path = join(directory, name);
      const before = await remember(path);
      // Accept a manual merge only when it exactly matches the incoming bytes.
      if (!before || (hash(before.bytes) !== digest && (!own(files, name) || !before.bytes.equals(files[name])))) throw new Error(`Managed skill file was changed or removed: ${skillName}/${name}. Back up your edits, restore missing files and compare with this package's bundled skill. Rerun setup when the managed file exactly matches the incoming bundle; distinct local edits remain protected. No files were changed.`);
      if (!own(files, name)) plan.set(path, null);
    }
    let adopting = false;
    for (const [name, bytes] of Object.entries(files)) {
      const path = join(directory, name);
      const before = await remember(path);
      if (untracked && !before?.bytes.equals(bytes)) {
        adopting = true;
        if (skillName !== 'steercards' || !existing.has('SKILL.md')) throw new Error(`Existing skill is incomplete: ${skillName}/${name}.`);
      }
      if (before && !before.bytes.equals(bytes) && (!previousSkill || !own(previousSkill.files, name))) {
        const known = skillName === 'steercards' && (legacySkillHashes[name]?.includes(hash(before.bytes))
          || (name === 'SKILL.md' && before.bytes.equals(await readFile(join(skillRoots.steercards, name)))));
        if (!known) throw new Error(`An unmanaged skill file differs: ${skillName}/${name}. Review and move the skill directory before retrying; no files were changed.`);
      }
      plan.set(path, bytes);
    }
    // Exact installations can retain independent notes. Require a clean tree
    // before taking ownership of a partial or older bundle.
    if (adopting && existing && [...existing].some(name => !own(files, name))) {
      throw new Error('Existing skill contains unrecognized files. Review it before upgrading.');
    }
  }

  const skills: Manifest['skills'] = {};
  // Validate every bundle and destination before creating any files or redeeming
  // a one-use setup code.
  for (const skillName of managedNames) {
    const files = await bundledSkillFiles(client, skillName, dependencies.sources?.[skillName] ?? dependencies.source);
    if (!files['SKILL.md']) throw new Error(`Skill source is missing SKILL.md: ${skillName}.`);
    const fileHashes = Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, hash(bytes)]));
    const previousSkill = previous?.skills[skillName];
    const targetDirectory = skillPaths?.[skillName];
    if (targetDirectory) await planSkill(targetDirectory, skillName, files, previousSkill);
    if (workflow && skillName === 'steercards') {
      // Workflows are shared across projects. Store ownership beside the shared copy.
      const marker = join(workflow, '.steercards.json');
      const before = await remember(marker);
      let ownership: SkillOwnership | undefined;
      if (before) {
        let record: unknown;
        try { record = JSON.parse(before.bytes.toString()); }
        catch { throw new Error('Invalid Grok Bot workflow ownership record.'); }
        if (!object(record) || record.client !== 'grok-bot' || !object(record.files) || !own(record.files, 'SKILL.md')) {
          throw new Error('Invalid Grok Bot workflow ownership record.');
        }
        validateSkillFiles(record.files);
        ownership = { files: record.files };
      }
      await planSkill(workflow, skillName, files, ownership);
      plan.set(marker, Buffer.from(JSON.stringify({ client, files: fileHashes }, null, 2) + '\n'));
    }
    let zipHash: string | undefined;
    const targetZip = zipPaths?.[skillName];
    if (targetZip) {
      const entries = Object.fromEntries(Object.entries(files).map(([name, bytes]) => [`${skillName}/${name}`, [bytes, { mtime: new Date(1980, 0, 1) }] as [Uint8Array, { mtime: Date }]]));
      const zip = Buffer.from(zipSync(entries));
      zipHash = hash(zip);
      const before = await remember(targetZip);
      if (previousSkill ? !before || hash(before.bytes) !== previousSkill.zipHash : before && !before.bytes.equals(zip)) throw new Error(`The existing skill ZIP differs from the managed version: ${skillName}. Review and move it before retrying; no files were changed.`);
      plan.set(targetZip, zip);
    }
    skills[skillName] = { files: fileHashes, ...(zipHash ? { zipHash } : {}) };
  }
  const manifest: Manifest = { schemaVersion: cliOnly ? 3 : 2, ...(launcherHash ? { launcherHash } : {}), client, version, options: effective, paths, ...(config ? { config } : {}), skills };
  plan.set(paths.manifest, Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
  for (const [path, bytes] of plan) {
    const before = await remember(path);
    if (bytes === null ? before === null : before?.bytes.equals(bytes)) plan.delete(path);
  }
  const actions = [...plan].map(([path, bytes]) => `${bytes === null ? 'remove' : baselines.get(path) ? 'update' : 'create'} ${path}`);
  const nextSteps = cliPath ? [
    `From the project run ${client === 'grok-bot' ? 'env -u STEERCARDS_AGENT_KEY ' : ''}node -- ".steercards/cli/${client}.mjs" doctor --connect, then tools or card CARD_KEY.`,
    ...(reviewConfig ? [`Review the steercards entry in ${configPath}. If present, remove it manually after checking its custom settings and other projects that use it.`] : []),
    ...(client === 'claude-desktop' ? ['Use a shell-enabled project session to run the CLI.'] : []),
  ] : client === 'claude-desktop'
    ? [`Restart Claude Desktop to load the MCP server.`, `Upload ${zipPath} in Claude's skill settings. Repeat the upload after a skill update.`, 'Set STEERCARDS_AGENT_KEY in the project .env or the referenced env file before using MCP.']
    : ['Restart or reload your client to load the MCP server and the Steercards skill.', 'Set STEERCARDS_AGENT_KEY in the project .env or the referenced env file before using MCP.'];
  if (retainedWorkflow) nextSteps.push(`Review the customized workflow skill at ${retainedWorkflow}. Its files were preserved.`);
  if (retired && zipPath) nextSteps.push('Remove the retired workflow skill from Claude Desktop if you previously uploaded it.');
  const report: SetupReport = { client, version, ...(cliPath ? { cliPath } : {}), status: options.dryRun ? 'dry-run' : plan.size ? previous ? 'updated' : 'installed' : 'unchanged', paths, actions, nextSteps };
  if (workflow) report.paths = { ...paths, grokBotSkill: workflow };
  if (options.dryRun) { await dependencies.afterPreflight?.({ cwd, envFile: effective.envFile, url: effective.url, dryRun: true }); return report; }
  if (!plan.size && !dependencies.afterPreflight) return report;

  // This is an ordinary-failure transaction, not a crash-atomic multi-file commit.
  const createdDirectories: string[] = [];
  async function ensureDirectory(path: string): Promise<void> {
    await noSymlink(path);
    try {
      if (!(await lstat(path)).isDirectory()) throw new Error(`Expected a setup directory: ${path}`);
      return;
    } catch (error) { if (!missing(error)) throw error; }
    await ensureDirectory(dirname(path));
    try { await mkdir(path, { mode: 0o700 }); createdDirectories.push(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; await noSymlink(path); if (!(await lstat(path)).isDirectory()) throw new Error(`Expected a setup directory: ${path}`); }
  }
  const locks: string[] = [];
  const attempted: string[] = [];
  try {
    // Different projects may update the same auto-discovered workflow.
    for (const path of lockPaths) {
      await ensureDirectory(dirname(path));
      try { await writeFile(path, `${process.pid}\n`, { flag: 'wx', mode: 0o600 }); locks.push(path); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`Another setup holds ${path}. Wait for it to finish; remove a stale lock only after checking no setup is running.`);
        throw error;
      }
    }
    await dependencies.beforeCommit?.();
    for (const [path, before] of baselines) {
      const now = await snapshot(path);
      if (!sameSnapshot(before, now)) throw new Error('A setup destination changed during preflight. Retry after reviewing the client configuration and skill; no files were changed.');
    }
    for (const name of managedNames) if (skillPaths) await checkSkillTree(skillPaths[name]);
    if (workflow) await checkSkillTree(workflow);
    if (dependencies.afterPreflight) {
      // Exercise destination directories before a one-use credential is consumed.
      for (const parent of new Set([...plan.keys()].map(path => dirname(path)))) {
        await ensureDirectory(parent);
        const probe = join(parent, `.steercards-write-probe-${randomUUID()}.tmp`);
        try { await atomicWrite(probe, Buffer.alloc(0), 0o600, ensureDirectory); }
        catch { throw new Error('A setup destination does not allow safe writes. Check its directory permissions.'); }
        finally { await rm(probe, { force: true }); }
      }
      for (const [path, before] of baselines) {
        if (!sameSnapshot(before, await snapshot(path))) throw new Error('A setup destination changed during preflight. No credential was requested.');
        if (plan.has(path) && before && (before.mode & 0o200) === 0) throw new Error('A setup destination is read-only. Change its permissions before installing credentials.');
      }
      await dependencies.afterPreflight({ cwd, envFile: effective.envFile, url: effective.url, dryRun: false });
    }
    let index = 0;
    for (const [path, bytes] of plan) {
      await dependencies.beforeWrite?.(path, index++);
      const now = await snapshot(path);
      if (!sameSnapshot(baselines.get(path)!, now)) throw new Error('A setup destination changed before writing. Retry after reviewing the client configuration and skill.');
      attempted.push(path);
      if (bytes === null) { await noSymlink(path); await rm(path); }
      else await atomicWrite(path, bytes, baselines.get(path)?.mode ?? 0o600, ensureDirectory);
    }
  } catch (error) {
    let rollbackFailed = false;
    for (const path of attempted.reverse()) {
      const before = baselines.get(path);
      try {
        const now = await snapshot(path);
        if (sameSnapshot(before!, now)) continue;
        const intended = plan.get(path)!;
        if (intended === null ? now !== null : now === null || !now.bytes.equals(intended)) {
          // A non-cooperating editor changed a file after our write. Preserve it.
          rollbackFailed = true;
          continue;
        }
        if (before) await atomicWrite(path, before.bytes, before.mode, ensureDirectory);
        else { await noSymlink(path); await rm(path, { force: true }); }
      } catch { rollbackFailed = true; }
    }
    if (rollbackFailed) throw new Error('Setup failed and rollback could not restore every file. Review the client config, skill, and setup manifest before retrying.');
    throw error;
  } finally {
    for (const path of locks.reverse()) await rm(path, { force: true });
    for (const path of createdDirectories.reverse()) {
      try { await rmdir(path); }
      catch (error) { if (!missing(error) && !['ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error; }
    }
  }
  return report;
}
