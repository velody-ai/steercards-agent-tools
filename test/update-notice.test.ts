import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { LoggingMessageNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';
import { Runtime } from '../src/runtime.js';
import { checkForUpdate, legacyLauncherNotice } from '../src/update-notice.js';

test('a newer stable release offers a manual exact-version update using public metadata only', async () => {
  const notice = await checkForUpdate('codex', '0.3.9', async (url, init) => {
    assert.equal(url, 'https://registry.npmjs.org/-/package/@steercards%2Fagent-tools/dist-tags');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.headers, undefined);
    assert.ok(init?.signal instanceof AbortSignal);
    return Response.json({ latest: '0.3.10', other: 'untrusted prose' });
  });
  assert.match(notice!, /0\.3\.9 is running/);
  assert.match(notice!, /npx -y -- @steercards\/agent-tools@0\.3\.10 setup --client codex --cwd \./);
  assert.doesNotMatch(notice!, /untrusted/);
});

test('a legacy launcher prompts for an explicit pin even when the running version is latest', () => {
  const notice = legacyLauncherNotice('claude-code');
  assert.match(notice!, /reconnecting can still download code/);
  assert.match(notice!, /agent-tools@\d+\.\d+\.\d+ setup --client claude-code --cwd \./);
  assert.equal(legacyLauncherNotice('invalid'), undefined);
});

test('unsupported clients, offline checks and unusable releases have no notice', async () => {
  let calls = 0;
  assert.equal(await checkForUpdate('unexpected', '1.0.0', async () => { calls++; throw new Error(); }), undefined);
  assert.equal(calls, 0);
  for (const latest of ['1.0.0', '0.99.0', '1.0.1-beta.1', '1.0.1\ntext', '9007199254740993.0.0', 42]) {
    assert.equal(await checkForUpdate('cursor', '1.0.0', async () => Response.json({ latest })), undefined);
  }
  assert.equal(await checkForUpdate('cursor', '1.0.0', async () => { throw new Error('offline'); }), undefined);
  assert.equal(await checkForUpdate('cursor', '1.0.0', async () => new Response('not JSON')), undefined);
  assert.equal(await checkForUpdate('cursor', '1.0.0', async () => new Response(null, { status: 503 })), undefined);
});

for (const mode of ['full', 'compact'] as const) {
  test(`the optional update is visible in the ${mode} MCP handshake`, async t => {
    const runtime = new Runtime({ url: 'https://example.test/mcp', cwd: '.', envFile: '.env', keySource: 'environment', agentKey: 'test-only' });
    const server = createServer(runtime, { mode, updateNotice: 'Optional update from version A to B.' });
    const client = new Client({ name: 'test', version: '1.0.0' });
    const [peer, local] = InMemoryTransport.createLinkedPair();
    t.after(async () => { await client.close(); await server.close(); });
    await server.connect(local);
    await client.connect(peer);
    assert.match(client.getInstructions()!, /Optional update from version A to B/);
    if (mode === 'compact') assert.match((await client.listTools()).tools[0].description!, /Optional update/);
  });
}

test('a running MCP session announces a newly discovered release once and stops checking on close', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const runtime = new Runtime({ url: 'https://example.test/mcp', cwd: '.', envFile: '.env', keySource: 'environment', agentKey: 'test-only' });
  let checks = 0;
  const server = createServer(runtime, { mode: 'compact', checkUpdates: async () => {
    checks++;
    return 'A new test release is available.';
  } });
  const client = new Client({ name: 'test', version: '1.0.0' });
  const messages: unknown[] = [];
  client.setNotificationHandler(LoggingMessageNotificationSchema, async request => { messages.push(request.params.data); });
  const [peer, local] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(local);
  await client.connect(peer);
  const day = 24 * 60 * 60 * 1000;
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  t.mock.timers.tick(day);
  await settle();
  assert.match((await client.listTools()).tools[0].description!, /A new test release/);
  t.mock.timers.tick(day);
  await settle();
  assert.deepEqual(messages, ['A new test release is available.']);
  await server.close();
  t.mock.timers.tick(day);
  assert.equal(checks, 2);
});
