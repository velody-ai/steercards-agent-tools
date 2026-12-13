import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { exportSkill, installSkill } from '../src/install.js';
import { getGuide } from '../src/server.js';

test('a new agent can create a private HTML bundle using the files guide example', async () => {
  const guide = await getGuide('files');
  const example = /```json\n([^]+?)\n```/.exec(guide);
  assert.ok(example, 'expected a runnable write_artifact argument example');
  const input = JSON.parse(example[1]);
  assert.equal(input.expectedRevision, null);
  assert.ok(!('id' in input) && !('enabled' in input));
  for (const key of ['projectId', 'boardId', 'cardId']) assert.ok(Number.isSafeInteger(input[key]) && input[key] > 0);
  assert.match(input.clientRequestId, /^[A-Za-z0-9_-]{16,100}$/);
  assert.ok(input.title.trim());
  const files = new Map<string,string>(input.files.map(({ path, content }: { path: string; content: string }) => [path, content]));
  assert.equal(files.size, input.files.length);
  const html = files.get('index.html')!;
  assert.ok(html);
  const assets = Array.from(html.matchAll(/(?:href|src)=["']([^"']+)["']/g), m => m[1]);
  assert.ok(assets.some(path => path.endsWith('.js')) && assets.some(path => path.endsWith('.css')));
  for (const path of assets) assert.ok(files.get(path)?.trim(), path);
});

test('project installs, Desktop ZIP and MCP agree on replacement, sharing and draft behavior', async t => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'steercards-artifacts-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const installed = await installSkill({ client: 'codex', cwd });
  const zip = join(cwd, 'skill.zip');
  await exportSkill(zip);
  const guide = await getGuide('files');
  assert.equal(await readFile(join(installed.path, 'references', 'files.md'), 'utf8'), guide);
  assert.equal(strFromU8(unzipSync(await readFile(zip))['steercards/references/files.md']), guide);
  assert.doesNotMatch(guide, /tree revision|it publishes immediately/i);
  for (const term of ['set_artifact_public', 'publicUrl', 'expectedRevision', 'unreferenced', 'steercards:selection', 'steercards:draft', 'steercards:restore']) {
    assert.ok(guide.includes(term), term);
  }
});
