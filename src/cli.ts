#!/usr/bin/env -S node --
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { liveCommand } from './live-command.js';
import { loadConfig } from './config.js';
import { diagnose, profileStatus, temporaryProfile, updateProjectProfile, validateSelector } from './profiles.js';
import { Runtime } from './runtime.js';
import { compactRead, compactExploration } from './compact.js';
import { contextOptions, moveCard, product, readCards } from './card-commands.js';
import { projectUpdateNotice, checkForUpdate, legacyLauncherNotice } from './update-notice.js';
import { pinnedRuntime } from './package.js';
import { startServer } from './server.js';
import { clients, clientConfig, installSkill, exportSkill, packageInfo } from './install.js';
import { setup } from './setup.js';
import { setupWithCode } from './setup-with-code.js';
import { externalUsageCommand, completionNotices } from './codex-exec.js';
import { type Change, usageChange, signalUsage } from './usage.js';

const help = `Steercards agent tools ${packageInfo.version}

steercards setup [--client CLIENT] [--local | --npx] [--dry-run]
  [--setup-code-stdin] [--confirm-existing-key] [--keep-agent-key | --replace-agent-key]
  [--agent-profile <uuid|handle|@handle> [--workspace ID]]
steercards connect <handle|6-digit-code> [--device-name NAME] [--save-env | --save]
steercards connect --handle <handle> [--workspace ID]
steercards listen [--handle <handle>] [--workspace ID]
  Handles accept an optional @ and support --workspace ID, --device-name NAME and --save-env.
  Live Link options: [--base-url URL] [--exec COMMAND | --runner <auto|claude|codex>]
  [--new-session] [--session-store PATH] [--once] [--until-replay-done] [--after-seq N]
  npx -y -- @steercards/agent-tools connect @codex --once
  npx -y -- @steercards/agent-tools connect 012345 --save-env
  npx -y -- @steercards/agent-tools listen --workspace 42
  Events go to stdout as JSONL. Handles reuse STEERCARDS_AGENT_KEY from .env or the environment.
  --save-env (alias --save) saves only the profile for handles. Pairing with --save-env replaces both key and profile.
  --runner resumes per card in .steercards/live-sessions.json. --new-session always starts fresh.
steercards profile show
steercards profile set <uuid|handle|@handle> [--workspace ID]
steercards profile clear
steercards profile temp create <name> [--parent <id-or-handle>] [--workspace ID] [--handle <slug>] [--bio <text>]
steercards profile temp list [--parent <id-or-handle>] [--workspace ID] [--all]
steercards profile temp end <id-or-handle> [--workspace ID]
steercards search QUERY [--workspace ID] [--board ID] [--limit 20]
steercards card CARD_KEY [--workspace ID] [--board ID] [--include body,comments] [--budget BYTES]
  Sections: body,relations,pullRequests,humanChecks,reports,comments. Budget: 2048–32000 UTF-8 bytes.
steercards move CARD_KEY STATUS_NAME [--workspace ID] [--board ID]
steercards usage report <CARD_KEY|CARD_ID> [--exec-json FILE] [--thread UUID] [--turn UUID | --all-turns]
  [--work NAME] [--workspace ID] [--profile UUID] [--title TITLE] [--client CLIENT] [--dry-run] [--json]
steercards codex-exec <CARD_KEY|CARD_ID> [--work NAME] [--workspace ID] [--profile UUID]
  [--title TITLE] [--json-out FILE] [--client CLIENT] [--] <codex exec args...>
steercards tools [query] [--limit N] (default 10 matches, all without a query)
steercards describe NAME
steercards call NAME [--json JSON | --file PATH | --stdin] [--pretty]
steercards code --board ID [--write] < program.js
  Use call(name, args) for repeated board operations. Return a JSON value.
steercards explore --workspace ID COMMAND [--board ID] [--status VALUE ...]
  [--archived active|archived|all] [--include-relations] [--cursor TOKEN] [--max-chars N]
steercards doctor [--connect]
steercards skill install --client CLIENT [--global] [--skill steercards|steercards-live-link|steercard-connect-bot]
steercards skill export --output PATH.zip [--skill steercards|steercards-live-link|steercard-connect-bot]

Connection options: --cwd PATH --env-file PATH --url URL
Default .env: exactly --cwd/.env (otherwise current directory).
Environment: STEERCARDS_AGENT_KEY, optional STEERCARDS_MCP_URL and STEERCARDS_AGENT_PROFILE_ID.
profile set verifies with the project key and stores a lowercase UUID in .env.
Handles require --workspace unless exactly one workspace is accessible.
profile show and doctor are offline. doctor --connect checks profile read access.
Clients: ${clients.join(', ')}.
Grok Bot (grok-bot) and Others (기타, generic) use the project CLI without MCP configuration.
Grok Bot syncs to an existing ~/agent-data/workflows or, on Linux, /home/box/agent-data/workflows.
Set GROK_BOT_WORKFLOWS_DIR to override the directory or leave it empty to disable sync.
setup installs the project CLI and skill. Use the cliPath returned by setup.
Shell access and Node.js 22+ are required. CLI data commands print JSON.
search uses workspace-wide title and body search. Results at the limit may be partial.
For cursor continuation, use explore.
--dry-run previews setup without writing files. No key is needed for plain setup.
--setup-code-stdin protects the project .env and checks the authenticated connection.
--replace-agent-key explicitly replaces the project .env Agent Key.
--confirm-existing-key returns confirmation-required before writing when a key exists.
--keep-agent-key requires the existing project key and never exchanges a code.
Code setup emits safe progress JSONL to stderr and one final JSON report to stdout.
confirmation-required exits 0 with ok:false; wait for the user's key choice.
--local uses this installation's absolute Node/CLI paths (works before npm release).
Shell-less desktop chat cannot execute project CLI commands.
Use --compact for fewer tokens on reads. card skips rendered Markdown, search keeps
identity, links, status labels and scope, explore collapses duplicate text, tools lists names,
and describe skips outputSchema. Omit --compact for the original fields.
Use --pretty for two-space indentation and the full call envelope.
Tool/product errors exit nonzero. Only move retries an explicit rejection of the brief field.
explore forwards one quoted read-only virtual command to explore_cards, not a shell.
Use search_cards for simple title/body finding; explore for expressions and line evidence.
Start at a known board/path; ls only when its location is unknown. Stop when snippets suffice.
--status accepts an option ID or exact name; repeat it for up to 20 alternatives.
--archived defaults to all upstream; --include-relations adds parent/child summaries.
Full JSON preserves complete, nextCursor, stopReason, exitCode, sources and grouped matches.
Continue only as needed, with the same command/all options and exact --cursor.
Disclose incomplete coverage when stopping before complete is true.
`;

