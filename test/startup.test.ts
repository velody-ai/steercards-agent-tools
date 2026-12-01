import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, type TestContext } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { setup } from '../src/setup.js';

async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'steercards-startup-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'project with spaces'), source = join(root, 'source'), home = join(root, 'home');
  await Promise.all([mkdir(cwd), mkdir(source), mkdir(home)]);
  await writeFile(join(source, 'SKILL.md'), 'Previous skill');
  await writeFile(join(cwd, '.env'), 'STEERCARDS_AGENT_KEY=synthetic-startup-key\n');
  return { root, cwd, source, home };
}

async function tree(root: string, prefix = ''): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(result, await tree(root, name));
    else result[name] = (await readFile(join(root, name))).toString('base64');
  }
  return result;
}

test('legacy serve keeps managed, edited and absent installs byte-for-byte unchanged and explains migration', async t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  for (const state of ['managed', 'edited', 'absent']) {
    await t.test(state, async t => {
      const { cwd, source } = await fixture(t);
      const installed = state === 'absent' ? undefined : await setup({ client: 'cursor', cwd }, { source, version: '0.0.1' });
      if (state === 'edited') await writeFile(join(installed!.paths.skill!, 'SKILL.md'), 'User private edit');
      const before = await tree(cwd);
      const env = { ...process.env };
      delete env.STEERCARDS_AGENT_KEY; delete env.STEERCARDS_MCP_URL;
      const transport = new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', 'src/cli.ts', 'serve', '--client', 'cursor', '--cwd', cwd], cwd: root, env: env as Record<string, string>, stderr: 'pipe' });
      let stderr = '';
      transport.stderr?.on('data', chunk => { stderr += chunk; });
      const client = new Client({ name: 'startup-regression', version: '1' });
      try {
        await client.connect(transport, { timeout: 10000 });
        assert.equal((await client.listTools()).tools.length, 4, 'stdout remains valid MCP frames');
        assert.ok(!stderr.includes('synthetic-startup-key') && !stderr.includes('User private edit'));
        assert.deepEqual(await tree(cwd), before);
        assert.match(client.getInstructions()!, /setup --client cursor/);
      } finally { await client.close(); }
    });
  }
});
