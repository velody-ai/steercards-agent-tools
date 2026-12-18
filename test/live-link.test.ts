import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { createServer, type ServerResponse } from 'node:http';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { WebSocketServer, type WebSocket } from 'ws';
import { connectLocal, exchangePairingCode, listenLiveLink, type LiveEvent, type ListenOptions } from '../src/live-link.js';
import { liveCommand } from '../src/live-command.js';
import { forwardOutput, resolveRunner, runAgent } from '../src/live-runner.js';

const profileId = '550e8400-e29b-41d4-a716-446655440000';
const token = 'sc_agent_' + 'A'.repeat(43);
const pairing = { token, profileId, workspaceId: 42, keyId: 'key-1' };
const hello = { type: 'hello', profileId, ackedSeq: 10, latestSeq: 12 };
const event = (seq: number) => ({ type: 'event', seq, kind: 'mention', card: { id: 15, identifier: 'SC-15' } });
const done = { type: 'replay_done', latestSeq: 12, hasMore: false, nextAfterSeq: 12 };
const send = (socket: WebSocket, frame: object) => socket.send(JSON.stringify(frame));

const receiptPath = '/api/agent-profiles/' + profileId + '/delivery/receipt';
const eventId = '22222222-2222-4222-8222-222222222222';
const assignment = { ...event(11), kind: 'assignment', deliveryId: '502', eventId };