function isFailure(result: unknown): boolean {
  if (!result || typeof result !== 'object') return false;
  const r = result as Record<string, unknown>;
  if (r.isError === true || (r.structuredContent as { ok?: boolean } | undefined)?.ok === false) return true;
  if (Array.isArray(r.content)) for (const item of r.content) {
    if (item.type === 'text') { try { if (JSON.parse(item.text)?.ok === false) return true; } catch {} }
  }
  return false;
}
async function stdinText(maxBytes = 7 * 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > maxBytes) throw new Error(maxBytes === 16384 ? 'Program exceeds 16 KiB.' : 'JSON input exceeds 7 MiB.');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function installationCode(): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > 1024) throw new Error('Installation code input is too large.');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

let secret = process.env.STEERCARDS_AGENT_KEY;
async function main() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Steercards agent tools require Node.js 22 or newer. Install a supported Node.js version, then rerun setup.');
  if (await externalUsageCommand(process.argv.slice(2))) return;
  const { values, positionals } = parseArgs({ allowPositionals: true, strict: true, options: {
    parent: { type: 'string' }, bio: { type: 'string' }, all: { type: 'boolean' },
    handle: { type: 'string' }, 'base-url': { type: 'string' }, 'device-name': { type: 'string' }, save: { type: 'boolean' },
    'save-env': { type: 'boolean' }, runner: { type: 'string' }, 'new-session': { type: 'boolean' }, 'session-store': { type: 'string' },
    once: { type: 'boolean' }, exec: { type: 'string' }, 'after-seq': { type: 'string' }, 'until-replay-done': { type: 'boolean' },
    'project-file': { type: 'boolean' }, cwd: { type: 'string' }, 'env-file': { type: 'string' }, url: { type: 'string' }, mode: { type: 'string' },
    compact: { type: 'boolean' }, include: { type: 'string' }, budget: { type: 'string' },
    pretty: { type: 'boolean' }, write: { type: 'boolean' }, json: { type: 'string' }, file: { type: 'string' }, stdin: { type: 'boolean' },
    client: { type: 'string' }, global: { type: 'boolean' }, output: { type: 'string' }, skill: { type: 'string' },
    limit: { type: 'string' }, connect: { type: 'boolean' }, local: { type: 'boolean' },
    'agent-profile': { type: 'string' }, workspace: { type: 'string' }, cursor: { type: 'string' }, 'max-chars': { type: 'string' },
    board: { type: 'string' }, status: { type: 'string', multiple: true },
    archived: { type: 'string' }, 'include-relations': { type: 'boolean' },
    'dry-run': { type: 'boolean' }, npx: { type: 'boolean' },
    'setup-code-stdin': { type: 'boolean' }, 'replace-agent-key': { type: 'boolean' },
    'keep-agent-key': { type: 'boolean' }, 'confirm-existing-key': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
  } });
  function output(value: unknown) {
    const redact = secret;
    const replacer = redact ? (_key: string, item: unknown) => typeof item === 'string' ? item.replaceAll(redact, '[REDACTED]') : item : undefined;
    process.stdout.write(JSON.stringify(value, replacer, values.pretty ? 2 : undefined) + '\n');
  }
  if (values.version) { process.stdout.write(packageInfo.version + '\n'); return; }
  if (values.help || positionals.length === 0) { process.stdout.write(help); return; }
  const [command, name, ...extra] = positionals;
  if (values.compact && !['card', 'search', 'explore', 'tools', 'describe'].includes(command)) {
    throw new Error('--compact is supported by card, search, explore, tools and describe.');
  }
  if (command !== 'card' && (values.include !== undefined || values.budget !== undefined)) {
    throw new Error('--include and --budget are only supported by card.');
  }
  const context = command === 'card' ? contextOptions(values.include, values.budget) : undefined;
  const options = { preferProjectFile: values['project-file'], cwd: values.cwd, envFile: values['env-file'], url: values.url };
  const temporary = command === 'profile' && name === 'temp';
  const liveFlags = ['base-url', 'once', 'exec', 'runner', 'new-session', 'session-store', 'after-seq', 'until-replay-done'];
  if (!temporary) liveFlags.push('handle');
  const connectionFlags = ['device-name', 'save', 'save-env'];
  if (command === 'connect' || command === 'listen') {
    if (command === 'connect' && (extra.length || (name === undefined) === (values.handle === undefined))) {
      throw new Error('Usage: steercards connect <handle|6-digit-code> or steercards connect --handle <handle>');
    }
    if (command === 'listen' && name !== undefined) throw new Error('Usage: steercards listen [--handle <handle>] [--workspace ID]');
    const code = name && /^\d{6}$/.test(name) ? name : undefined;
    const handle = code ? undefined : values.handle ?? name;
    const allowed = ['project-file', 'cwd', 'env-file', 'url', ...liveFlags];
    if (!code) allowed.push('workspace');
    if (command === 'connect' || handle !== undefined) allowed.push(...connectionFlags);
    for (const key of Object.keys(values)) {
      if (!allowed.includes(key)) throw new Error('--' + key + ' is unsupported for ' + command + '.');
    }
    return liveCommand({ ...options, code, handle, workspace: values.workspace, baseUrl: values['base-url'],
      deviceName: values['device-name'], save: values.save || values['save-env'], exec: values.exec, once: values.once,
      runner: values.runner, newSession: values['new-session'], sessionStore: values['session-store'],
      afterSeq: values['after-seq'], untilReplayDone: values['until-replay-done'] });
  }
  if (!temporary && [values.parent, values.bio, values.all].some(value => value !== undefined)) {
    throw new Error('--parent, --bio and --all require profile temp.');
  }
  if (Object.keys(values).some(key => liveFlags.includes(key) || connectionFlags.includes(key))) {
    throw new Error('Live Link options require connect or listen.');
  }
  const setting = command === 'profile' && name === 'set';
  const selector = values['agent-profile'];
  if (selector !== undefined && command !== 'setup') throw new Error('--agent-profile is only supported by setup.');
  if (selector !== undefined) validateSelector(selector);
  const profileWorkspace = setting || temporary || selector !== undefined;
  if (profileWorkspace && values.workspace !== undefined && (!/^[1-9]\d*$/.test(values.workspace) || !Number.isSafeInteger(Number(values.workspace)))) {
    throw new Error('--workspace must be a positive safe integer.');
  }
  const workspaceId = values.workspace ? Number(values.workspace) : undefined;
  if (!temporary && extra.length && !((setting || command === 'move') && extra.length === 1)) throw new Error('Unexpected extra arguments. Use --help.');
  if (values.skill !== undefined && command !== 'skill') throw new Error('--skill is only supported by skill install or skill export.');
  if (values.write && command !== 'code') throw new Error('--write is only supported by code.');
  if (command === 'code') {
    if (name || !values.board || !/^[1-9]\d*$/.test(values.board) || !Number.isSafeInteger(Number(values.board))) throw new Error('Usage: steercards code --board ID [--write] < program.js');
    for (const key of Object.keys(values)) {
      if (!['pretty', 'board', 'write', 'project-file', 'cwd', 'env-file', 'url'].includes(key)) throw new Error('--' + key + ' is unsupported for code.');
    }
  }
  const cardCommand = command === 'move' || command === 'card' || command === 'search';
  if (cardCommand) {
    if (!name?.trim()) throw new Error(command + ' requires a card key or search text.');
    const allowed = ['pretty', 'project-file', 'cwd', 'env-file', 'url', 'workspace', 'board'];
    if (command === 'card') allowed.push('include', 'budget', 'compact');
    if (command === 'search') allowed.push('limit', 'compact');
    for (const key of Object.keys(values)) {
      if (!allowed.includes(key)) throw new Error('--' + key + ' is unsupported for ' + command + '. Use explore for board-scoped or paginated searches.');
    }
    if (values.board !== undefined && (!/^[1-9]\d*$/.test(values.board) || !Number.isSafeInteger(Number(values.board)))) throw new Error('--board must be a positive safe integer.');
    if (values.workspace !== undefined && (!/^[1-9]\d*$/.test(values.workspace) || !Number.isSafeInteger(Number(values.workspace)))) throw new Error('--workspace must be a positive safe integer.');
  }
  if (command !== 'explore' && command !== 'code' && !cardCommand && [profileWorkspace ? undefined : values.workspace, values.cursor, values['max-chars'], values.board, values.status, values.archived, values['include-relations']].some(value => value !== undefined)) {
    throw new Error('--workspace, --cursor, --max-chars, --board, --status, --archived and --include-relations are only supported by explore.');
  }
  if (pinnedRuntime && ['setup', 'config', 'skill'].includes(command)) throw new Error('Use the exact-version npm installer to configure or update this project.');
  if (command === 'setup') {
    if (name) throw new Error('Use setup --client CLIENT.');
    for (const option of ['json', 'file', 'stdin', 'limit', 'output', 'connect'] as const) {
      if (values[option] !== undefined) throw new Error(`--${option} is not supported by setup.`);
    }
    if (values.global) throw new Error('setup uses project scope; omit --global. Claude Desktop configuration is user-scoped.');
    for (const option of ['replace-agent-key', 'keep-agent-key', 'confirm-existing-key'] as const) {
      if (values[option] && !values['setup-code-stdin']) throw new Error(`--${option} requires --setup-code-stdin.`);
    }
    if (values['keep-agent-key'] && values['replace-agent-key']) throw new Error('Choose only one of --keep-agent-key or --replace-agent-key.');
    if (values.local && values.npx) throw new Error('Choose only one of --local or --npx.');
    let client = values.client;
    if (!client) {
      if (!process.stdin.isTTY || !process.stderr.isTTY) throw new Error(`Noninteractive setup requires --client: ${clients.join(', ')}.`);
      const choices = ['codex', 'claude-code', 'cursor', 'claude-desktop', 'grok-bot', 'generic'];
      const prompt = createInterface({ input: process.stdin, output: process.stderr });
      try {
        process.stderr.write('Choose a client:\n1. Codex app / CLI\n2. Claude Code\n3. Cursor\n4. Claude Desktop\n5. Grok Bot (grok-bot)\n6. Others (기타) (generic)\n');
        const answer = (await prompt.question('Client [1-6 or name]: ')).trim();
        client = /^[1-6]$/.test(answer) ? choices[Number(answer) - 1] : answer;
      } finally { prompt.close(); }
      if (!client) throw new Error('No client selected. Nothing was installed.');
    }
    const setupOptions = { ...options, cliOnly: true, client, local: values.npx ? false : values.local, mode: values.mode, dryRun: values['dry-run'] };
    if (values['setup-code-stdin']) {
      const code = await installationCode();
      secret = code;
      const result = await setupWithCode({ ...setupOptions, code, agentProfile: selector, workspaceId,
        replaceAgentKey: values['replace-agent-key'], keepAgentKey: values['keep-agent-key'], confirmExistingKey: values['confirm-existing-key'],
        onProgress: event => { process.stderr.write(JSON.stringify(event) + '\n'); },
      });
      output(result);
      if (!result.ok && result.status !== 'confirmation-required') process.exitCode = 1;
    } else if (selector !== undefined) {
      const report = await setup(setupOptions, {
        async afterPreflight(context) { await updateProjectProfile(context, selector, workspaceId); },
      });
      report.actions.unshift('verify and save project agent profile');
      output(report);
    } else output(await setup(setupOptions));
    return;
  }
  if (values['setup-code-stdin'] || values['replace-agent-key'] || values['keep-agent-key'] || values['confirm-existing-key']) throw new Error('Installation code options are only supported by setup.');
  if (values['dry-run'] || values.npx) throw new Error('--dry-run and --npx are only supported by setup.');
  if (command === 'profile') {
    const allowed = ['pretty', 'project-file', 'cwd', 'env-file', 'url', 'workspace'];
    const [action, arg] = extra;
    if (temporary && action === 'create') allowed.push('parent', 'handle', 'bio');
    if (temporary && action === 'list') allowed.push('parent', 'all');
    for (const key of Object.keys(values)) {
      if (!allowed.includes(key)) throw new Error(`--${key} is unsupported for profile.`);
    }
    if (temporary) {
      if (action !== 'create' && action !== 'list' && action !== 'end') throw new Error('Use profile temp create, list or end.');
      if (action === 'list' ? extra.length !== 1 : extra.length !== 2 || !arg.trim()) {
        throw new Error('Use profile temp create <name>, list or end <id-or-handle>.');
      }
      const config = await loadConfig(options);
      secret = config.agentKey;
      const result = await temporaryProfile(config, action === 'create'
        ? { action, name: arg, parent: values.parent, handle: values.handle, bio: values.bio }
        : action === 'list' ? { action, parent: values.parent, all: values.all } : { action, target: arg }, workspaceId);
      output({ ok: true, ...result });
      return;
    }
    if (name === 'show') { output({ ok: true, profile: profileStatus(await loadConfig(options)) }); return; }
    if (!(setting && extra[0]) && name !== 'clear') throw new Error('Use profile show, profile set <uuid|handle|@handle>, profile clear or profile temp.');
    output({ ok: true, profile: await updateProjectProfile(options, setting ? extra[0] : null, workspaceId) });
    return;
  }
  if (command === 'config') {
    if (!name) throw new Error('Choose a client. Use --help.');
    process.stdout.write(clientConfig(name, { ...options, local: values.local, mode: values.mode })); return;
  }
  if (command === 'skill') {
    if (name === 'install') {
      if (!values.client) throw new Error('skill install requires --client.');
      output(await installSkill({ client: values.client, cwd: values.cwd, global: values.global, skill: values.skill })); return;
    }
    if (name === 'export') {
      if (!values.output) throw new Error('skill export requires --output PATH.zip.');
      output({ path: await exportSkill(resolve(values.cwd ?? process.cwd(), values.output), undefined, values.skill) }); return;
    }
    throw new Error('Use skill install or skill export.');
  }
  if (!['code', 'search', 'card', 'move', 'serve', 'tools', 'describe', 'call', 'explore', 'doctor'].includes(command)) throw new Error('Unknown command. Use --help.');
  if (['serve', 'doctor'].includes(command) && name) throw new Error('Unexpected positional argument.');
  if (['describe', 'call'].includes(command) && !name) throw new Error(`${command} requires a tool name.`);
  if (values.mode && !['compact', 'full'].includes(values.mode)) throw new Error('Mode must be compact or full.');
  const limit = values.limit === undefined ? 10 : Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('--limit must be an integer from 1 to 100.');
  let args: Record<string, unknown> = {};
  if (command === 'explore') {
    if (!name?.trim()) throw new Error('explore requires one quoted command, for example: explore --workspace 123 "ls /".');
    if (!values.workspace || !/^\d+$/.test(values.workspace) || !Number.isSafeInteger(Number(values.workspace)) || Number(values.workspace) < 1) {
      throw new Error('--workspace must be a positive safe integer.');
    }
    if (values.cursor !== undefined && !values.cursor.trim()) throw new Error('--cursor must be nonempty.');
    if (values['max-chars'] !== undefined && (!/^\d+$/.test(values['max-chars']) || Number(values['max-chars']) < 1 || Number(values['max-chars']) > 16000)) {
      throw new Error('--max-chars must be an integer from 1 to 16000.');
    }
    if (values.board !== undefined && (!/^\d+$/.test(values.board) || !Number.isSafeInteger(Number(values.board)) || Number(values.board) < 1)) {
      throw new Error('--board must be a positive safe integer.');
    }
    if (values.archived !== undefined && !['active', 'archived', 'all'].includes(values.archived)) {
      throw new Error('--archived must be active, archived or all.');
    }
    const statuses = values.status?.map(value => {
      if (!value.trim()) throw new Error('--status must be a nonempty option name or positive safe integer ID.');
      if (!/^\d+$/.test(value)) return value;
      if (!Number.isSafeInteger(Number(value)) || Number(value) < 1) throw new Error('--status IDs must be positive safe integers.');
      return Number(value);
    });
    if (statuses && statuses.length > 20) throw new Error('--status accepts at most 20 alternatives.');
    for (const option of ['json', 'file', 'stdin', 'limit', 'output', 'connect', 'client', 'global', 'local', 'mode'] as const) {
      if (values[option] !== undefined) throw new Error(`--${option} is not supported by explore.`);
    }
    args = { workspaceId: Number(values.workspace), command: name,
      ...(values.cursor !== undefined ? { cursor: values.cursor } : {}),
      ...(values['max-chars'] !== undefined ? { maxChars: Number(values['max-chars']) } : {}),
      ...(values.board !== undefined ? { boardId: Number(values.board) } : {}),
      ...(statuses !== undefined ? { status: statuses.length === 1 ? statuses[0] : statuses } : {}),
      ...(values.archived !== undefined ? { archived: values.archived } : {}),
      ...(values['include-relations'] !== undefined ? { includeRelations: values['include-relations'] } : {}),
    };
  }
  if (command === 'call') {
    if ([values.json !== undefined, values.file !== undefined, values.stdin === true].filter(Boolean).length > 1) throw new Error('Choose only one of --json, --file, or --stdin.');
    const source = values.json ?? (values.file !== undefined ? await readFile(resolve(values.cwd ?? process.cwd(), values.file), 'utf8') : values.stdin ? await stdinText() : '{}');
    if (Buffer.byteLength(source) > 7 * 1024 * 1024) throw new Error('JSON input exceeds 7 MiB.');
    try { args = JSON.parse(source); } catch { throw new Error('Invalid JSON arguments.'); }
    if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new Error('Tool arguments must be a JSON object.');
  }
  const program = command === 'code' ? await stdinText(16384) : undefined;
  const config = await loadConfig(options);
  secret = config.agentKey;
  if (command === 'doctor' && !values.connect) {
    output({ ok: true, cwd: config.cwd, envFile: config.envFile, url: config.url, keySource: config.keySource, keyPresent: true, connected: false, profile: profileStatus(config) }); return;
  }
  if (pinnedRuntime && command !== 'serve') {
    const notice = await projectUpdateNotice(process.argv[1]);
    if (notice) process.stderr.write(notice + '\n');
  }
  const signal = command === 'code' ? AbortSignal.timeout(8000) : undefined;
  const runtime = new Runtime(config, { signal });
  if (command === 'serve') {
    const client = values.local ? undefined : values.client;
    const checkUpdates = client && pinnedRuntime ? () => checkForUpdate(client) : undefined;
    const updateNotice = checkUpdates ? await checkUpdates() : client && legacyLauncherNotice(client);
    if (updateNotice) process.stderr.write(updateNotice + '\n');
    const server = await startServer(runtime, { mode: (values.mode ?? 'compact') as 'compact' | 'full', updateNotice, checkUpdates });
    let closing = false;
    const close = async () => { if (closing) return; closing = true; await server.close(); await runtime.close(); };
    process.once('SIGINT', () => { void close(); });
    process.once('SIGTERM', () => { void close(); });
    return;
  }
  try {
    if (program !== undefined && signal) {
      const { runCode } = await import('./code-mode.js');
      const changes:Change[] = [];
      const report = await runCode(program, runtime, Number(values.board), Boolean(values.write), signal,
        change=>changes.push(change),config.agentProfileId);
      await signalUsage(config.cwd, changes);
      await completionNotices(config.cwd, changes);
      output(report);
      if (!report.ok) process.exitCode = 1;
      return;
    }
    if (command === 'search' || command === 'card') {
      if (values.limit !== undefined && limit > 50) throw new Error('--limit must be from 1 to 50 for search.');
      const result = await readCards(runtime, command, name!, workspaceId,
        values.limit === undefined ? 20 : limit, values.board ? Number(values.board) : undefined, context);
      if (!result?.ok) process.exitCode = 1;
      const payload = result ?? { ok: false, error: 'No product result.' };
      output(values.compact ? compactRead(command, payload) : payload);
      return;
    }
    if (command === 'tools') {
      const tools = name ? await runtime.searchTools(name, limit)
        : (await runtime.listTools()).slice(0, values.limit === undefined ? undefined : limit);
      if (values.compact) output(tools.map(tool => tool.name));
      else output(name ? tools : tools.map(tool => ({ name: tool.name, description: tool.description?.split('\n')[0] })));
      return;
    }
    if (command === 'describe') {
      const tool = await runtime.describeTool(name);
      const { outputSchema, ...inputs } = tool;
      output(values.compact ? inputs : tool);
      return;
    }
    if (command === 'doctor') {
      const report = await diagnose(runtime, config);
      output({ ok: report.connected, ...report });
      if (!report.connected) process.exitCode = 1;
      return;
    }
    let tool = command === 'explore' ? 'explore_cards' : name;
    let result;
    if (command === 'move') {
      tool = 'move_card';
      const move = await moveCard(runtime, name, extra[0] ?? '', workspaceId, values.board ? Number(values.board) : undefined);
      result = move.result;
      args = move.args;
    } else {
      result = await runtime.callTool(tool, args);
    }
    const failed = isFailure(result);
    const payload = product(result);
    if (command !== 'explore' && !failed && payload?.ok === true) {
      const changes = [usageChange(tool, payload.data, args, config.agentProfileId)];
      await signalUsage(config.cwd, changes);
      await completionNotices(config.cwd, changes);
    }
    if (command === 'explore') output(values.compact && !failed ? compactExploration(result) : result);
    else output(command === 'call' && values.pretty ? result : payload);
    if (failed) process.exitCode = 1;
  } finally { await runtime.close(); }
}
main().catch(error => {
  const message = error instanceof Error ? error.message : 'Unexpected failure.';
  const safe = secret ? message.split(secret).join('[REDACTED]') : message;
  process.stderr.write(JSON.stringify({ ok: false, error: safe }) + '\n');
  process.exitCode = 1;
});
