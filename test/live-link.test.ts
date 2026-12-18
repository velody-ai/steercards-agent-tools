import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { WebSocketServer, type WebSocket } from 'ws';
import { exchangePairingCode, listenLiveLink } from '../src/live-link.js';
import { liveCommand } from '../src/live-command.js';

const profileId = '550e8400-e29b-41d4-a716-446655440000';
const token = 'sc_agent_' + 'A'.repeat(43);
const pairing = { token, profileId, workspaceId: 42, keyId: 'key-1' };
const hello = { type: 'hello', profileId, ackedSeq: 10, latestSeq: 12 };
const event = (seq: number) => ({ type: 'event', seq, kind: 'mention', card: { id: 15, identifier: 'SC-15' } });
const done = { type: 'replay_done', latestSeq: 12, hasMore: false, nextAfterSeq: 12 };
const send = (socket: WebSocket, frame: object) => socket.send(JSON.stringify(frame));

async function fixture(t: TestContext, start: (socket: WebSocket, index: number) => void = () => {}) {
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
    if (req.url === '/api/mcp') {
      if (body.id === undefined) { res.writeHead(202).end(); return; }
      const result = body.method === 'initialize'
        ? { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'test', version: '1' } }
        : body.method === 'tools/list' ? { tools: [{ name: 'list_workspaces', inputSchema: { type: 'object' } }] }
        : { content: [], structuredContent: { ok: true, data: { workspaces: [{ id: 42 }] } } };
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }));
    } else if (req.method === 'PUT') {
      res.end('{}');
    } else {
      res.statusCode = body.code === '012345' ? 200 : body.code === '111111' ? 410 : 400;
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
