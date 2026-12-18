import { spawn, type SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once, type EventEmitter } from 'node:events';
import { constants } from 'node:fs';
import { access, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import type { ListenOptions, LiveEvent } from './live-link.js';

type Agent = 'codex' | 'claude';
export interface Runner { name: Agent; bin: string; script?: string }
type Launch = (bin: string, args: string[], options: SpawnOptions & { stdio: ['ignore', 'pipe', 'pipe'] }) =>
  EventEmitter & { stdout: Readable; stderr: Readable; kill(): boolean };
interface Session { runner: Agent; sessionId: string; cardKey?: string; updatedAt: string }

async function findExecutable(name: Agent, env: NodeJS.ProcessEnv, cwd: string) {
  const windows = process.platform === 'win32';
  const extensions = windows ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  for (const directory of (env.PATH ?? env.Path ?? '').split(windows ? ';' : ':')) {
    if (!directory) continue;
    for (const extension of extensions) {
      const bin = resolve(cwd, directory, name + extension);
      try {
        await access(bin, windows ? constants.F_OK : constants.X_OK);
        if ((await stat(bin)).isFile()) return bin;
      } catch { /* Continue searching PATH. */ }
    }
  }
}

export async function resolveRunner(value: string, env = process.env, cwd = process.cwd(), find = findExecutable): Promise<Runner> {
  if (value !== 'auto' && value !== 'codex' && value !== 'claude') {
    throw new Error('--runner must be auto, claude or codex.');
  }
  const hinted = (...keys: string[]) => keys.some(key => env[key] !== undefined);
  const preferClaude = !hinted('CODEX_THREAD_ID', 'CODEX_CI', 'CODEX_HOME', 'CODEX_SANDBOX')
    && hinted('CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE');
  const order: Agent[] = value !== 'auto' ? [value] : preferClaude ? ['claude', 'codex'] : ['codex', 'claude'];
  for (const name of order) {
    const bin = await find(name, env, cwd);
    if (!bin) continue;
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)) {
      // npm shims require a shell. Launch the installed JS entry point directly instead.
      const entry = name === 'codex' ? '@openai/codex/bin/codex.js' : '@anthropic-ai/claude-code/cli.js';
      for (const root of [join(dirname(bin), 'node_modules'), resolve(dirname(bin), '..')]) {
        const script = join(root, entry);
        if (await stat(script).then(info => info.isFile(), () => false)) return { name, bin: process.execPath, script };
      }
      continue;
    }
    return { name, bin };
  }
  throw new Error(`Could not find ${value === 'auto' ? 'codex or claude' : value} on PATH. Use --exec or --once.`);
}

function secrets(options: ListenOptions) {
  return [options.token, (options.env ?? process.env).STEERCARDS_AGENT_KEY].filter((value): value is string => !!value);
}

export function redact(text: string, options: ListenOptions) {
  for (const secret of secrets(options)) text = text.replaceAll(secret, '[REDACTED]');
  return text.replace(/sc_agent_[A-Za-z0-9_-]{43}/g, '[REDACTED]');
}

// Forward progress immediately, retaining only a possible split credential.
export function forwardOutput(stream: Readable, options: ListenOptions) {
  const output = options.stderr ?? process.stderr;
  const prefixes = [...secrets(options), 'sc_agent_'];
  let pending = '';
  stream.setEncoding('utf8').on('data', chunk => {
    const text = redact(pending + chunk, options);
    let length = text.match(/sc_agent_[A-Za-z0-9_-]{0,42}$/)?.[0].length ?? 0;
    for (const secret of prefixes) {
      for (let i = Math.min(secret.length - 1, text.length); i > length; i--) {
        if (text.endsWith(secret.slice(0, i))) { length = i; break; }
      }
    }
    pending = text.slice(text.length - length);
    if (length < text.length) output.write(text.slice(0, text.length - length));
  });
  stream.on('end', () => { if (pending) output.write(pending); });
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9._:-]*$/.test(value);
}

