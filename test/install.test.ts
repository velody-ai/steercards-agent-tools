import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { packageInfo, clientConfig, installSkill, exportSkill, clients } from '../src/install.js';

async function fixture(t: { after: (cb: () => Promise<void>) => void }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'steercards-install-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  await mkdir(join(source, 'references'), { recursive: true });
  await writeFile(join(source, 'SKILL.md'), '---\nname: steercards\ndescription: Manage Steercards\n---\nGuide');
  await writeFile(join(source, 'references', 'work.md'), 'Work reference');
  return { root, source };
}

const mcpClients = clients.filter(client => client !== 'grok-bot' && client !== 'generic');

test('every client config pins project and mode without reading dotenv', () => {
  for (const client of mcpClients) {
    const config = clientConfig(client, { cwd: join(tmpdir(), 'project with spaces'), local: true, mode: 'full' });
    assert.ok(config.includes('serve'));
    assert.ok(config.includes('--cwd'));
    assert.ok(config.includes('full'));
    assert.ok(!config.includes('STEERCARDS_AGENT_KEY'));
    if (!client.startsWith('codex')) {
      const server = JSON.parse(config).mcpServers.steercards;
      assert.equal(server.command, process.execPath);
      assert.equal(server.args[0], '--');
      assert.ok(server.args[1].endsWith('cli.js'));
      if (client === 'cursor') assert.equal(server.type, 'stdio');
    }
  }
  assert.throws(() => clientConfig('invalid'));
  assert.throws(() => clientConfig('codex', { url: 'https://user:secret@example.com/api/mcp' }));
});

test('unmanaged config snippets name the exact installer version', () => {
  for (const client of mcpClients) {
    const generated = clientConfig(client);
    assert.ok(generated.includes(`@steercards/agent-tools@${packageInfo.version}`));
    assert.ok(!generated.includes('@latest'));
  }
});

test('skill installation preserves existing content and supports idempotent reinstall', async t => {
  const { root, source } = await fixture(t);
  const options = { client: 'codex', cwd: root, source };
  const result = await installSkill(options);
  assert.equal(result.status, 'installed');
  assert.equal(await readFile(join(result.path, 'references', 'work.md'), 'utf8'), 'Work reference');
  assert.equal((await installSkill(options)).status, 'unchanged');
  await writeFile(join(result.path, 'SKILL.md'), 'User edited');
  await assert.rejects(installSkill(options), /Existing skill differs/);
  assert.equal(await readFile(join(result.path, 'SKILL.md'), 'utf8'), 'User edited');
});

test('global and client-specific installs target correct directories', async t => {
  const { root, source } = await fixture(t);
  for (const [client, dir] of [['claude-code', '.claude'], ['cursor', '.cursor'], ['codex-app', '.agents'], ['grok-bot', '.claude'], ['generic', '.agents']]) {
    const result = await installSkill({ client, source, global: true, home: root });
    assert.equal(result.path, join(root, dir, 'skills', 'steercards'));
  }
  await assert.rejects(installSkill({ client: 'claude-desktop', source, cwd: root }), /skill export/);
});

test('installer refuses symbolic links within destination', { skip: process.platform === 'win32' }, async t => {
  const { root, source } = await fixture(t);
  const outside = join(root, 'outside');
  await mkdir(outside);
  await symlink(outside, join(root, '.agents'));
  await assert.rejects(installSkill({ client: 'codex', source, cwd: root }), /symbolic link/);
});

test('Desktop ZIP contains complete portable skill and never overwrites a file', async t => {
  const { root, source } = await fixture(t);
  const path = join(root, 'steercards.zip');
  await exportSkill(path, source);
  const files = unzipSync(await readFile(path));
  assert.ok(strFromU8(files['steercards/SKILL.md']).includes('name: steercards'));
  assert.equal(strFromU8(files['steercards/references/work.md']), 'Work reference');
  await assert.rejects(exportSkill(path, source), /EEXIST/);
});

test('removed and unknown skills cannot be installed or exported', async t => {
  const { root, source } = await fixture(t);
  for (const skill of ['steercards-workflow', '', '../escape', 'unknown']) {
    await assert.rejects(installSkill({ client: 'codex', cwd: root, source, skill }), /Unknown skill/);
    await assert.rejects(exportSkill(join(root, 'invalid.zip'), source, skill), /Unknown skill/);
  }
});