async function fixture(t: TestContext, start: (socket: WebSocket, index: number) => void = () => {},
  receipt?: (res: ServerResponse) => void) {
  const requests: any[] = [];
  const upgrades: URL[] = [];
  const wss = new WebSocketServer({ noServer: true });
  const server = createServer(async (req, res) => {
    if (req.url === '/api/mcp' && req.method !== 'POST') { res.writeHead(405).end(); return; }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests.push({ path: req.url, method: req.method, headers: req.headers, body });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === receiptPath) {
      if (receipt) receipt(res);
      else res.end(JSON.stringify({ ...body, receivedAt: new Date().toISOString(), newlyReceived: true }));
    } else if (req.url === '/api/mcp') {
      if (body.id === undefined) { res.writeHead(202).end(); return; }
      const result = body.method === 'initialize'
        ? { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'test', version: '1' } }
        : body.method === 'tools/list' ? { tools: [{ name: 'list_workspaces', inputSchema: { type: 'object' } }] }
        : { content: [], structuredContent: { ok: true, data: { workspaces: [{ id: 42 }] } } };
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }));
    } else if (req.url === '/api/agent-delivery/connect-local') {
      res.end(JSON.stringify({ workspaceId: 42, profileId, handle: body.handle, displayName: 'Bot',
        socketUrl: 'wss://example.invalid', endpoint: 'socket' }));
    } else if (req.method === 'PUT') {
      res.end('{}');
    } else {
      res.statusCode = ['012345', '123456'].includes(body.code) ? 200 : body.code === '111111' ? 410 : 400;
      res.end(JSON.stringify(res.statusCode === 200 ? pairing : { message: token }));
    }
  });
  server.on('upgrade', (req, socket, head) => {
    assert.ok(req.headers.authorization === 'Bearer ' + token, 'Incorrect upgrade authorization');
    assert.equal(req.headers['x-agent-profile-id'], profileId);
    const url = new URL(req.url!, 'http://localhost');
    assert.equal(url.pathname, '/api/agent-delivery/socket');
    assert.equal(url.searchParams.get('profileId'), profileId);
    assert.equal(url.searchParams.get('workspaceId'), '42');
    assert.ok(!url.href.includes(token));
    upgrades.push(url);
    wss.handleUpgrade(req, socket, head, ws => {
      send(ws, hello);
      start(ws, upgrades.length);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return { baseUrl: 'http://127.0.0.1:' + address.port, requests, upgrades };
}

test('CLI routes handles to local delivery and reserves six-digit positional codes for pairing', { timeout: 20000 }, async t => {
  const { baseUrl, requests, upgrades } = await fixture(t, socket => send(socket, event(11)));
  const cwd = await mkdtemp(join(tmpdir(), 'live-local-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const file = join(cwd, '.env');
  const original = `STEERCARDS_BASE_URL=${baseUrl}\r\nSTEERCARDS_AGENT_KEY="${token}" # keep\r\n`;
  const oldId = '550e8400-e29b-41d4-a716-446655440001';
  await writeFile(file, original + `STEERCARDS_AGENT_PROFILE_ID=${oldId}\r\n`);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('STEERCARDS_')));
  const run = (...args: string[]) => promisify(execFile)(process.execPath,
    ['--import', 'tsx', 'src/cli.ts', ...args, '--cwd', cwd, '--once'], { env, timeout: 5000 });
  for (const args of [['connect', 'codex'], ['connect', ' @codex ', '--save-env'],
    ['connect', '--handle', '@codex'], ['listen', '--handle', 'codex', '--workspace', '42', '--device-name', 'Laptop', '--after-seq', '8']]) {
    const { stdout, stderr } = await run(...args);
    assert.deepEqual(JSON.parse(stdout), event(11));
    assert.ok(!stderr.includes(token));
    assert.deepEqual(JSON.parse(stderr.split('\n')[0]), { status: 'connected_local', workspaceId: 42, profileId, handle: 'codex' });
    assert.equal(requests.length, 1);
    const request = requests.pop();
    assert.equal(request.method, 'POST');
    assert.equal(request.path, '/api/agent-delivery/connect-local');
    assert.equal(request.headers.authorization, 'Bearer ' + token);
    assert.equal(request.headers['x-agent-profile-id'], undefined);
    assert.equal(request.headers['content-type'], 'application/json');
    assert.equal(request.headers.accept, 'application/json');
    assert.deepEqual(request.body, args[0] === 'listen' ? { handle: 'codex', workspaceId: 42, deviceName: 'Laptop' } : { handle: 'codex' });
    assert.equal(await readFile(file, 'utf8'), original + `STEERCARDS_AGENT_PROFILE_ID=${upgrades.length === 1 ? oldId : profileId}\r\n`);
  }
  assert.equal(upgrades.length, 4);
  assert.equal(upgrades.at(-1)?.searchParams.get('afterSeq'), '8');
  await run('connect', '123456');
  assert.deepEqual(requests.map(r => r.path), ['/api/agent-delivery/pairing/exchange']);
  assert.equal(upgrades.length, 5);
});

test('connect-local accepts only the resolved identity and keeps the configured origin and key', async t => {
  const baseUrl = 'https://local.example';
  const input = { baseUrl, token, handle: 'codex', workspaceId: 42 };
  const response = { workspaceId: 42, profileId, handle: 'codex', token: 'unexpected', socketUrl: 'wss://example.invalid' };
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(response));
  assert.deepEqual(await connectLocal(input), { ...input, profileId });
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(String(url), baseUrl + '/api/agent-delivery/connect-local');
  assert.equal(init?.method, 'POST');
  assert.deepEqual(JSON.parse(String(init?.body)), { handle: 'codex', workspaceId: 42 });
  assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + token);
  response.workspaceId = 43;
  await assert.rejects(connectLocal(input), /Invalid Live Link/);
  response.workspaceId = 42;
  response.handle = token;
  await assert.rejects(connectLocal(input), /Invalid Live Link/);
});

test('local delivery explains missing keys and rejected requests without leaking response bodies', async t => {
  const baseUrl = 'https://local.example';
  let status = 400;
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ message: token }, { status }));
  const cwd = await mkdtemp(join(tmpdir(), 'live-errors-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await assert.rejects(liveCommand({ cwd, handle: 'codex', baseUrl, env: {}, save: true }),
    /No existing STEERCARDS_AGENT_KEY.*\.env.*steercards setup.*connect <6-digit-code> --save-env/);
  assert.equal(existsSync(join(cwd, '.env')), false);
  assert.equal(fetch.mock.callCount(), 0);
  for (const [code, pattern] of [[400, /--workspace <id>/], [401, /Agent Key/],
    [403, /profile binding/], [404, /profile not found/], [500, /HTTP 500/]] as const) {
    status = code;
    await assert.rejects(liveCommand({ cwd, handle: 'bot', env: { STEERCARDS_AGENT_KEY: token, STEERCARDS_MCP_URL: baseUrl + '/api/mcp' } }),
      (error: Error) => pattern.test(error.message) && !error.message.includes(token));
  }
});

