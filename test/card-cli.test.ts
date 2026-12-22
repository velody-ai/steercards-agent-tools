import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

const key = 'test-agent-key-DO-NOT-LOG';

// Run the real CLI entry point with isolated argv, environment and exit code.
function cliFixture(respond: (name: string, args: Record<string, unknown>) => unknown, env: Record<string, string> = {}) {
  const profiles: [string, string | null][] = [];
  const requests: [string, Record<string, unknown>][] = [];
  const run = (...argv: string[]) => new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    const worker = new Worker(new URL('./fixtures/card-cli.mjs', import.meta.url), {
      argv, stdout: true, stderr: true,
      env: { STEERCARDS_AGENT_KEY: key, TSX_DISABLE_CACHE: '1', ...env },
    });
    let stdout = '', stderr = '';
    worker.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    worker.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    worker.on('message', ([name, args, profile]) => {
      profiles.push([name, profile]);
      requests.push([name, args]);
      worker.postMessage(respond(name, args));
    });
    worker.on('error', reject);
    worker.on('exit', code => resolve({ code, stdout, stderr }));
  });
  return { run, requests, profiles };
}

const textBlock = (text: string) => ({ type: 'text', text });
const envelope = (product: object) => ({ content: [textBlock(JSON.stringify(product))], structuredContent: product });
const detail = { ok: true, data: { card: { id: 7, key: 'SC-12', boardId: 20 } } };

test('TPC-35 call emits only the compact structured payload', async () => {
  const { run } = cliFixture(() => envelope(detail));
  const result = await run('call', 'get_card');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, JSON.stringify(detail) + '\n');
});

test('TPC-35 card shares compact output and masks nested agent keys', async () => {
  const { run } = cliFixture(() => envelope({ ok: true, data: { text: key } }));
  const result = await run('card', 'SC-12');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, '{"ok":true,"data":{"text":"[REDACTED]"}}\n');
});

test('TPC-36 --pretty preserves the complete two-space MCP envelope', async () => {
  const reply = { ...envelope(detail), _meta: { fixture: true } };
  const { run } = cliFixture(() => reply);
  const result = await run('call', 'get_card', '--pretty');
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), reply);
  assert.equal(result.stdout, JSON.stringify(JSON.parse(result.stdout), null, 2) + '\n');
});

test('TPC-37 parse text JSON or keep all original non-JSON blocks', async () => {
  let content = [textBlock(JSON.stringify(detail, null, 2))];
  const { run } = cliFixture(() => ({ content }));
  assert.equal((await run('call', 'get_card')).stdout, JSON.stringify(detail) + '\n');
  content = [textBlock('plain\ntext'), textBlock('second')];
  assert.equal((await run('call', 'get_card')).stdout, JSON.stringify(content) + '\n');
});

test('TPC-38 isError and product errors exit 1 with secrets masked in both formats', async () => {
  let reply: object = { ...envelope({ message: key }), isError: true };
  const { run } = cliFixture(() => reply);
  for (const flags of [[], ['--pretty']]) {
    const result = await run('call', 'get_card', ...flags);
    assert.equal(result.code, 1);
    assert.ok(!(result.stdout + result.stderr).includes(key));
    assert.match(result.stdout, /\[REDACTED\]/);
    if (!flags.length) assert.equal(result.stdout, '{"message":"[REDACTED]"}\n');
  }
  reply = { content: [textBlock(JSON.stringify({ ok: false, error: key }))] };
  const failed = await run('call', 'get_card');
  assert.equal(failed.code, 1);
  assert.equal(failed.stdout, '{"ok":false,"error":"[REDACTED]"}\n');
});

const board = {
  groupingPropertyId: 4,
  properties: [{ id: 4, type: 'status', options: [{ id: 8, name: 'Todo' }, { id: 9, name: ' 검토중 ' }] }],
  groups: [{ optionId: 8, cardIds: [7] }, { optionId: 9, cardIds: [] }],
};
const moved = { ok: true, data: { key: 'SC-12', status: '검토중', statusChanged: true } };
const moveArgs = { cardId: 7, boardId: 20, propertyId: 4, fromOptionId: 8, toOptionId: 9, beforeCardId: null };

