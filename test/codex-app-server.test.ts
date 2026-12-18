import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { desktopInstalled } from '../src/codex-desktop.js';
import { runAgent } from '../src/live-runner.js';
import { readSessions } from '../src/live-sessions.js';
import { Runtime } from '../src/runtime.js';

const token = 'sc_agent_' + 'z'.repeat(43);

async function fixture(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'codex-live-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const store = join(cwd, 'store.json');
  const sidecar = join(cwd, 'store.transport.json');
  const read = (path: string) => readFile(path, 'utf8');
  const calls = async () => (await read(join(cwd, 'calls'))).trim().split('\n').map(line => JSON.parse(line));
  let output = '';
  const run = (seq: number, scenario = '', card = 15, installed = true, title = 'Test\ncard ' + token) =>
    runAgent({ name: 'codex', bin: process.execPath, script: resolve('test/fixtures/fake-codex.mjs'),
      desktopInstalled: async () => installed }, {
      cwd, baseUrl: 'https://example.invalid', token, workspaceId: 42, profileId: 'profile',
      env: { SCENARIO: scenario, CODEX_HOME: join(cwd, 'home'), CARD: String(card) }, sessionStore: 'store.json',
      stderr: { write(text: string) { output += text; return true; } },
    }, { type: 'event', seq, workspaceId: 42, card: { id: card, identifier: 'SC-' + card, title } });
  return { cwd, store, sidecar, read, calls, run, output: () => output };
}

test('persistent named thread per card, early completion, restart, lost ACK and denied approval', async t => {
  const f = await fixture(t);
  await f.run(1);
  await f.run(1);
  await f.run(2, 'early', 15, false);
  await f.run(3, '', 16);
  const calls = await f.calls();
  const sessions = await readSessions(f.store);
  const id = sessions['42:15'].sessionId;
  assert.notEqual(id, sessions['42:16'].sessionId);
  assert.deepEqual(calls.filter(c => c.method).slice(0, 6).map(c => c.method), [
    'initialize', 'initialized', 'config/read', 'thread/start', 'turn/start', 'thread/name/set',
  ]);
  assert.deepEqual(calls[3].params, { cwd: f.cwd, ephemeral: false });
  assert.equal(calls.find(c => c.method === 'thread/name/set').params.name, 'SC-15 · Test card [REDACTED]');
  assert.equal(calls.filter(c => c.method === 'thread/start').length, 2);
  assert.equal(calls.find(c => c.method === 'thread/resume').params.threadId, id);
  const turns = calls.filter(c => c.method === 'turn/start');
  assert.deepEqual(turns.map(c => c.params.threadId), [id, id, sessions['42:16'].sessionId]);
  assert.match(turns[1].params.input[0].text, /Follow up/);
  assert.ok(calls.some(c => c.result?.decision === 'decline'));
  assert.match(f.output(), /done \[REDACTED\]/);
  assert.ok(!f.output().includes('Test card'));
  const data = await f.read(f.sidecar);
  assert.deepEqual(JSON.parse(data).sessions['42:15'], { sessionId: id, transport: 'app-server' });
  if (process.platform !== 'win32') assert.equal((await stat(f.sidecar)).mode & 0o777, 0o600);
  assert.ok(![data, f.output(), await f.read(f.store), JSON.stringify(calls)].join('').includes(token));
});

for (const scenario of ['absent', 'wrong-home', 'bad-init', 'timeout', 'unsupported']) {
  test(scenario + ' falls back before thread creation and keeps legacy exec resume', async t => {
    const f = await fixture(t);
    await f.run(1, scenario, 15, scenario !== 'absent');
    await f.run(2);
    const calls = await f.calls();
    assert.deepEqual(calls.filter(c => c.method === 'exec').map(c => c.args), [['--json'], ['resume', '--json', 'legacy']]);
    assert.equal(calls.filter(c => c.method === 'initialize').length, scenario === 'absent' ? 0 : 1);
    assert.equal(calls.filter(c => c.method === 'thread/start').length, scenario === 'unsupported' ? 1 : 0);
  });
}