test('Live Link installs separately and exports a standalone skill', async t => {
  const { root } = await fixture(t);
  const skill = 'steercards-live-link';
  for (const [client, dir] of [['codex', '.agents'], ['claude-code', '.claude'], ['cursor', '.cursor']]) {
    const result = await installSkill({ client, skill, cwd: root });
    assert.equal(result.path, join(root, dir, 'skills', skill));
    assert.match(await readFile(join(result.path, 'SKILL.md'), 'utf8'), /--runner auto/);
    assert.equal((await installSkill({ client, skill, cwd: root })).status, 'unchanged');
  }
  const archive = await exportSkill(join(root, 'live.zip'), undefined, skill);
  assert.match(strFromU8(unzipSync(await readFile(archive))[skill + '/SKILL.md']), /listen --once/);
});

test('connect bot installs with bilingual triggers for project and global clients', async t => {
  const { root } = await fixture(t);
  const skill = 'steercard-connect-bot';
  for (const [client, dir] of [['codex', '.agents'], ['claude-code', '.claude'], ['cursor', '.cursor']]) {
    for (const global of [false, true]) {
      const home = join(root, 'home');
      const result = await installSkill({ client, skill, cwd: root, home, global });
      assert.equal(result.path, join(global ? home : root, dir, 'skills', skill));
      const content = await readFile(join(result.path, 'SKILL.md'), 'utf8');
      assert.match(content, /^---\nname: steercard-connect-bot\ndescription: .+\n---/);
      const description = content.split('\n')[2];
      for (const trigger of ['/steercard-connect-bot', '$steercard-connect-bot', 'Steercards에 <handle> 봇 실시간 연결해줘',
        'SteerCard에 <handle> 봇 실시간 연결해줘', '실시간 연결해줘', 'Connect the <handle> bot to Steercards with Live Link', 'connect bot']) {
        assert.ok(description.includes(trigger), trigger);
      }
      assert.match(content, /connect <handle> --once/);
      assert.match(content, /connect <handle> --runner auto/);
    }
  }
});

test('only Grok Bot receives the dedicated Steercards guide', async t => {
  const { root } = await fixture(t);
  const standard = await readFile('skills/steercards/SKILL.md', 'utf8');
  for (const client of clients.filter(name => name !== 'claude-desktop')) {
    const options = { client, cwd: join(root, client) };
    const { path } = await installSkill(options);
    const guide = await readFile(join(path, 'SKILL.md'), 'utf8');
    if (client !== 'grok-bot') {
      assert.equal(guide, standard);
      continue;
    }
    assert.match(guide, /^---\nname: steercards\ndescription: .*Grok Bot.*\n---\n/);
    for (const phrase of ['env -u STEERCARDS_AGENT_KEY node -- .steercards/cli/grok-bot.mjs',
      'STEERCARDS_AGENT_PROFILE_ID', 'set_agent_status', 'status:"working"', 'agentProfileId',
      'acquire_card_claim', 'claimFence', 'every 5 minutes', '10-minute', 'waiting_for_input',
      'status:"error"', 'clear_agent_status', 'checklist', 'codex exec --json',
      'env -u STEERCARDS_AGENT_KEY node -- .claude/skills/steercards/scripts/codex-usage.mjs report CARD_KEY --exec-json FILE --all-turns --work "<name>" --client grok-bot --json',
      'references/codex-usage.md', 'references/claims-runs.md']) assert.ok(guide.includes(phrase), phrase);
    assert.doesNotMatch(guide, /Claude Code|codex\.mjs|\.agents\/|\b(bind|flush)\b|connect-bot/i);
    assert.equal((await installSkill(options)).status, 'unchanged');
  }
});

test('external usage guide covers the wrapper and required pre-completion check', async () => {
  const guide = await readFile(new URL('../skills/grok-bot/steercards/SKILL.md',import.meta.url),'utf8');
  assert.match(guide,/5\. .*Check Codex usage.*\n6\. .*clear_agent_status/);
  assert.match(guide,/grok-bot\.mjs codex-exec/);
  assert.match(guide,/grok-bot\.mjs usage report CARD_KEY --workspace ID/);
  const reference = await readFile(new URL('../skills/steercards/references/codex-usage.md',import.meta.url),'utf8');
  for (const term of ['codex-exec','usage report','--workspace','--exec-json` defaults to `--all-turns','six hours','stderr'])
    assert.ok(reference.includes(term),term);
});
