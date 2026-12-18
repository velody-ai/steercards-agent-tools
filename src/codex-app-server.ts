import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Runner } from './live-runner.js';
import { packageInfo } from './package.js';

class UnsupportedMethod extends Error {}

interface Options {
  runner: Runner;
  cwd: string;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  sessionId?: string;
  prompt: string;
  progress(text: unknown): void;
  beforeThread(): Promise<void>;
  unsupportedThread(): Promise<void>;
  beforeTurn(id: string): Promise<string | undefined>;
}

function deny(method: string, id: unknown) {
  switch (method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval': return { id, result: { decision: 'decline' } };
    case 'item/permissions/requestApproval': return { id, result: { permissions: {}, scope: 'turn' } };
    case 'execCommandApproval':
    case 'applyPatchApproval': return { id, result: { decision: 'denied' } };
    case 'mcpServer/elicitation/request': return { id, result: { action: 'decline' } };
    case 'item/tool/requestUserInput': return { id, result: { answers: {} } };
    default: return { id, error: { code: -32601, message: 'Unsupported non-interactive request' } };
  }
}

async function sameDirectory(actual: unknown, expected: string) {
  if (typeof actual !== 'string' || !isAbsolute(actual)) return false;
  return !relative(actual, expected) || !relative(await realpath(actual), await realpath(expected));
}

// One process and at most one outstanding RPC per mention. Server requests have
// their own ID space and can arrive even while waiting for a response.
function connect({ runner, cwd, env, signal, progress }: Options) {
  const args = ['app-server', '--stdio'];
  if (runner.script) args.unshift(runner.script);
  const child = spawn(runner.bin, args, { cwd, env, windowsHide: true, stdio: 'pipe' });
  child.stderr.resume(); // Raw diagnostics can contain titles, prompts and credentials.
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let id = 0;
  let disconnected = false;
  let pending: { method: string; resolve(value: any): void; reject(error: Error): void } | undefined;
  let threadId: string | undefined;
  let turnId: string | undefined;
  const completions = new Map<string, string>();

  function fail() {
    disconnected = true;
    pending?.reject(new Error('Codex app-server connection failed.'));
  }
  child.on('error', fail);
  child.stdin.on('error', fail);
  child.stderr.on('error', fail);
  lines.on('error', fail).on('close', fail);
  signal?.addEventListener('abort', fail, { once: true });

  function send(message: object) {
    if (disconnected || signal?.aborted) throw new Error('Codex app-server unavailable.');
    child.stdin.write(JSON.stringify(message) + '\n');
  }

  lines.on('line', line => {
    if (disconnected || !line.trim()) return;
    try {
      const frame = JSON.parse(line);
      if (frame.id != null) {
        if (frame.method) send(deny(frame.method, frame.id));
        else if (frame.id === id && pending && pending.method !== 'turn/completed') {
          if (frame.error?.code === -32601) pending.reject(new UnsupportedMethod('Unsupported Codex method.'));
          else if (frame.error || !frame.result) pending.reject(new Error('Codex rejected the request.'));
          else pending.resolve(frame.result);
        }
        return;
      }
      const params = frame.params;
      if (!threadId || params?.threadId !== threadId) return;
      if (frame.method === 'error' && params.willRetry !== true && (!turnId || params.turnId === turnId)) return fail();
      if (frame.method === 'item/completed' && params.item?.type === 'agentMessage' &&
          (!turnId || params.turnId === turnId)) progress(params.item.text);
      if (frame.method === 'turn/completed' && typeof params.turn?.id === 'string') {
        if (turnId && params.turn.id !== turnId) return;
        if (completions.size >= 32) return fail();
        completions.set(params.turn.id, params.turn.status);
        if (pending?.method === 'turn/completed') pending.resolve(params.turn.status);
      }
    } catch { fail(); }
  });

  async function request(method: string, params?: object, timeout = 30000) {
    const timer = setTimeout(fail, timeout);
    try {
      return await new Promise<any>((resolve, reject) => {
        pending = { method, resolve, reject };
        if (method !== 'turn/completed') send({ id: ++id, method, params });
        else if (disconnected || signal?.aborted) fail();
      });
    } finally {
      clearTimeout(timer);
      pending = undefined;
    }
  }

  return {
    request, send,
    async turn(thread: string, prompt: string, name?: string) {
      threadId = thread;
      const result = await request('turn/start', { threadId, input: [{ type: 'text', text: prompt, text_elements: [] }] });
      turnId = result.turn?.id;
      if (typeof turnId !== 'string' || !turnId) throw new Error('Missing Codex turn ID.');
      let named = true;
      if (name) {
        try { await request('thread/name/set', { threadId, name }); }
        catch { named = false; } // A rejected rename must never replay the work.
      }
      const status = completions.get(turnId) ?? await request('turn/completed', undefined, 3600000);
      if (status !== 'completed') throw new Error('Codex turn did not complete.');
      if (!named) throw new Error('Codex completed the turn but could not name the thread. Check the card before retrying.');
    },
    close() {
      signal?.removeEventListener('abort', fail);
      disconnected = true;
      child.stdin.end();
      if (child.exitCode !== null || child.signalCode !== null) return;
      const timer = setTimeout(() => child.kill('SIGKILL'), 1500);
      timer.unref();
      child.once('close', () => clearTimeout(timer));
    },
  };
}

