import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import {
  createSteercardsClient,
  SteercardsClient,
  SteercardsError,
  type SteercardsRuntime,
} from '../src/sdk/index.js';

class FakeRuntime implements SteercardsRuntime {
  calls: [string, Record<string, unknown>][] = [];
  closed = 0;
  result: CallToolResult = { content: [], structuredContent: { ok: true, data: { id: 7 } } };
  async callTool(name: string, args: Record<string, unknown> = {}) {
    this.calls.push([name, args]);
    return this.result;
  }
  async listTools() {
    return [await this.describeTool('get_card')];
  }
  async describeTool(name: string): Promise<Tool> {
    const properties: Record<string, object> =
      name === 'get_card'
        ? { agentProfileId: {} }
        : name === 'create_card'
          ? { agentProfileId: {}, actorName: {} }
          : {};
    return { name, inputSchema: { type: 'object', properties, additionalProperties: false } };
  }
  async close() {
    this.closed++;
  }
}

test('configuration is lazy and a failed initialization is safe to close', async () => {
  const unused = createSteercardsClient({ cwd: '/missing-steercards-cwd' });
  await unused.close();
  const client = new SteercardsClient({ cwd: '/missing-steercards-cwd' });
  await assert.rejects(client.listTools(), { code: 'CONFIG_ERROR' });
  await client.close();
});

test('every documented resource dispatches exactly one matching tool, forwarding its arguments', async () => {
  const runtime = new FakeRuntime();
  const client = createSteercardsClient({ runtime, agentProfileId: '' });
  const guide = await readFile(new URL('../docs/sdk.md', import.meta.url), 'utf8');
  const rows = [...guide.matchAll(/^\| `(\w+)\.(\w+)` \| `(\w+)` \|$/gm)];
  assert.equal(new Set(rows.map((row) => row[3])).size, 152);
  const methods = Object.entries(client)
    .filter(([k]) => k !== 'raw')
    .flatMap(([ns, group]) => Object.keys(group).map((method) => ns + '.' + method));
  assert.deepEqual(rows.map((row) => row[1] + '.' + row[2]).sort(), methods.sort());
  for (const [, ns, method, name] of rows) {
    const args = Object.freeze({ probe: name });
    const group = Reflect.get(client, ns);
    assert.deepEqual(await group[method](args), { id: 7 });
    assert.deepEqual(runtime.calls.splice(0), [[name, args]]);
  }
  await client.close();
});

test('only supported defaults are sent, per-call overrides win, raw preserves MCP results', async () => {
  const runtime = new FakeRuntime();
  const client = createSteercardsClient({ runtime, actorName: 'me', agentProfileId: 'default' });
  assert.equal(client.raw, runtime);
  assert.deepEqual(await client.listTools(), await runtime.listTools());
  assert.deepEqual(await client.describeTool('get_card'), await runtime.describeTool('get_card'));
  const input = Object.freeze({ boardId: 1, title: 'hello' });
  await client.cards.create(input);
  await client.cards.create({ ...input, actorName: 'other', agentProfileId: 'override' });
  await client.cards.get({ card: 'SC-1' });
  await client.callTool('future_tool');
  assert.equal(await client.raw.callTool('get_card', { cardId: 1 }), runtime.result);
  assert.deepEqual(runtime.calls, [
    ['create_card', { ...input, agentProfileId: 'default', actorName: 'me' }],
    ['create_card', { ...input, agentProfileId: 'override', actorName: 'other' }],
    ['get_card', { card: 'SC-1', agentProfileId: 'default' }],
    ['future_tool', {}],
    ['get_card', { cardId: 1 }],
  ]);
  await Promise.all([client.close(), client[Symbol.asyncDispose](), client.close()]);
  assert.equal(runtime.closed, 1);
  await assert.rejects(client.workspaces.list(), { code: 'CLIENT_CLOSED' });
});