test('pairing preserves leading zeros and hides rejected response bodies', async t => {
  const { baseUrl, requests } = await fixture(t);
  const pair = (code: string) => exchangePairingCode({ baseUrl, code, deviceName: 'My Laptop' });
  assert.deepEqual(await pair('012345'), pairing);
  assert.equal(requests[0].path, '/api/agent-delivery/pairing/exchange');
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].headers['content-type'], 'application/json');
  assert.deepEqual(requests[0].body, { code: '012345', deviceName: 'My Laptop' });
  await assert.rejects(pair('000000'), { message: 'Invalid or already used pairing code.' });
  await assert.rejects(pair('111111'), { message: 'Pairing code expired. Request a new code.' });
  await assert.rejects(pair('123'), /six-digit/);
  assert.equal(requests.length, 3);
});

test('connect saves both fields safely, then listen discovers the workspace and registers delivery', { timeout: 10000 }, async t => {
  const acks: object[] = [];
  const { baseUrl, requests, upgrades } = await fixture(t, socket => {
    socket.on('message', raw => acks.push(JSON.parse(raw.toString())));
    send(socket, event(11));
    send(socket, done);
  });
  const cwd = await mkdtemp(join(tmpdir(), 'live-project-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const file = join(cwd, '.env');
  const original = '# project\r\nOTHER="keep"\r\nSTEERCARDS_AGENT_KEY="old" # key\r\n';
  await writeFile(file, original);
  let stdout = '', stderr = '';
  t.mock.method(process.stdout, 'write', (text: string, cb?: () => void) => { stdout += text; cb?.(); return true; });
  t.mock.method(process.stderr, 'write', (text: string) => { stderr += text; return true; });
  const options = { cwd, baseUrl, env: {}, once: true };
  await liveCommand({ ...options, code: '012345', save: true, deviceName: 'abc/def' });
  assert.equal(requests[0].body.deviceName, 'abc-def');
  assert.equal(await readFile(file, 'utf8'), original.replace('"old"', token) + 'STEERCARDS_AGENT_PROFILE_ID=' + profileId + '\r\n');
  await liveCommand(options);
  const put = requests.at(-1);
  assert.equal(put.method, 'PUT');
  assert.equal(put.path, '/api/agent-profiles/' + profileId + '/delivery');
  assert.ok(put.headers.authorization === 'Bearer ' + token, 'Incorrect registration authorization');
  assert.equal(put.headers['x-agent-profile-id'], profileId);
  assert.deepEqual(put.body, { workspaceId: 42, kind: 'socket' });
  assert.equal(upgrades.length, 2);
  assert.deepEqual(acks, [{ type: 'ack', seq: 11 }, { type: 'ack', seq: 11 }]);
  assert.equal(stdout, (JSON.stringify(event(11)) + '\n').repeat(2));
  assert.ok(!stderr.includes(token));
  assert.deepEqual(stderr.trim().split('\n').map(line => JSON.parse(line).status), ['paired', 'connected', 'registered', 'connected']);
});

test('heartbeat, reconnect cursor, paginated replay and acknowledgements stay ordered', { timeout: 5000 }, async t => {
  const received: number[] = [];
  const frames: object[] = [];
  const { baseUrl, upgrades } = await fixture(t, (socket, index) => {
    let started = false;
    socket.on('message', raw => {
      if (raw.toString() === 'ping') {
        socket.send('pong');
        if (!started) send(socket, event(index + 10));
        started = true;
        return;
      }
      const value = JSON.parse(raw.toString());
      frames.push(value);
      if (index === 1) socket.terminate();
      else if (value.type === 'resume') { send(socket, event(13)); send(socket, done); }
      else if (value.seq === 12) send(socket, { ...done, hasMore: true });
    });
  });
  await listenLiveLink({ baseUrl, ...pairing, afterSeq: 10, heartbeatMs: 50, initialBackoffMs: 5,
    untilReplayDone: true, onEvent: value => { received.push(value.seq); } });
  assert.deepEqual(upgrades.map(url => url.searchParams.get('afterSeq')), ['10', '11']);
  assert.deepEqual(received, [11, 12, 13]);
  assert.deepEqual(frames, [{ type: 'ack', seq: 11 }, { type: 'ack', seq: 12 }, { type: 'resume', afterSeq: 12 }, { type: 'ack', seq: 13 }]);
});

test('Live Link sends receipts before assignments and comment mentions only', { timeout: 5000 }, async t => {
  const mention = { ...assignment, kind: 'mention', deliveryId: '503', data: { commentId: 7 } };
  const events = [
    assignment, mention, { ...mention, data: {} }, { ...mention, kind: 'answer' }, { ...mention, kind: 'handoff' },
    { ...assignment, deliveryId: undefined }, { ...assignment, eventId: undefined },
    ...['0', '-1', '1.5', 502].map(deliveryId => ({ ...assignment, deliveryId })),
    { ...assignment, eventId: 'invalid' },
  ];
  const acks: object[] = [];
  const { baseUrl, requests } = await fixture(t, socket => {
    socket.on('message', raw => acks.push(JSON.parse(raw.toString())));
    events.forEach((value, i) => send(socket, { ...value, seq: 11 + i }));
    send(socket, done);
  });
  const handled: number[] = [];
  await listenLiveLink({ baseUrl, ...pairing, untilReplayDone: true, onEvent: value => {
    handled.push(value.seq);
    assert.equal(requests.length, Math.min(handled.length, 2));
  } });
  assert.deepEqual(handled, events.map((_, i) => 11 + i));
  assert.deepEqual(acks, handled.map(seq => ({ type: 'ack', seq })));
  assert.equal(requests.length, 2);
  for (const [i, req] of requests.entries()) {
    assert.equal(req.method, 'POST');
    assert.equal(req.path, receiptPath);
    assert.ok(req.headers.authorization === 'Bearer ' + token);
    assert.equal(req.headers['x-agent-profile-id'], profileId);
    assert.equal(req.headers['content-type'], 'application/json');
    assert.deepEqual(req.body, { workspaceId: 42, deliveryId: events[i].deliveryId, eventId });
  }
});

for (const failure of ['HTTP 500', 'HTTP 409', 'redirect', 'network error', 'timeout']) {
  test('receipt ' + failure + ' still allows execution and ack', { timeout: 7000 }, async t => {
    const steps: unknown[] = [];
    const { baseUrl, requests } = await fixture(t, socket => {
      socket.on('message', raw => steps.push(JSON.parse(raw.toString())));
      send(socket, assignment);
    }, res => {
      steps.push('receipt');
      if (failure === 'timeout') return;
      if (failure === 'network error') res.destroy();
      else if (failure === 'redirect') res.writeHead(307, { Location: '/unexpected' }).end();
      else res.writeHead(failure === 'HTTP 500' ? 500 : 409).end('private response');
    });
    await listenLiveLink({ baseUrl, ...pairing, once: true, onEvent: () => { steps.push('handled'); } });
    assert.equal(requests.length, 1);
    assert.deepEqual(steps, ['receipt', 'handled', { type: 'ack', seq: 11 }]);
  });
}

test('a successful receipt does not acknowledge a failed handler', { timeout: 5000 }, async t => {
  const acks: object[] = [];
  const { baseUrl, requests } = await fixture(t, socket => {
    socket.on('message', raw => acks.push(JSON.parse(raw.toString())));
    send(socket, assignment);
  });
  await assert.rejects(listenLiveLink({ baseUrl, ...pairing, once: true, onEvent: () => {
    assert.equal(requests.length, 1);
    throw new Error('handler rejected event');
  } }), /handler rejected event/);
  assert.deepEqual(acks, []);
});

test('exec receives JSON on stdin and must succeed before ack', { timeout: 5000 }, async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'live-handler-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const file = join(cwd, 'result');
  await writeFile(join(cwd, 'handler.cjs'), `
    const fs = require('node:fs');
    const event = JSON.parse(fs.readFileSync(0));
    const { STEERCARDS_EVENT_SEQ, STEERCARDS_EVENT_KIND, STEERCARDS_CARD_ID } = process.env;
    setTimeout(() => fs.writeFileSync('result', JSON.stringify([event, STEERCARDS_EVENT_SEQ, STEERCARDS_EVENT_KIND, STEERCARDS_CARD_ID])), 40);
  `);
  const acks: object[] = [];
  const { baseUrl } = await fixture(t, socket => {
    socket.on('message', raw => {
      assert.ok(existsSync(file));
      acks.push(JSON.parse(raw.toString()));
    });
    send(socket, event(11));
    send(socket, event(12));
  });
  const options = { baseUrl, ...pairing, cwd, once: true, onEvent: () => {} };
  await listenLiveLink({ ...options, exec: 'node handler.cjs' });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), [event(11), '11', 'mention', '15']);
  await assert.rejects(listenLiveLink({ ...options, exec: 'node -e "process.exit(1)"' }), /handler failed/);
  assert.deepEqual(acks, [{ type: 'ack', seq: 11 }]);
});

