import { spawn } from 'node:child_process';
import { on } from 'node:events';
import { hostname } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { forwardOutput, redact, runAgent, type Runner } from './live-runner.js';
import { profileIdPattern, validateMcpUrl } from './config.js';

interface Pairing { workspaceId: number; profileId: string; keyId: string; token: string }
interface Connection { baseUrl: string; workspaceId: number; profileId: string; token: string }
export interface LiveEvent {
  type: 'event';
  seq: number;
  kind?: string;
  deliveryId?: string;
  eventId?: string;
  workspaceId?: number;
  data?: { commentId?: number | string };
  card?: { id?: number; identifier?: string; title?: string };
  [key: string]: unknown;
}
export interface ListenOptions extends Connection {
  afterSeq?: number;
  once?: boolean;
  untilReplayDone?: boolean;
  exec?: string;
  runner?: Runner;
  newSession?: boolean;
  sessionStore?: string;
  env?: NodeJS.ProcessEnv;
  stderr?: Pick<NodeJS.WritableStream, 'write'>;
  cwd?: string;
  signal?: AbortSignal;
  heartbeatMs?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  onEvent?: (event: LiveEvent) => void | Promise<void>;
  onStatus?: (status: string, details?: Record<string, number>) => void;
}

function sequence(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function headers(connection: Connection) {
  return { Authorization: 'Bearer ' + connection.token, 'X-Agent-Profile-Id': connection.profileId };
}

async function request(url: URL, method: string, body: object, auth?: Record<string, string>, signal = AbortSignal.timeout(15000)) {
  try {
    return await fetch(url, {
      method, body: JSON.stringify(body), redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...auth },
    });
  } catch { throw new Error('Live Link request failed. Check the server address and connection.'); }
}

export async function exchangePairingCode({ baseUrl, code, deviceName = hostname() }: {
  baseUrl: string; code: string; deviceName?: string;
}): Promise<Pairing> {
  if (!/^\d{6}$/.test(code)) throw new Error('Expected a six-digit pairing code.');
  const name = deviceName.replace(/[^\p{L}\p{M}\p{N} ._()'’-]/gu, '-').trim().slice(0, 64).replace(/[\uD800-\uDBFF]$/, '').trim();
  const url = new URL('/api/agent-delivery/pairing/exchange', validateMcpUrl(baseUrl));
  const response = await request(url, 'POST', { code, deviceName: name || 'Computer' });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 400) throw new Error('Invalid or already used pairing code.');
    if (response.status === 410) throw new Error('Pairing code expired. Request a new code.');
    throw new Error(`Pairing failed (HTTP ${response.status}).`);
  }
  const data = await response.json().catch(() => null) as Pairing | null;
  if (!data || !sequence(data.workspaceId) || !data.workspaceId || !profileIdPattern.test(data.profileId)
    || typeof data.keyId !== 'string' || typeof data.token !== 'string' || !/^[!-~]+$/.test(data.token)) {
    throw new Error('Invalid pairing response.');
  }
  return { workspaceId: data.workspaceId, profileId: data.profileId, token: data.token, keyId: data.keyId };
}

export async function connectLocal({ baseUrl, token, handle, workspaceId, deviceName }: {
  baseUrl: string; token: string; handle: string; workspaceId?: number; deviceName?: string;
}) {
  const url = new URL('/api/agent-delivery/connect-local', validateMcpUrl(baseUrl));
  const response = await request(url, 'POST', {
    handle, ...(workspaceId && { workspaceId }), ...(deviceName && { deviceName }),
  }, { Authorization: 'Bearer ' + token });
  if (!response.ok) {
    await response.body?.cancel();
    switch (response.status) {
      case 400: throw new Error('Check the handle and pass --workspace <id> to select a workspace.');
      case 401: throw new Error('Live Link rejected the existing Agent Key. Check STEERCARDS_AGENT_KEY.');
      case 403: throw new Error('The Agent Key cannot access this profile. Check workspace access and profile binding.');
      case 404: throw new Error('Agent profile not found. Check the handle and workspace.');
      default: throw new Error(`Live Link connection failed (HTTP ${response.status}).`);
    }
  }
  const data = await response.json().catch(() => null) as { workspaceId: number; profileId: string; handle: string } | null;
  if (!data || !sequence(data.workspaceId) || !data.workspaceId || (workspaceId && data.workspaceId !== workspaceId)
    || typeof data.profileId !== 'string' || !profileIdPattern.test(data.profileId)
    || typeof data.handle !== 'string' || !data.handle.trim() || data.handle.includes(token)) {
    throw new Error('Invalid Live Link connection response.');
  }
  // Keep the authenticated socket on the configured origin, regardless of returned URLs.
  return { baseUrl, token, workspaceId: data.workspaceId, profileId: data.profileId, handle: data.handle };
}

