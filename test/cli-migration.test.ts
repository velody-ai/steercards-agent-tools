import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setup } from '../src/setup.js';

for (const client of ['codex', 'claude-code', 'cursor']) {
  test(client + ' migrates only owned configuration and rolls back failures', async t => {
    const cwd = await realpath(await mkdtemp(join(tmpdir(), 'steercards-cli-upgrade-')));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const options = { cwd, client };
    const installed = await setup(options, { version: '0.3.5' });
    const path = installed.paths.config;
    const old = await readFile(path, 'utf8');
    const other = client === 'codex' ? '[mcp_servers.other]\ncommand="other"\n' + old : JSON.stringify({ ...JSON.parse(old), mcpServers: { ...JSON.parse(old).mcpServers, other: { command: 'other' } } });
    await writeFile(path, other);
    const migration = { ...options, cliOnly: true };
    const preview = await setup({ ...migration, dryRun: true });
    assert.equal(await readFile(path, 'utf8'), other);
    await assert.rejects(setup(migration, { beforeWrite: async target => {
      if (target === installed.paths.manifest) throw new Error('simulated manifest write failure');
    }}), /simulated/);
    assert.equal(await readFile(path, 'utf8'), other);
    const report = await setup(migration);
    assert.deepEqual(report.actions, preview.actions);
    assert.ok(report.cliPath);
    const after = await readFile(path, 'utf8');
    assert.match(after, /other/);
    assert.doesNotMatch(after, /steercards/);
    assert.equal((await setup(migration)).status, 'unchanged');
  });
}

test('customized MCP settings survive CLI migration', async t => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'steercards-custom-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const options = { cwd, client: 'cursor' };
  const { paths } = await setup(options, { version: '0.3.5' });
  const config = JSON.parse(await readFile(paths.config, 'utf8'));
  config.mcpServers.steercards.disabled = true;
  const edited = JSON.stringify(config);
  await writeFile(paths.config, edited);
  const report = await setup({ ...options, cliOnly: true });
  assert.equal(await readFile(paths.config, 'utf8'), edited);
  assert.ok(report.nextSteps.some(step => step.includes(paths.config)));
});

test('a comment inside the owned JSONC entry still belongs to the user', async t => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'steercards-comment-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const options = { cwd, client: 'cursor' };
  const { paths } = await setup(options, { version: '0.3.5' });
  const old = await readFile(paths.config, 'utf8');
  const edited = old.replace('"command":', '/* project-specific note */ "command":');
  assert.notEqual(old, edited);
  await writeFile(paths.config, edited);
  const report = await setup({ ...options, cliOnly: true });
  assert.equal(await readFile(paths.config, 'utf8'), edited);
  assert.ok(report.nextSteps.some(step => step.includes(paths.config)));
});