test('structured content wins, text JSON is supported and inner ok:false stays data', async () => {
  const runtime = new FakeRuntime();
  const client = createSteercardsClient({ runtime });
  runtime.result.content = [{ type: 'text', text: JSON.stringify({ ok: true, data: { ok: false } }) }];
  assert.deepEqual(await client.callTool('test'), { id: 7 });
  delete runtime.result.structuredContent;
  assert.deepEqual(await client.callTool('test'), { ok: false });
  await client.close();
});

test('product, MCP, malformed and transport failures are distinct, safe and never retried', async () => {
  const runtime = new FakeRuntime();
  const apiKey = 'sensitive-test-token';
  const client = createSteercardsClient({ runtime, apiKey });
  const error = { code: 'NOT_FOUND', message: 'Missing', status: 404, details: { id: 8 } };
  runtime.result = { content: [{ type: 'text', text: JSON.stringify({ ok: false, error }) }] };
  await assert.rejects(client.cards.get({ cardId: 8 }), (e) => {
    assert.ok(e instanceof SteercardsError);
    assert.deepEqual(
      [e.toolName, e.code, e.message, e.status, e.details, e.rawResult],
      ['get_card', error.code, error.message, 404, error.details, runtime.result],
    );
    return true;
  });
  runtime.result = {
    content: [],
    isError: true,
    structuredContent: { ok: false, error: { ...error, message: apiKey, details: { echo: apiKey } } },
  };
  await assert.rejects(
    client.callTool('test'),
    (e) =>
      e instanceof SteercardsError &&
      e.code === error.code &&
      !(String(e) + JSON.stringify(e)).includes(apiKey),
  );
  runtime.result = { content: [{ type: 'text', text: 'failure' }], isError: true };
  await assert.rejects(client.callTool('test'), { code: 'TOOL_ERROR' });
  runtime.result.isError = false;
  await assert.rejects(client.callTool('test'), { code: 'INVALID_RESPONSE' });
  let attempts = 0;
  runtime.callTool = async () => {
    attempts++;
    throw new Error(apiKey);
  };
  await assert.rejects(
    client.cards.create({ boardId: 1, title: 'test' }),
    (e) => e instanceof SteercardsError && e.code === 'TRANSPORT_ERROR' && !String(e).includes(apiKey),
  );
  assert.equal(attempts, 1);
  await client.close();
});

test('lazy Runtime shares one connection and applies explicit credentials and profile defaults', async (t) => {
  const profile = '550e8400-e29b-41d4-a716-446655440000';
  const apiKey = 'synthetic-sdk-test';
  const requests: string[] = [];
  const client = createSteercardsClient({
    apiKey,
    agentProfileId: profile,
    url: 'https://sdk.example/api/mcp',
    cwd: fileURLToPath(new URL('.', import.meta.url)),
  });
  t.after(() => client.close());
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init: RequestInit) => {
    const request = new Request(input, init);
    assert.equal(request.url, 'https://sdk.example/api/mcp');
    assert.ok(request.headers.get('authorization') === 'Bearer ' + apiKey);
    assert.equal(request.headers.get('x-agent-profile-id'), profile);
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    const rpc = await request.json();
    requests.push(rpc.method);
    if (rpc.id === undefined) return new Response(null, { status: 202 });
    let result;
    if (rpc.method === 'initialize') {
      result = {
        protocolVersion: '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'fake', version: '1' },
      };
    } else if (rpc.method === 'tools/list') {
      result = {
        tools: [
          {
            name: 'list_workspaces',
            inputSchema: { type: 'object', properties: { agentProfileId: { type: 'string' } } },
          },
        ],
      };
    } else {
      result = { content: [], structuredContent: { ok: true, data: rpc.params.arguments } };
    }
    return Response.json({ jsonrpc: '2.0', id: rpc.id, result });
  });
  const [data, raw] = await Promise.all([client.workspaces.list(), client.raw.callTool('list_workspaces')]);
  assert.deepEqual(data, { agentProfileId: profile });
  assert.deepEqual(raw.structuredContent, { ok: true, data: {} });
  assert.equal(requests.filter((method) => method === 'initialize').length, 1);
  assert.equal(requests.filter((method) => method === 'tools/list').length, 1);
});