for (const scenario of ['disconnect', 'turn-error', 'failed', 'lost-thread', 'bad-id']) {
  test(scenario + ' never repeats work, including after restart', async t => {
    const f = await fixture(t);
    await assert.rejects(f.run(1, scenario), error => !String(error).includes(token));
    await assert.rejects(f.run(1), /already/);
    const calls = await f.calls();
    assert.equal(calls.filter(c => c.method === 'turn/start').length, ['lost-thread', 'bad-id'].includes(scenario) ? 0 : 1);
    assert.equal(calls.filter(c => c.method === 'thread/start').length, 1);
    assert.ok(!calls.some(c => c.method === 'exec'));
    assert.ok(!(await f.read(f.sidecar)).includes(token));
    assert.ok(!JSON.stringify(await readSessions(f.store)).includes(token));
  });
}

test('recover pending metadata, fail closed on resume, ignore marker replaced by older listener', async t => {
  const f = await fixture(t);
  await f.run(1);
  const data = JSON.parse(await f.read(f.sidecar));
  await writeFile(f.sidecar, JSON.stringify({ ...data, pending: data.sessions, sessions: {} }));
  const original = await f.read(f.store);
  await assert.rejects(f.run(2, 'bad-resume'));
  await assert.rejects(f.run(2, 'bad-init'));
  assert.equal(await f.read(f.store), original);
  assert.equal(JSON.parse(await f.read(f.sidecar)).sessions['42:15'].sessionId, data.sessions['42:15'].sessionId);
  const calls = await f.calls();
  assert.equal(calls.filter(c => c.method === 'thread/start').length, 1);
  assert.ok(!calls.some(c => c.method === 'exec'));
  await writeFile(f.store, original.replace(data.sessions['42:15'].sessionId, 'older'));
  await f.run(3);
  assert.deepEqual((await f.calls()).at(-1).args, ['resume', '--json', 'older']);
});

test('get_card title lookup and rename recovery do not repeat turns', async t => {
  const f = await fixture(t);
  t.mock.method(Runtime.prototype, 'callTool', async (name, args) => {
    assert.equal(name, 'get_card');
    assert.deepEqual(args, { cardId: 15 });
    return { structuredContent: { card: { title: 'Fetched' } }, content: [] };
  });
  await assert.rejects(f.run(1, 'rename', 15, true, ''), /could not name/);
  await assert.rejects(f.run(1), /already/);
  await f.run(2, '', 15, true, '');
  const calls = await f.calls();
  assert.deepEqual(calls.filter(c => c.method === 'thread/name/set').map(c => c.params.name), ['SC-15 · Fetched', 'SC-15 · Fetched']);
  assert.equal(calls.filter(c => c.method === 'turn/start').length, 2);
});

test('Windows detection requires desktop resources, Linux ignores CLI', async t => {
  const { cwd } = await fixture(t);
  const dir = join(cwd, 'Programs', 'Codex');
  const env = { LOCALAPPDATA: cwd };
  await mkdir(join(dir, 'resources'), { recursive: true });
  await writeFile(join(dir, 'Codex.exe'), '');
  assert.equal(await desktopInstalled(env, 'win32'), false);
  await writeFile(join(dir, 'resources', 'app.asar'), '');
  assert.equal(await desktopInstalled(env, 'win32'), true);
  assert.equal(await desktopInstalled(env, 'linux'), false);
});

test('macOS checks bundle identity and requires an integrated Codex component for ChatGPT', async t => {
  const { cwd } = await fixture(t);
  const dir = join(cwd, 'Applications', 'ChatGPT.app', 'Contents');
  await mkdir(join(dir, 'MacOS'), { recursive: true });
  await mkdir(join(dir, 'Resources'));
  await writeFile(join(dir, 'Info.plist'), '');
  await writeFile(join(dir, 'MacOS', 'ChatGPT'), '');
  const detect = (id: string) => desktopInstalled({ HOME: cwd }, 'darwin', async path => ({
    CFBundleIdentifier: path === join(dir, 'Info.plist') ? id : '', CFBundleExecutable: 'ChatGPT',
  }));
  assert.equal(await detect('com.openai.chat'), false);
  await writeFile(join(dir, 'Resources', 'codex'), '');
  assert.equal(await detect('other'), false);
  assert.equal(await detect('com.openai.chat'), true);
});