test('empty replay, cancellation and server errors close without leaking server text', { timeout: 5000 }, async t => {
  const { baseUrl, upgrades } = await fixture(t, (socket, index) => {
    if (index === 1) send(socket, done);
    if (index === 3) send(socket, { type: 'error', code: token });
  });
  await listenLiveLink({ baseUrl, ...pairing, untilReplayDone: true });
  const controller = new AbortController();
  await listenLiveLink({ baseUrl, ...pairing, signal: controller.signal, onStatus: () => controller.abort() });
  await assert.rejects(listenLiveLink({ baseUrl, ...pairing }), { message: 'Live Link server rejected the stream.' });
  assert.deepEqual(upgrades.map(url => url.searchParams.get('afterSeq')), [null, null, null]);
});

test('repeated disconnects back off exponentially and cancellation interrupts the retry', { timeout: 5000 }, async t => {
  const { baseUrl } = await fixture(t, socket => socket.terminate());
  const delays: number[] = [];
  const controller = new AbortController();
  await listenLiveLink({ baseUrl, ...pairing, initialBackoffMs: 5, maxBackoffMs: 15, signal: controller.signal,
    onStatus(status, details) {
      if (status !== 'reconnecting') return;
      delays.push(details!.delayMs);
      if (delays.length === 4) controller.abort();
    },
  });
  assert.deepEqual(delays, [5, 10, 15, 15]);
});

