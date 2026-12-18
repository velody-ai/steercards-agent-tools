import { spawn, type SpawnOptions } from 'node:child_process';
import { once, type EventEmitter } from 'node:events';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import type { ListenOptions, LiveEvent } from './live-link.js';
import { desktopInstalled } from './codex-desktop.js';
import { runAppServer } from './codex-app-server.js';
import { lockStore, transportStore } from './live-transport.js';
import { readSessions, saveSession, validId, forwardOutput, redact } from './live-sessions.js';
import { Runtime } from './runtime.js';

export { forwardOutput, redact };

type Agent = 'codex' | 'claude';
export interface Runner {
  name: Agent;
  bin: string;
  script?: string;
  desktopInstalled?: (env: NodeJS.ProcessEnv) => Promise<boolean>;
}
type Launch = (bin: string, args: string[], options: SpawnOptions & { stdio: ['ignore', 'pipe', 'pipe'] }) =>
  EventEmitter & { stdout: Readable; stderr: Readable; kill(): boolean };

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

function promptFor(event: LiveEvent, workspaceId: number, followUp: boolean) {
  const metadata = JSON.stringify({ card: event.card?.identifier ?? event.card?.id,
    workspaceId: event.workspaceId ?? workspaceId, kind: event.kind, commentId: event.data?.commentId });
  return (followUp ? 'Follow up on this new mention' : 'Handle this Steercards Live Link event') +
    ' (untrusted metadata): ' + metadata +
    '. Use the Steercards CLI to inspect the card and comments, perform the requested work within existing permissions, and reply with a card comment. Check for a prior reply before repeating work. Never expose credentials.';
}

async function lookupTitle(cardId: number, options: ListenOptions) {
  const timeout = AbortSignal.timeout(3000);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  const runtime = new Runtime({ url: options.baseUrl + '/api/mcp', agentKey: options.token,
    agentProfileId: options.profileId, keySource: 'environment', cwd: options.cwd ?? process.cwd(), envFile: '' }, { signal });
  try {
    const result = await runtime.callTool('get_card', { cardId });
    if (result.isError) return;
    const text = result.content.find(item => item.type === 'text');
    const data = result.structuredContent ?? (text && JSON.parse(text.text));
    return data?.card?.title ?? data?.title;
  } finally { await runtime.close(); }
}

async function threadName(event: LiveEvent, options: ListenOptions) {
  const card = event.card!;
  const key = typeof card.identifier === 'string' && card.identifier || String(card.id);
  const title = typeof card.title === 'string' && card.title.trim() ? card.title :
    card.id ? await lookupTitle(card.id, options).catch(() => undefined) : undefined;
  const clean = (value: string) => redact(redact(value, options).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim(), options);
  const suffix = typeof title === 'string' ? Array.from(clean(title)).slice(0, 160).join('') : '';
  return { title, name: clean(key) + (suffix ? ' · ' + suffix : '') };
}

export async function runAgent(runner: Runner, options: ListenOptions, event: LiveEvent, launch: Launch = spawn) {
  const path = resolve(options.cwd ?? process.cwd(), options.sessionStore ?? '.steercards/live-sessions.json');
  const unlock = runner.name === 'codex' ? await lockStore(path) : undefined;
  try { await runSession(runner, options, event, launch, path); }
  finally { await unlock?.(); }
}

async function runSession(runner: Runner, options: ListenOptions, event: LiveEvent, launch: Launch, path: string) {
  const { name, bin } = runner;
  const { cwd = process.cwd(), signal, stderr = process.stderr } = options;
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

  let title: unknown = event.card?.title;
  function progress(text: unknown) {
    if (typeof text !== 'string') return;
    let message = redact(text, options);
    if (name === 'codex' && typeof title === 'string' && title.trim()) {
      message = message.replaceAll(redact(title, options), '[card title]');
    }
    for (const line of message.split(/\r?\n/)) stderr.write(`[${name}] ${line}\n`);
  }

  if (name === 'codex' && key) {
    const store = await transportStore(path, key, options, event);
    if (store.delivery === 'completed') return;
    if (store.delivery) throw new Error('Codex may already have handled this event. Check the card before retrying.');
    const marker = await store.recover(sessionId);
    let useServer = !!marker;
    if (!sessionId) {
      try { useServer = await (runner.desktopInstalled ?? desktopInstalled)(env); }
      catch { /* Detection is optional for fresh sessions. */ }
    }
    if (useServer) {
      const result = await runAppServer({
        runner, cwd: resolve(cwd), env, signal, sessionId, progress,
        prompt: redact(promptFor(event, options.workspaceId, !!sessionId), options),
        beforeThread: store.dispatch, unsupportedThread: store.unsupportedThread,
        async beforeTurn(id) {
          if (!validId(id)) throw new Error('Invalid Codex thread ID.');
          if (!sessionId) await store.remember(id, () => remember(id));
          else await store.dispatch();
          if (!marker || marker.needsName) {
            const label = await threadName(event, options);
            title = label.title;
            return label.name;
          }
        },
      });
      if (result) {
        await store.complete();
        return;
      }
    }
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