export async function registerSocketDelivery(connection: Connection) {
  const url = new URL('/api/agent-profiles/' + encodeURIComponent(connection.profileId) + '/delivery', validateMcpUrl(connection.baseUrl));
  const response = await request(url, 'PUT', { workspaceId: connection.workspaceId, kind: 'socket' }, headers(connection));
  await response.body?.cancel();
  if (!response.ok) throw new Error(`Socket registration failed (HTTP ${response.status}).`);
}

async function sendReceipt(options: ListenOptions, event: LiveEvent) {
  const { kind, data, deliveryId, eventId } = event;
  if (options.signal?.aborted || !(kind === 'assignment' || (kind === 'mention' && data?.commentId))) return;
  if (typeof deliveryId !== 'string' || !/^[1-9]\d*$/.test(deliveryId)
    || typeof eventId !== 'string' || !profileIdPattern.test(eventId.toLowerCase())) return;

  try {
    const url = new URL('/api/agent-profiles/' + encodeURIComponent(options.profileId) + '/delivery/receipt', validateMcpUrl(options.baseUrl));
    const timeout = AbortSignal.timeout(3000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const response = await request(url, 'POST', { workspaceId: options.workspaceId, deliveryId, eventId }, headers(options), signal);
    await response.body?.cancel();
  } catch {
    // Receipt failures must never prevent execution or completion acknowledgement.
  }
}

function handleEvent(options: ListenOptions, event: LiveEvent, line: string) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(options.exec!, {
      shell: true, cwd: options.cwd, signal: options.signal, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...(options.env ?? process.env), STEERCARDS_EVENT_JSON: line.trimEnd(), STEERCARDS_WORKSPACE_ID: String(options.workspaceId),
        STEERCARDS_AGENT_PROFILE_ID: options.profileId, STEERCARDS_EVENT_SEQ: String(event.seq),
        STEERCARDS_EVENT_KIND: event.kind ?? '', STEERCARDS_CARD_ID: String(event.card?.id ?? ''),
        STEERCARDS_CARD_KEY: event.card?.identifier ?? '' },
    });
    forwardOutput(child.stdout, options);
    forwardOutput(child.stderr, options);
    const fail = () => reject(new Error('Live Link handler failed. Event was not acknowledged.'));
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.once('close', code => code === 0 ? resolve() : fail());
    child.stdin.end(line);
  });
}

async function emitEvent(options: ListenOptions, event: LiveEvent) {
  const output = options.runner?.name === 'codex' && event.card ? { ...event, card: { ...event.card, title: undefined } } : event;
  const line = redact(JSON.stringify(output), options) + '\n';
  if (options.onEvent) await options.onEvent(event);
  else await new Promise<void>((resolve, reject) => {
    process.stdout.write(line, error => error ? reject(error) : resolve());
  });
  if (options.signal?.aborted) return;
  if (options.runner) await runAgent(options.runner, options, event);
  else if (options.exec) await handleEvent(options, event, line);
}

type Frame = LiveEvent | { type: 'hello'; ackedSeq: number } | { type: 'error' }
  | { type: 'replay_done'; hasMore: boolean; nextAfterSeq: number };

function parseFrame(text: string): Frame {
  try {
    const frame = JSON.parse(text);
    if (frame && typeof frame.type === 'string') return frame;
  } catch { /* Never echo untrusted frames. */ }
  throw new Error('Invalid Live Link message.');
}