test('call and move send the active profile header from .env or the environment', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'steercards-badge-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const project = crypto.randomUUID();
  const shell = crypto.randomUUID();
  await writeFile(join(cwd, '.env'), `STEERCARDS_AGENT_PROFILE_ID=${project}\n`);
  const status = cliFixture(() => envelope(detail));
  const badge = await status.run('call', 'set_agent_status', '--cwd', cwd, '--json', '{"cardId":7,"status":"working"}');
  assert.equal(badge.code, 0, badge.stderr);
  assert.deepEqual(status.profiles, [['set_agent_status', project]]);

  const move = cliFixture(name => envelope(name === 'get_board' ? { ok: true, data: { board } }
    : name === 'move_card' ? moved : detail), { STEERCARDS_AGENT_PROFILE_ID: shell });
  const result = await move.run('move', 'SC-12', '검토중', '--cwd', cwd);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(move.profiles, [['get_card_by_number', shell], ['get_board', shell], ['move_card', shell]]);
});

test('TPC-39 move resolves the current group, trims names, and requests a brief response', async () => {
  const { run, requests } = cliFixture(name => envelope(name === 'get_board' ? { ok: true, data: { board } }
    : name === 'move_card' ? moved : detail));
  const result = await run('move', 'SC-12', ' 검토중 ', '--workspace', '3', '--board', '20');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, JSON.stringify(moved) + '\n');
  assert.deepEqual(requests, [
    ['get_card', { card: 'SC-12', workspaceId: 3, boardId: 20 }],
    ['get_board', { boardId: 20 }],
    ['move_card', { ...moveArgs, brief: true }],
  ]);
});

test('TPC-39 retry only an explicit unknown brief field, never an approval failure', async () => {
  let message = 'Unrecognized key: "brief"';
  const { run, requests } = cliFixture((name, args) => {
    if (name === 'get_card_by_number') return envelope(detail);
    if (name === 'get_board') return envelope({ ok: true, data: { board } });
    return args.brief ? { isError: true, content: [textBlock(message)] } : envelope(moved);
  });
  const result = await run('move', 'SC-12', '검토중');
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(requests[0], ['get_card_by_number', { key: 'SC-12' }]);
  assert.deepEqual(requests.slice(2), [['move_card', { ...moveArgs, brief: true }], ['move_card', moveArgs]]);
  message = 'Approval required';
  const denied = await run('move', 'SC-12', '검토중');
  assert.equal(denied.code, 1);
  assert.match(denied.stdout, /Approval required/);
  assert.equal(requests.length, 7);
  message = 'Unknown field: other';
  assert.equal((await run('move', 'SC-12', '검토중')).code, 1);
  assert.equal(requests.length, 10);
});

test('TPC-40 missing, ambiguous, or invalid statuses and missing cards prevent writes', async () => {
  const snapshot = structuredClone(board);
  let missing = false;
  const { run, requests } = cliFixture(name => {
    if (name === 'get_board') return envelope({ ok: true, data: { board: snapshot } });
    return missing ? envelope({ ok: false, error: { code: 'CARD_NOT_FOUND' } }) : envelope(detail);
  });
  async function fails(pattern: RegExp, ...args: string[]) {
    const result = await run('move', 'SC-12', ...args);
    assert.equal(result.code, 1);
    assert.match(result.stderr + result.stdout, pattern);
  }
  await fails(/Todo.*검토중/, 'todo');
  await fails(/Todo.*검토중/);
  snapshot.properties[0].options.push({ id: 19, name: '검토중' });
  await fails(/9, 19/, '검토중');
  snapshot.properties[0].type = 'select';
  await fails(/not grouped by status/, 'Todo');
  await fails(/not found/, 'Todo', '--board', '99');
  missing = true;
  await fails(/CARD_NOT_FOUND/, 'Todo');
  assert.ok(!requests.some(([name]) => name === 'move_card'));
});