test('auto prefers available agent hints, then PATH order, and explains missing runners', async () => {
  const detect = async (env: NodeJS.ProcessEnv, available = ['claude', 'codex']) =>
    (await resolveRunner('auto', env, '.', async name => available.includes(name) ? name : undefined)).name;
  for (const key of ['CODEX_THREAD_ID', 'CODEX_CI', 'CODEX_HOME', 'CODEX_SANDBOX']) {
    assert.equal(await detect({ [key]: '1', CLAUDECODE: '1' }), 'codex');
  }
  for (const key of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE']) {
    assert.equal(await detect({ [key]: '1' }), 'claude');
  }
  assert.equal(await detect({}), 'codex');
  assert.equal(await detect({ CODEX_HOME: 'x' }, ['claude']), 'claude');
  assert.equal(await detect({ CLAUDECODE: '1' }, ['codex']), 'codex');
  await assert.rejects(detect({}, []), /codex.*claude.*--exec.*--once/);
});

test('exec forwards both streams with split secrets redacted and leaves stdout as JSONL', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'live-output-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(join(cwd, 'output.cjs'), `
    const { STEERCARDS_EVENT_JSON, STEERCARDS_CARD_KEY, TEST_TOKEN } = process.env;
    console.log('out', JSON.parse(STEERCARDS_EVENT_JSON).seq, STEERCARDS_CARD_KEY, TEST_TOKEN);
    process.stderr.write('err ' + TEST_TOKEN.slice(0, 13));
    setTimeout(() => process.stderr.write(TEST_TOKEN.slice(13)), 10);
  `);
  const { baseUrl } = await fixture(t, ws => send(ws, event(11)));
  let stdout = '', stderr = '';
  t.mock.method(process.stdout, 'write', (text: string, cb: () => void) => { stdout += text; cb(); return true; });
  await listenLiveLink({ baseUrl, cwd, ...pairing, once: true, exec: 'node output.cjs',
    env: { ...process.env, TEST_TOKEN: token }, stderr: { write(text) { stderr += text; return true; } } });
  assert.equal(stdout, JSON.stringify(event(11)) + '\n');
  assert.match(stderr, /out 11 SC-15 \[REDACTED\]/);
  assert.match(stderr, /err \[REDACTED\]/);
  assert.ok(!stderr.includes(token));
});

test('PATH detection checks executable access and respects PATHEXT', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'live path-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const env = { PATH: cwd, PATHEXT: '.EXE' };
  if (process.platform !== 'win32') await writeFile(join(cwd, 'codex'), '', { mode: 0o600 });
  const bin = join(cwd, process.platform === 'win32' ? 'claude.EXE' : 'claude');
  await writeFile(bin, '', { mode: 0o700 });
  assert.deepEqual(await resolveRunner('auto', env), { name: 'claude', bin });
});

for (const name of ['codex', 'claude'] as const) {
  test(`${name} saves, resumes, falls back once and isolates sessions per card`, { timeout: 15000 }, async t => {
    const cwd = await mkdtemp(join(tmpdir(), 'live runner-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const store = join(cwd, '.steercards', 'live-sessions.json');
    const args: string[][] = [];
    const runner = { name, bin: join(cwd, name) };
    const launch: NonNullable<Parameters<typeof runAgent>[3]> = (bin, argv, config) => {
      assert.equal(bin, runner.bin);
      assert.equal(config.cwd, cwd);
      assert.ok(!config.shell);
      assert.deepEqual(config.stdio, ['ignore', 'pipe', 'pipe']);
      const n = args.push(argv);
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
      const fail = n === 3 || config.env?.FAIL_ALL;
      const id = n === 2 ? 'session1' : 'session' + n;
      child.stderr.end('working ' + token + '\n');
      if (!fail && name === 'codex') {
        child.stdout.write(JSON.stringify({ type: 'thread.started', thread_id: id, token }) + '\n');
        child.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'done ' + token } }) + '\n');
      } else if (!fail) {
        child.stdout.write(JSON.stringify({ session_id: id, result: 'done ' + token, token }, null, 2));
      }
      // The first Codex process cannot finish until its thread ID is on disk.
      const timer = setInterval(() => {
        if (name === 'codex' && n === 1 && !existsSync(store)) return;
        clearInterval(timer);
        child.stdout.end();
        child.emit('close', fail ? 1 : 0);
      }, 5);
      t.after(() => clearInterval(timer));
      return child;
    };
    let stderr = '';
    const options = { ...pairing, cwd, baseUrl: 'https://steercards.com', stderr: { write(text: string) { stderr += text; return true; } } };
    const mention = { ...event(11), type: 'event' as const, workspaceId: 42, data: { commentId: 99 }, token };
    const sessions = async () => JSON.parse(await readFile(store, 'utf8'));
    const run = (input: LiveEvent = mention, overrides: Partial<ListenOptions> = {}) =>
      runAgent(runner, { ...options, ...overrides }, input, launch);
    await run();
    const first = (await sessions())['42:15'];
    assert.deepEqual(first, { runner: name, cardKey: 'SC-15', sessionId: 'session1', updatedAt: first.updatedAt });
    assert.ok(Date.parse(first.updatedAt));
    if (process.platform !== 'win32') {
      assert.equal((await stat(store)).mode & 0o777, 0o600);
      assert.equal((await stat(join(cwd, '.steercards'))).mode & 0o777, 0o700);
    }
    await run({ ...mention, data: { commentId: 100 } });
    await run();
    assert.equal((await sessions())['42:15'].sessionId, 'session4');
    await run(mention, { newSession: true });
    assert.equal((await sessions())['42:15'].sessionId, 'session5');
    await run({ ...mention, workspaceId: 43 });
    await run({ ...mention, workspaceId: undefined });
    assert.equal((await sessions())['43:15'].sessionId, 'session6');
    assert.equal((await sessions())['SC-15'].sessionId, 'session7');
    const fresh = name === 'codex' ? ['exec', '--json'] : ['-p', '--output-format', 'json'];
    const resume = name === 'codex' ? ['exec', 'resume', '--json', 'session1'] : ['-p', '--resume', 'session1', '--output-format', 'json'];
    assert.deepEqual(args.map(a => a.slice(0, -1)), [fresh, resume, resume, fresh, fresh, fresh, fresh]);
    assert.match(args[0].at(-1), /SC-15.*42.*mention.*99.*Steercards CLI.*card comment/);
    assert.match(args[1].at(-1), /Follow up.*100/);
    assert.ok(stderr.includes('[' + name + '] done [REDACTED]'));
    assert.match(stderr, /working \[REDACTED\]/);
    assert.match(stderr, /Resume failed.*fresh/);
    assert.ok(!stderr.includes(token));
    assert.ok(!JSON.stringify(args).includes(token));
    assert.ok(!(await readFile(store, 'utf8')).includes(token));
    await assert.rejects(run(mention, { env: { FAIL_ALL: 'yes' } }), /runner failed/);
    assert.equal(args.length, 9);
    const custom = join(cwd, 'custom.json');
    await writeFile(custom, JSON.stringify({ '42:15': { ...first, runner: name === 'codex' ? 'claude' : 'codex' } }));
    await run(mention, { sessionStore: 'custom.json' });
    assert.deepEqual(args.at(-1)!.slice(0, -1), fresh);
    assert.equal(JSON.parse(await readFile(custom, 'utf8'))['42:15'].sessionId, 'session10');
  });
}

test('forwarding preserves partial progress and redacts credentials split between chunks', async () => {
  const stream = new PassThrough();
  let output = '';
  forwardOutput(stream, { ...pairing, baseUrl: 'https://steercards.com', env: { STEERCARDS_AGENT_KEY: 'another-key' },
    stderr: { write(text) { output += text; return true; } } });
  stream.write('running ' + token.slice(0, 11));
  assert.equal(output, 'running ');
  stream.write(token.slice(11) + ' another-');
  stream.end('key done');
  await once(stream, 'end');
  assert.equal(output, 'running [REDACTED] [REDACTED] done');
});