// Keep reading control messages while an asynchronous event handler is running.
function heartbeat(socket: WebSocket, interval: number) {
  let waiting = false;
  socket.on('message', data => { if (data.toString() === 'pong') waiting = false; });
  return setInterval(() => {
    if (socket.readyState !== WebSocket.OPEN || socket.isPaused) return;
    if (waiting) return socket.terminate();
    waiting = true;
    socket.send('ping');
  }, interval);
}

async function* frames(socket: WebSocket) {
  const messages = on(socket, 'message', { close: ['close'], highWaterMark: 100, lowWaterMark: 10 });
  try {
    while (true) {
      // Transport errors end this attempt. Protocol and handler errors must propagate.
      const next = await messages.next().catch(() => null);
      if (!next || next.done || socket.readyState !== WebSocket.OPEN) return;
      const text = next.value[0].toString();
      if (text !== 'pong') yield parseFrame(text);
    }
  } finally { await messages.return?.(); }
}

export async function listenLiveLink(options: ListenOptions) {
  const { signal, onStatus, heartbeatMs = 20000, initialBackoffMs = 1000, maxBackoffMs = 30000 } = options;
  const url = new URL('/api/agent-delivery/socket', validateMcpUrl(options.baseUrl));
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('workspaceId', String(options.workspaceId));
  url.searchParams.set('profileId', options.profileId);
  let lastAckedSeq = options.afterSeq;
  let backoff = initialBackoffMs;
  while (!signal?.aborted) {
    if (lastAckedSeq !== undefined) url.searchParams.set('afterSeq', String(lastAckedSeq));
    const socket = new WebSocket(url, { headers: headers(options), handshakeTimeout: 15000,
      closeTimeout: 1500, maxPayload: 1024 * 1024, perMessageDeflate: false });
    const closed = new Promise<void>(resolve => socket.once('close', () => resolve()));
    const closeSocket = () => socket.close(1000);
    signal?.addEventListener('abort', closeSocket, { once: true });
    let rejected = 0;
    socket.on('unexpected-response', (_request, response) => {
      rejected = response.statusCode;
      response.destroy();
      socket.terminate();
    });
    socket.on('error', () => socket.terminate());
    const timer = heartbeat(socket, heartbeatMs);
    try {
      for await (const frame of frames(socket)) {
        if (signal?.aborted) return;
        if (frame.type === 'hello') {
          if (sequence(frame.ackedSeq)) lastAckedSeq ??= frame.ackedSeq;
          onStatus?.('connected');
        } else if (frame.type === 'replay_done') {
          if (frame.hasMore) {
            if (!sequence(frame.nextAfterSeq)) throw new Error('Invalid replay cursor.');
            socket.send(JSON.stringify({ type: 'resume', afterSeq: frame.nextAfterSeq }));
          } else {
            onStatus?.('replay_done');
            if (options.untilReplayDone) return;
          }
        } else if (frame.type === 'error') {
          throw new Error('Live Link server rejected the stream.');
        } else if (frame.type === 'event') {
          const { seq } = frame;
          if (!sequence(seq) || !seq) throw new Error('Invalid event sequence.');
          await sendReceipt(options, frame);
          if (signal?.aborted) return;
          await emitEvent(options, frame);
          if (socket.readyState !== WebSocket.OPEN) break;
          const sent = await new Promise<boolean>(resolve => {
            socket.send(JSON.stringify({ type: 'ack', seq }), error => resolve(!error));
          });
          if (!sent) break;
          lastAckedSeq = Math.max(lastAckedSeq ?? 0, seq);
          backoff = initialBackoffMs;
          if (options.once) return;
        }
      }
    } catch (error) {
      if (!signal?.aborted) throw error;
    } finally {
      clearInterval(timer);
      signal?.removeEventListener('abort', closeSocket);
      closeSocket();
      await closed;
    }
    if (signal?.aborted) return;
    if (rejected && rejected < 500 && rejected !== 429 && rejected !== 408) throw new Error(`Live Link upgrade rejected (HTTP ${rejected}).`);
    onStatus?.('reconnecting', { delayMs: backoff });
    await delay(backoff, undefined, { signal }).catch(() => {});
    backoff = Math.min(maxBackoffMs, backoff * 2);
  }
}