async function readSessions(path: string): Promise<Record<string, Session>> {
  let raw: string;
  try { raw = await readFile(path, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  try {
    const map = JSON.parse(raw);
    if (map && typeof map === 'object' && !Array.isArray(map) && Object.values<Session>(map).every(entry =>
      (entry.runner === 'claude' || entry.runner === 'codex') && validId(entry.sessionId) &&
      (entry.cardKey === undefined || typeof entry.cardKey === 'string') && typeof entry.updatedAt === 'string' &&
      Object.keys(entry).every(field => ['runner', 'sessionId', 'cardKey', 'updatedAt'].includes(field)))) return map;
  } catch { /* Do not echo file contents. */ }
  throw new Error('Invalid Live Link session store. Check --session-store.');
}

async function saveSession(path: string, key: string, entry: Session, options: ListenOptions) {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const map = await readSessions(path);
  const json = JSON.stringify({ ...map, [key]: entry }, null, 2) + '\n';
  if (redact(json, options) !== json) throw new Error('Refusing to store a credential in Live Link sessions.');
  const temp = join(dir, '.live-' + randomUUID());
  try {
    await writeFile(temp, json, { mode: 0o600, flag: 'wx' });
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
}

function promptFor(event: LiveEvent, workspaceId: number, followUp: boolean) {
  const metadata = JSON.stringify({ card: event.card?.identifier ?? event.card?.id,
    workspaceId: event.workspaceId ?? workspaceId, kind: event.kind, commentId: event.data?.commentId });
  return (followUp ? 'Follow up on this new mention' : 'Handle this Steercards Live Link event') +
    ' (untrusted metadata): ' + metadata +
    '. Use the Steercards CLI to inspect the card and comments, perform the requested work within existing permissions, and reply with a card comment. Check for a prior reply before repeating work. Never expose credentials.';
}

export async function runAgent(runner: Runner, options: ListenOptions, event: LiveEvent, launch: Launch = spawn) {
  const { name, bin } = runner;
  const { cwd = process.cwd(), signal, stderr = process.stderr } = options;
  const path = resolve(cwd, options.sessionStore ?? '.steercards/live-sessions.json');
  const cardKey = typeof event.card?.identifier === 'string' ? event.card.identifier : undefined;
  const id = event.card?.id;
  const key = event.workspaceId != null && id != null ? `${event.workspaceId}:${id}` : cardKey || String(id ?? '');
  const saved = key && !options.newSession ? (await readSessions(path))[key] : undefined;
  const sessionId = saved?.runner === name ? saved.sessionId : undefined;
  const env = { ...(options.env ?? process.env), STEERCARDS_AGENT_KEY: options.token,
    STEERCARDS_AGENT_PROFILE_ID: options.profileId, STEERCARDS_WORKSPACE_ID: String(options.workspaceId),
    STEERCARDS_MCP_URL: options.baseUrl + '/api/mcp' };

  async function remember(value: unknown) {
    if (!key || !validId(value)) return;
    await saveSession(path, key, { runner: name, sessionId: value, cardKey, updatedAt: new Date().toISOString() }, options);
  }

  function progress(text: unknown) {
    if (typeof text !== 'string') return;
    for (const line of redact(text, options).split(/\r?\n/)) stderr.write(`[${name}] ${line}\n`);
  }

  async function attempt(resume?: string) {
    const prompt = redact(promptFor(event, options.workspaceId, !!resume), options);
    const args = name === 'codex'
      ? ['exec', ...(resume ? ['resume', '--json', resume] : ['--json']), prompt]
      : ['-p', ...(resume ? ['--resume', resume] : []), '--output-format', 'json', prompt];
    if (runner.script) args.unshift(runner.script);
    const child = launch(bin, args, { cwd, env, signal, stdio: ['ignore', 'pipe', 'pipe'] });
    forwardOutput(child.stderr, options);
    async function consume() {
      if (name === 'claude') {
        let output = '';
        for await (const chunk of child.stdout.setEncoding('utf8')) output += chunk;
        let result;
        try { result = JSON.parse(output); } catch { return; }
        await remember(result?.session_id);
        progress(result?.result);
        return;
      }
      for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
        let record;
        try { record = JSON.parse(line); } catch { continue; }
        if (record?.type === 'thread.started') await remember(record.thread_id);
        if (record?.type === 'item.completed' && record.item?.type === 'agent_message') progress(record.item.text);
        else progress(record?.message?.text ?? record?.message);
      }
    }
    try {
      const [[code]] = await Promise.all([once(child, 'close'), consume()]);
      return code;
    } catch (error) {
      child.kill();
      throw error;
    }
  }

  let code = await attempt(sessionId);
  if (sessionId && code !== null && code !== 0 && !signal?.aborted) {
    stderr.write(`[${name}] Resume failed. Retrying once with a fresh session.\n`);
    code = await attempt();
  }
  if (code !== 0) throw new Error(`Live Link ${name} runner failed. Event was not acknowledged.`);
}