// Exec is safe only before creation, including an explicit method-not-found
// response. A lost response can never establish that no thread was created.
export async function runAppServer(options: Options) {
  const { cwd, env, signal, sessionId } = options;
  let client: ReturnType<typeof connect> | undefined;
  let configuredSandbox: unknown;
  let configuredApproval: unknown;
  try {
    try {
      signal?.throwIfAborted();
      client = connect(options);
      const init = await client.request('initialize', {
        clientInfo: { name: 'steercards_live_link', version: packageInfo.version },
      }, 4000);
      client.send({ method: 'initialized' });
      const userHome = process.platform === 'win32' ? env.USERPROFILE : env.HOME;
      const home = env.CODEX_HOME?.trim() ? resolve(cwd, env.CODEX_HOME) : join(userHome || homedir(), '.codex');
      if (!await sameDirectory(init.codexHome, home)) throw new Error('Different Codex home.');
      const { config } = await client.request('config/read', { cwd, includeLayers: false }, 4000);
      configuredSandbox = config.sandbox_mode;
      configuredApproval = config.approval_policy;
    } catch {
      if (sessionId || signal?.aborted) throw new Error('Cannot reconnect to Codex app-server.');
      return;
    }
    // Codex can persist a trust grant for an explicit writable cwd. In that
    // case inherit the same directory from spawn, as exec does. No policy overrides.
    const project = configuredSandbox && configuredSandbox !== 'read-only' ? {} : { cwd };
    if (!sessionId) await options.beforeThread();
    let response;
    try {
      response = sessionId
        ? await client.request('thread/resume', { ...project, threadId: sessionId })
        : await client.request('thread/start', { ...project, ephemeral: false });
    } catch (error) {
      if (sessionId || signal?.aborted || !(error instanceof UnsupportedMethod)) throw error;
      await options.unsupportedThread();
      return;
    }
    const { thread, sandbox, approvalPolicy } = response;
    if (!thread?.id || (sessionId && thread.id !== sessionId) || thread.ephemeral === true ||
        (thread.cwd && !await sameDirectory(thread.cwd, cwd)) ||
        (typeof configuredApproval === 'string' && approvalPolicy !== configuredApproval) ||
        (sandbox?.type === 'dangerFullAccess' && configuredSandbox !== 'danger-full-access') ||
        (configuredSandbox === 'read-only' && sandbox?.type !== 'readOnly')) {
      throw new Error('Unexpected Codex thread or sandbox.');
    }
    const name = await options.beforeTurn(thread.id);
    await client.turn(thread.id, options.prompt, name);
    return true;
  } finally { client?.close(); }
}
