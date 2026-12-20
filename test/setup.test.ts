import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath, readdir, symlink, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { parse as parseJsonc } from 'jsonc-parser';
import { unzipSync, strFromU8 } from 'fflate';
import { setup, type SetupOptions } from '../src/setup.js';
import { clientConfig } from '../src/install.js';

async function fixture(t: { after: (callback: () => Promise<void>) => void }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'steercards-setup-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'project with spaces');
  const home = join(root, 'home');
  const source = join(root, 'source');
  await mkdir(cwd);
  await mkdir(home);
  await mkdir(join(source, 'references'), { recursive: true });
  await writeFile(join(source, 'SKILL.md'), '---\nname: steercards\ndescription: Manage Steercards\n---\nGuide v1');
  await writeFile(join(source, 'references', 'work.md'), 'Work v1');
  return { root, cwd, home, source };
}

async function put(path: string, data: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}

async function tree(root: string, prefix = ''): Promise<Record<string, string>> {
  const entries: Record<string, string> = {};
  for (const file of (await readdir(join(root, prefix), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = prefix ? `${prefix}/${file.name}` : file.name;
    if (file.isDirectory()) Object.assign(entries, await tree(root, path));
    else if (file.isFile()) entries[path] = (await readFile(join(root, path))).toString('base64');
    else entries[path] = 'symlink-or-special';
  }
  return entries;
}

for (const client of ['codex', 'claude-code', 'cursor']) {
  test(`${client}: accepts manually merged managed files only when they exactly match the incoming bundle`, async t => {
    const { cwd, source } = await fixture(t);
    for (const name of ['claims-runs', 'collaboration']) await put(join(source, 'references', `${name}.md`), `Previous ${name}`);
    const installed = await setup({ client, cwd }, { source, version: '0.2.2' });
    const manifest = await readFile(installed.paths.manifest);
    await writeFile(join(cwd, '.env'), 'STEERCARDS_AGENT_KEY=preserve-merged-skill-key\r\nOTHER=kept\r\n');
    const env = await readFile(join(cwd, '.env'));
    await put(join(installed.paths.skill!, 'user-notes.md'), 'Keep independent custom notes');
    for (const name of ['SKILL.md', 'references/claims-runs.md', 'references/collaboration.md']) {
      const incoming = `Incoming ${name}`;
      await writeFile(join(source, name), incoming);
      await writeFile(join(installed.paths.skill!, name), incoming);
    }
    await writeFile(join(source, 'references', 'work.md'), 'Remaining update');
    assert.deepEqual(await readFile(installed.paths.manifest), manifest, 'manual merge leaves the old ownership record intact');
    const updated = await setup({ client, cwd }, { source, version: '0.2.3' });
    assert.equal(updated.status, 'updated');
    assert.equal(JSON.parse(await readFile(installed.paths.manifest, 'utf8')).version, '0.2.3');
    assert.equal(await readFile(join(installed.paths.skill!, 'references', 'work.md'), 'utf8'), 'Remaining update');
    assert.equal(await readFile(join(installed.paths.skill!, 'user-notes.md'), 'utf8'), 'Keep independent custom notes');
    assert.ok((await readFile(installed.paths.config, 'utf8')).includes('0.2.3'));
    assert.deepEqual(await readFile(join(cwd, '.env')), env);
    assert.equal((await setup({ client, cwd }, { source, version: '0.2.3' })).status, 'unchanged');
  });
}

test('a mixed manual merge still blocks unique edits and missing managed files before writing anything', async t => {
  const { cwd, source } = await fixture(t);
  const options = { client: 'cursor', cwd };
  const installed = await setup(options, { source, version: '0.2.2' });
  await writeFile(join(source, 'SKILL.md'), 'Incoming skill');
  await writeFile(join(installed.paths.skill!, 'SKILL.md'), 'Incoming skill');
  await writeFile(join(source, 'references', 'work.md'), 'Incoming reference');
  const reference = join(installed.paths.skill!, 'references', 'work.md');
  await writeFile(reference, 'User-specific content that must survive');
  let before = await tree(cwd);
  await assert.rejects(setup(options, { source, version: '0.2.3' }), /Managed skill file/);
  assert.deepEqual(await tree(cwd), before);
  await rm(reference);
  before = await tree(cwd);
  await assert.rejects(setup(options, { source, version: '0.2.3' }), /Managed skill file/);
  assert.deepEqual(await tree(cwd), before);
  await writeFile(reference, 'Work v1');
  const config = await readFile(installed.paths.config, 'utf8');
  await writeFile(installed.paths.config, config.replace('serve', 'custom-command'));
  before = await tree(cwd);
  await assert.rejects(setup(options, { source, version: '0.2.3' }), /Managed steercards MCP fields/);
  assert.deepEqual(await tree(cwd), before);
});

test('a concurrent edit to an already-merged file is still detected by the setup baseline', async t => {
  const { cwd, source } = await fixture(t);
  const options = { client: 'cursor', cwd };
  const installed = await setup(options, { source, version: '0.2.2' });
  const skill = join(installed.paths.skill!, 'SKILL.md');
  await writeFile(join(source, 'SKILL.md'), 'Incoming skill');
  await writeFile(skill, 'Incoming skill');
  const manifest = await readFile(installed.paths.manifest), config = await readFile(installed.paths.config);
  await assert.rejects(setup(options, { source, version: '0.2.3', beforeCommit: async () => { await writeFile(skill, 'Concurrent user edit'); } }), /changed during preflight/);
  assert.equal(await readFile(skill, 'utf8'), 'Concurrent user edit');
  assert.deepEqual(await readFile(installed.paths.manifest), manifest);
  assert.deepEqual(await readFile(installed.paths.config), config);
});

for (const client of ['codex', 'claude-code', 'cursor']) {
  test(`${client}: install, reload aliases/options, upgrade, and preserve unrelated data`, async t => {
    const { cwd, source } = await fixture(t);
    const config = client === 'codex' ? join(cwd, '.codex', 'config.toml') : client === 'claude-code' ? join(cwd, '.mcp.json') : join(cwd, '.cursor', 'mcp.json');
    const oldText = client === 'codex'
      ? '# user settings\nmodel = "user-model"\n[mcp_servers.other]\ncommand = "other"\nargs = ["secret-stays-here"]\n'
      : '{\n  // user comment must survive\n  "theme": "dark",\n  "mcpServers": { "other": { "command": "other", "args": ["secret-stays-here"] } },\n}\n';
    await put(config, oldText);
    await writeFile(join(cwd, '.env'), 'STEERCARDS_AGENT_KEY=do-not-copy');
    const options = { client, cwd, local: true, mode: 'full', envFile: 'custom.env' };
    const first = await setup(options, { source, version: '1.0.0' });
    assert.equal(first.status, 'installed');
    assert.equal(first.paths.config, config);
    assert.ok(first.paths.skill);
    assert.equal(await readFile(join(first.paths.skill!, 'SKILL.md'), 'utf8'), '---\nname: steercards\ndescription: Manage Steercards\n---\nGuide v1');
    const firstTree = await tree(cwd);
    assert.equal((await setup({ client: client === 'codex' ? 'codex-app' : client, cwd }, { source, version: '1.0.0' })).status, 'unchanged');
    assert.deepEqual(await tree(cwd), firstTree);
    assert.ok(!JSON.stringify(first).includes('do-not-copy'));
    assert.ok(!await readFile(first.paths.manifest, 'utf8').then(text => text.includes('do-not-copy')));
    await put(join(first.paths.skill!, 'user-notes.md'), 'Extra skill file');
    if (client !== 'codex') {
      const text = await readFile(config, 'utf8');
      await writeFile(config, text.replace('"steercards": {', '"steercards": {\n      "timeout": 123,'));
    } else await writeFile(config, (await readFile(config, 'utf8')) + '\n# user tail\n[unrelated]\nenabled = true\n');
    await writeFile(join(source, 'SKILL.md'), 'Guide v2');
    await rm(join(source, 'references', 'work.md'));
    await writeFile(join(source, 'references', 'new.md'), 'New reference');
    const updated = await setup({ client, cwd }, { source, version: '2.0.0' });
    assert.equal(updated.status, 'updated');
    assert.equal(updated.version, '2.0.0');
    assert.equal(await readFile(join(first.paths.skill!, 'SKILL.md'), 'utf8'), 'Guide v2');
    assert.equal(await readFile(join(first.paths.skill!, 'user-notes.md'), 'utf8'), 'Extra skill file');
    await assert.rejects(lstat(join(first.paths.skill!, 'references', 'work.md')), { code: 'ENOENT' });
    const nextText = await readFile(config, 'utf8');
    const parsed = client === 'codex' ? parseToml(nextText) : parseJsonc(nextText);
    const server = (client === 'codex' ? parsed.mcp_servers : parsed.mcpServers).steercards;
    assert.equal(server.command, process.execPath);
    assert.ok(server.args.includes('full'));
    assert.ok(server.args.includes(join(cwd, 'custom.env')));
    assert.equal(client === 'codex' ? parsed.model : parsed.theme, client === 'codex' ? 'user-model' : 'dark');
    assert.ok(nextText.includes(client === 'codex' ? '# user settings' : '// user comment must survive'));
    if (client !== 'codex') assert.equal(server.timeout, 123);
    else assert.ok(nextText.includes('# user tail'));
    assert.equal(await readFile(join(cwd, '.env'), 'utf8'), 'STEERCARDS_AGENT_KEY=do-not-copy');
    assert.equal((await setup({ client, cwd }, { source, version: '2.0.0' })).status, 'unchanged');
  });
}

test('npm setup pins the chosen runtime and preserves saved nonsecret options during upgrade', async t => {
  const { cwd, source } = await fixture(t);
  const first = await setup({ client: 'cursor', cwd, mode: 'full', url: 'https://steercards.app/api/mcp', envFile: 'keys.env' }, { source, version: '1.0.0' });
  let server = parseJsonc(await readFile(first.paths.config, 'utf8')).mcpServers.steercards;
  assert.equal(server.command, process.execPath);
  assert.equal(server.args[1], join(cwd, '.steercards', 'runtime', 'cursor', '1.0.0', 'cli.mjs'));
  assert.equal(server.args[server.args.indexOf('--client') + 1], 'cursor');
  await setup({ client: 'cursor', cwd }, { source, version: '2.0.0' });
  server = parseJsonc(await readFile(first.paths.config, 'utf8')).mcpServers.steercards;
  assert.equal(server.args[1], join(cwd, '.steercards', 'runtime', 'cursor', '2.0.0', 'cli.mjs'));
  assert.equal(JSON.parse(await readFile(first.paths.manifest, 'utf8')).version, '2.0.0');
  assert.ok(server.args.includes('full'));
  assert.ok(server.args.includes('https://steercards.app/api/mcp'));
  assert.ok(server.args.includes(join(cwd, 'keys.env')));
  assert.equal(server.type, 'stdio');
});

test('explicit setup migrates an owned latest launcher and rejects altered runtime bytes', async t => {
  const { cwd, source } = await fixture(t);
  const options = { client: 'cursor', cwd };
  const old = await setup(options, { source, version: '0.3.3' });
  const config = JSON.parse(await readFile(old.paths.config, 'utf8'));
  const manifest = JSON.parse(await readFile(old.paths.manifest, 'utf8'));
  const server = config.mcpServers.steercards;
  server.command = 'npx';
  server.args = ['-y', '--', '@steercards/agent-tools@latest', 'serve', '--client', 'cursor', '--cwd', cwd, '--mode', 'compact'];
  for (const key of ['command', 'args']) manifest.config.fields[key] = createHash('sha256').update(JSON.stringify(server[key])).digest('hex');
  await writeFile(old.paths.config, JSON.stringify(config));
  await writeFile(old.paths.manifest, JSON.stringify(manifest));

  const updated = await setup(options, { source, version: '0.3.4' });
  const pinned = JSON.parse(await readFile(updated.paths.config, 'utf8')).mcpServers.steercards;
  assert.equal(pinned.command, process.execPath);
  assert.equal(pinned.args[1], join(cwd, '.steercards', 'runtime', 'cursor', '0.3.4', 'cli.mjs'));
  await writeFile(pinned.args[1], 'local replacement');
  const before = await tree(cwd);
  await assert.rejects(setup(options, { source, version: '0.3.4' }), /pinned runtime differs/);
  assert.deepEqual(await tree(cwd), before);
});

for (const client of ['codex', 'claude-code', 'cursor']) {
  test(`${client}: managed configuration and skill edits fail before any write`, async t => {
    const { cwd, source } = await fixture(t);
    const first = await setup({ client, cwd }, { source });
    const pristineConfig = await readFile(first.paths.config, 'utf8');
    await writeFile(first.paths.config, pristineConfig.replace('serve', 'user-command'));
    let baseline = await tree(cwd);
    await assert.rejects(setup({ client, cwd }, { source, version: '2.0.0' }), /Managed steercards MCP fields/);
    assert.deepEqual(await tree(cwd), baseline);
    await writeFile(first.paths.config, pristineConfig);
    await writeFile(join(first.paths.skill!, 'SKILL.md'), 'My skill edit');
    baseline = await tree(cwd);
    await assert.rejects(setup({ client, cwd }, { source, version: '2.0.0' }), /Managed skill file/);
    assert.deepEqual(await tree(cwd), baseline);
  });
}

test('TOML block edits and duplicate/malformed configs fail without writes or leaked contents', async t => {
  const { cwd, source } = await fixture(t);
  const first = await setup({ client: 'codex', cwd }, { source });
  await writeFile(first.paths.config, (await readFile(first.paths.config, 'utf8')).replace('command =', '# user comment inside block\ncommand ='));
  let baseline = await tree(cwd);
  await assert.rejects(setup({ client: 'codex', cwd }, { source }), /TOML block was edited/);
  assert.deepEqual(await tree(cwd), baseline);
  for (const [client, config, contents] of [
    ['codex', first.paths.config, 'key = "sensitive secret"\nkey = "duplicate"\n'],
    ['claude-code', join(cwd, '.mcp.json'), '{"private":"sensitive secret", "mcpServers":{}, "mcpServers":{}}'],
    ['cursor', join(cwd, '.cursor', 'mcp.json'), '{"private":"sensitive secret", invalid}'],
  ]) {
    await put(config, contents);
    baseline = await tree(cwd);
    await assert.rejects(setup({ client, cwd }, { source }), error => {
      assert.ok(!String(error).includes('sensitive secret'));
      return true;
    });
    assert.deepEqual(await tree(cwd), baseline);
  }
});

test('TOML preserves dates, inline settings, and multiline values; closed inline MCP tables fail safely', async t => {
  const { cwd, source } = await fixture(t);
  const config = join(cwd, '.codex', 'config.toml');
  const original = '# retained settings\ncreated = 2026-10-19T01:02:03Z\nlocal_date = 2026-10-19\nsettings = { retries = 3, enabled = true }\nprompt = """\nA user prompt with [mcp_servers.fake] text.\n"""\n';
  await put(config, original);
  await setup({ client: 'codex', cwd }, { source });
  assert.ok((await readFile(config, 'utf8')).startsWith(original));
  await setup({ client: 'codex', cwd, mode: 'full' }, { source, version: '2.0.0' });
  assert.ok((await readFile(config, 'utf8')).startsWith(original));
  const separate = join(cwd, 'inline-mcp-project');
  await mkdir(separate);
  await put(join(separate, '.codex', 'config.toml'), 'mcp_servers = { other = { command = "keep" } }\n');
  const baseline = await tree(separate);
  await assert.rejects(setup({ client: 'codex', cwd: separate }, { source }), /valid TOML|preserve/);
  assert.deepEqual(await tree(separate), baseline);
});

test('adopts exact legacy skill/config installations and preserves their extras', async t => {
  const { cwd, source } = await fixture(t);
  for (const client of ['codex', 'claude-code', 'cursor']) {
    const project = join(cwd, client);
    await mkdir(project);
    const directory = client === 'codex' ? '.agents' : client === 'claude-code' ? '.claude' : '.cursor';
    const skill = join(project, directory, 'skills', 'steercards');
    await put(join(skill, 'SKILL.md'), await readFile(join(source, 'SKILL.md'), 'utf8'));
    await put(join(skill, 'references', 'work.md'), 'Work v1');
    await put(join(skill, 'user.md'), 'Keep extra');
    const config = client === 'codex' ? join(project, '.codex', 'config.toml') : client === 'claude-code' ? join(project, '.mcp.json') : join(project, '.cursor', 'mcp.json');
    await put(config, clientConfig(client, { cwd: project }));
    const result = await setup({ client, cwd: project }, { source });
    assert.equal(result.status, 'installed');
    assert.equal(await readFile(join(skill, 'user.md'), 'utf8'), 'Keep extra');
    assert.equal((await setup({ client, cwd: project }, { source })).status, 'unchanged');
  }
});

test('unmanaged conflicting config and incomplete or changed skills are preserved', async t => {
  const { cwd, source } = await fixture(t);
  await put(join(cwd, '.mcp.json'), '{"mcpServers":{"steercards":{"command":"custom","args":[]}}}');
  let baseline = await tree(cwd);
  await assert.rejects(setup({ client: 'claude-code', cwd }, { source }), /unmanaged steercards MCP configuration/);
  assert.deepEqual(await tree(cwd), baseline);
  await rm(join(cwd, '.mcp.json'));
  await put(join(cwd, '.claude', 'skills', 'steercards', 'SKILL.md'), 'Custom guide');
  await put(join(cwd, '.claude', 'skills', 'steercards', 'references', 'work.md'), 'Work v1');
  baseline = await tree(cwd);
  await assert.rejects(setup({ client: 'claude-code', cwd }, { source }), /unmanaged skill file/);
  assert.deepEqual(await tree(cwd), baseline);
});

for (const platform of ['darwin', 'win32'] as const) {
  test(`Desktop ${platform}: config and deterministic ZIP update together with manual upload steps`, async t => {
    const { cwd, source, home } = await fixture(t);
    const appData = join(home, 'custom-appdata');
    const config = platform === 'darwin' ? join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json') : join(appData, 'Claude', 'claude_desktop_config.json');
    await put(config, '{\n // desktop preference\n "preference": true, "mcpServers": {"other": {"command":"keep"}}\n}\n');
    const options: SetupOptions = { client: 'claude-desktop', cwd, home, platform, env: { APPDATA: appData } };
    const first = await setup(options, { source, version: '1.0.0' });
    assert.equal(first.paths.config, config);
    assert.equal(first.paths.skillZip, join(cwd, '.steercards', 'steercards-skill.zip'));
    assert.ok(first.nextSteps.some(step => step.includes('Upload')));
    const zip = await readFile(first.paths.skillZip!);
    assert.equal(strFromU8(unzipSync(zip)['steercards/references/work.md']), 'Work v1');
    assert.equal((await setup(options, { source, version: '1.0.0' })).status, 'unchanged');
    assert.deepEqual(await readFile(first.paths.skillZip!), zip);
    await writeFile(join(source, 'SKILL.md'), 'Guide update');
    assert.equal((await setup(options, { source, version: '2.0.0' })).status, 'updated');
    assert.equal(strFromU8(unzipSync(await readFile(first.paths.skillZip!))['steercards/SKILL.md']), 'Guide update');
    const text = await readFile(config, 'utf8');
    assert.ok(text.includes('// desktop preference'));
    assert.equal(parseJsonc(text).preference, true);
    await writeFile(first.paths.skillZip!, 'User replacement ZIP');
    const before = await tree(cwd);
    await assert.rejects(setup(options, { source }), /existing skill ZIP differs/);
    assert.deepEqual(await tree(cwd), before);
  });
}

test('unsupported Desktop platform and dry run create no files or directories', async t => {
  const { root, cwd, source, home } = await fixture(t);
  let baseline = await tree(root);
  await assert.rejects(setup({ client: 'claude-desktop', cwd, home, platform: 'linux' }, { source }), /macOS and Windows/);
  assert.deepEqual(await tree(root), baseline);
  for (const client of ['codex', 'claude-code', 'cursor', 'claude-desktop']) {
    baseline = await tree(root);
    const report = await setup({ client, cwd, home, platform: 'darwin', dryRun: true }, { source });
    assert.equal(report.status, 'dry-run');
    assert.ok(report.actions.length >= 3);
    assert.deepEqual(await tree(root), baseline);
  }
});

test('ordinary failure rolls back all writes for fresh install and update', async t => {
  const { root, cwd, source } = await fixture(t);
  let baseline = await tree(root);
  const failure = { source, beforeWrite: async (_path: string, index: number) => { if (index === 2) throw new Error('injected failure'); } };
  await assert.rejects(setup({ client: 'codex', cwd }, failure), /injected failure/);
  assert.deepEqual(await tree(root), baseline);
  const installed = await setup({ client: 'codex', cwd }, { source });
  await writeFile(join(source, 'SKILL.md'), 'Updated guide');
  await writeFile(join(source, 'references', 'work.md'), 'Updated reference');
  baseline = await tree(root);
  await assert.rejects(setup({ client: 'codex', cwd }, { ...failure, version: '2.0.0' }), /injected failure/);
  assert.deepEqual(await tree(root), baseline);
  assert.ok(await readFile(installed.paths.manifest, 'utf8'));
});

test('concurrent destination edits and config locks reject without overwriting', async t => {
  const { cwd, source } = await fixture(t);
  const config = join(cwd, '.mcp.json');
  await assert.rejects(setup({ client: 'claude-code', cwd }, { source, beforeCommit: () => writeFile(config, '{"user":true}') }), /destination changed during preflight/);
  assert.equal(await readFile(config, 'utf8'), '{"user":true}');
  await assert.rejects(lstat(join(cwd, '.claude')), { code: 'ENOENT' });
  const lock = `${config}.steercards-setup.lock`;
  await writeFile(lock, 'another setup');
  const baseline = await tree(cwd);
  await assert.rejects(setup({ client: 'claude-code', cwd }, { source }), /Another setup holds/);
  assert.deepEqual(await tree(cwd), baseline);
});

test('rollback preserves an external edit made after a setup write', async t => {
  const { cwd, source } = await fixture(t);
  const config = join(cwd, '.mcp.json');
  await assert.rejects(setup({ client: 'claude-code', cwd }, {
    source,
    beforeWrite: async path => {
      if (path.endsWith('SKILL.md')) {
        await writeFile(config, '{"external edit":true}');
        throw new Error('injected failure after external edit');
      }
    },
  }), /rollback could not restore every file/);
  assert.equal(await readFile(config, 'utf8'), '{"external edit":true}');
});

test('symlinks under trusted project and home bases are refused', { skip: process.platform === 'win32' }, async t => {
  const { root, cwd, source, home } = await fixture(t);
  const outside = join(root, 'outside');
  await mkdir(outside);
  await symlink(outside, join(cwd, '.codex'));
  const baseline = await tree(cwd);
  await assert.rejects(setup({ client: 'codex', cwd }, { source }), /symbolic link/);
  assert.deepEqual(await tree(cwd), baseline);
  await mkdir(join(home, 'Library'));
  await symlink(outside, join(home, 'Library', 'Application Support'));
  await assert.rejects(setup({ client: 'claude-desktop', cwd, home, platform: 'darwin' }, { source }), /symbolic link/);
  assert.deepEqual(await readdir(outside), []);
});

test('setup only references env paths and never follows or reads an existing dotenv symlink', { skip: process.platform === 'win32' }, async t => {
  const { root, cwd, source } = await fixture(t);
  const untouched = join(root, 'secret-env');
  await writeFile(untouched, 'STEERCARDS_AGENT_KEY=never-read-or-copy');
  await symlink(untouched, join(cwd, '.env'));
  const result = await setup({ client: 'claude-code', cwd, envFile: '.env' }, { source });
  assert.equal(await readFile(untouched, 'utf8'), 'STEERCARDS_AGENT_KEY=never-read-or-copy');
  assert.ok((await lstat(join(cwd, '.env'))).isSymbolicLink());
  assert.ok(!JSON.stringify(result).includes('never-read-or-copy'));
  assert.ok(!(await readFile(result.paths.config, 'utf8')).includes('never-read-or-copy'));
});

async function previousWorkflow(t: Parameters<typeof fixture>[0], client = 'codex') {
  const { cwd, home, source } = await fixture(t);
  const options: SetupOptions = { client, cwd, home, local: true, platform: 'darwin' };
  const { paths } = await setup(options, { source, version: '0.3.4' });
  const manifest = JSON.parse(await readFile(paths.manifest, 'utf8'));
  const name = 'steercards-workflow';
  const digest = (text: string) => createHash('sha256').update(text).digest('hex');
  const dir = join(dirname(paths.skill ?? paths.skillZip!), name);
  const target = paths.skill ? join(dir, 'SKILL.md') : dir + '-skill.zip';
  await put(target, 'old workflow');
  manifest.skills[name] = { files: { 'SKILL.md': digest('old workflow') } };
  if (paths.skill) manifest.paths.skills[name] = dir;
  else {
    manifest.paths.skillZips[name] = target;
    manifest.skills[name].zipHash = digest('old workflow');
  }
  await writeFile(paths.manifest, JSON.stringify(manifest));
  return { options, paths, target, manifest, source };
}

for (const client of ['codex', 'cursor', 'claude-code', 'claude-desktop']) {
  test(`${client}: upgrade removes an unchanged managed workflow and is repeatable`, async t => {
    const { options, target, paths, source } = await previousWorkflow(t, client);
    const preview = await setup({ ...options, dryRun: true }, { source });
    assert.ok(preview.actions.includes('remove ' + target));
    assert.equal(await readFile(target, 'utf8'), 'old workflow');
    await setup(options, { source });
    await assert.rejects(readFile(target), { code: 'ENOENT' });
    assert.deepEqual(Object.keys(JSON.parse(await readFile(paths.manifest, 'utf8')).skills), ['steercards']);
    assert.equal((await setup(options, { source })).status, 'unchanged');
  });

  test(`${client}: customized workflow is retained and reported`, async t => {
    const { options, target, source } = await previousWorkflow(t, client);
    await writeFile(target, 'my edits');
    const result = await setup(options, { source });
    assert.ok(result.nextSteps.some(step => step.includes('customized workflow')));
    assert.equal(await readFile(target, 'utf8'), 'my edits');
  });
}

test('retirement rejects a redirected manifest before changing any files', async t => {
  const { options, paths, target, manifest, source } = await previousWorkflow(t);
  manifest.paths.skills['steercards-workflow'] = dirname(dirname(target));
  await writeFile(paths.manifest, JSON.stringify(manifest));
  await assert.rejects(setup(options, { source }), /does not match/);
  assert.equal(await readFile(target, 'utf8'), 'old workflow');
});

test('a later write failure restores removed workflow files', async t => {
  const { options, paths, target, source } = await previousWorkflow(t);
  const initial = await readFile(paths.manifest);
  await assert.rejects(setup(options, { source, beforeWrite: async path => {
    if (path === paths.manifest) throw new Error('injected manifest failure');
  } }), /injected/);
  assert.equal(await readFile(target, 'utf8'), 'old workflow');
  assert.deepEqual(await readFile(paths.manifest), initial);
});

test('setup still upgrades the original single-skill manifest', async t => {
  const { cwd, source } = await fixture(t);
  const options = { cwd, client: 'codex', local: true };
  const { paths } = await setup(options, { source, version: '0.2.0' });
  const manifest = JSON.parse(await readFile(paths.manifest, 'utf8'));
  manifest.schemaVersion = 1;
  manifest.skill = manifest.skills.steercards;
  delete manifest.paths.skills;
  delete manifest.skills;
  await writeFile(paths.manifest, JSON.stringify(manifest));
  assert.equal((await setup(options, { source })).status, 'updated');
  assert.equal((await setup(options, { source })).status, 'unchanged');
});

for (const [client, dir] of [['grok-bot', '.claude'], ['generic', '.agents']]) {
  test(`${client}: shell setup owns only the CLI and skill and protects edits on upgrade`, async t => {
    const { cwd, home, source } = await fixture(t);
    const options = { client, cwd, home, env: {}, local: true };
    const deps = { source, version: '0.11.0' };
    const existing = join(cwd, '.mcp.json');
    await put(existing, '{"mcpServers":{"steercards":{"command":"custom"}}}');
    const before = await tree(cwd);
    assert.throws(() => clientConfig(client), /no MCP configuration/);
    const preview = await setup({ ...options, dryRun: true }, deps);
    assert.equal(preview.paths.config, undefined);
    assert.deepEqual(await tree(cwd), before);
    const first = await setup(options, deps);
    assert.equal(first.status, 'installed');
    assert.equal(first.cliPath, join(cwd, '.steercards', 'cli', client + '.mjs'));
    assert.equal(first.paths.skill, join(cwd, dir, 'skills', 'steercards'));
    assert.equal(first.paths.manifest, join(cwd, '.steercards', 'setup', client + '.json'));
    const manifest = JSON.parse(await readFile(first.paths.manifest, 'utf8'));
    assert.equal(manifest.config, undefined);
    assert.deepEqual(manifest.paths, first.paths);
    assert.equal(first.nextSteps.length, 1);
    assert.equal((await setup(options, deps)).status, 'unchanged');
    const upgrade = { source, version: '0.11.1' };
    await writeFile(join(source, 'SKILL.md'), 'Updated');
    const installed = await tree(cwd);
    await assert.rejects(setup(options, { ...upgrade, beforeWrite(path) {
      if (path === first.paths.manifest) throw new Error('fixture failure');
    } }), /fixture failure/);
    assert.deepEqual(await tree(cwd), installed);
    assert.equal((await setup(options, upgrade)).status, 'updated');
    const skill = join(first.paths.skill!, 'SKILL.md');
    await writeFile(skill, 'User edits');
    await assert.rejects(setup(options, upgrade), /Managed skill file/);
    assert.equal(await readFile(skill, 'utf8'), 'User edits');
    await writeFile(first.cliPath!, 'Custom launcher');
    await assert.rejects(setup(options, upgrade), /launcher was edited/);
    assert.equal((await tree(cwd))['.mcp.json'], before['.mcp.json']);
    assert.deepEqual(await readdir(home), []);
  });
}

test('Grok Bot syncs the complete workflow transactionally across project upgrades', async t => {
  const { root, cwd, home, source } = await fixture(t);
  const workflows = join(home, 'workflows');
  const workflow = join(workflows, 'steercards');
  const options = { client: 'grok-bot', cwd, local: true, home, env: {}, grokBotWorkflowsDir: workflows };
  const preview = await setup({ ...options, dryRun: true });
  assert.equal(preview.paths.grokBotSkill, workflow);
  assert.ok(preview.actions.some(action => action.includes(join(workflow, 'SKILL.md'))));
  assert.deepEqual(await readdir(home), []);
  assert.deepEqual(await readdir(cwd), []);
  await put(join(workflows, 'other', 'SKILL.md'), 'unrelated');
  const old = await setup(options, { version: '0.17.0', source });
  const baseline = await tree(root);
  await assert.rejects(setup(options, { beforeWrite: async path => {
    if (path === old.paths.manifest) throw new Error('injected failure');
  } }), /injected failure/);
  assert.deepEqual(await tree(root), baseline);
  const { status, paths } = await setup(options);
  assert.equal(status, 'updated');
  assert.equal(paths.skill, join(cwd, '.claude', 'skills', 'steercards'));
  assert.equal(paths.grokBotSkill, workflow);
  const copy = await tree(workflow);
  delete copy['.steercards.json'];
  assert.deepEqual(copy, await tree(paths.skill!));
  assert.match(await readFile(join(workflow, 'SKILL.md'), 'utf8'), /^---\nname: steercards\ndescription: .*Grok Bot/);
  for (const name of ['references/codex-usage.md', 'scripts/codex-usage.mjs']) assert.ok(copy[name]);
  assert.equal((await setup(options)).status, 'unchanged');
  await setup({ ...options, cwd: join(root, 'second') });
  assert.equal(await readFile(join(workflows, 'other', 'SKILL.md'), 'utf8'), 'unrelated');
  await writeFile(join(workflow, 'SKILL.md'), 'custom workflow');
  const edited = await tree(root);
  await assert.rejects(setup(options), /Managed skill file/);
  assert.deepEqual(await tree(root), edited);
});

test('Grok Bot only auto-discovers an existing default root', async t => {
  const { cwd, home } = await fixture(t);
  const options = { client: 'grok-bot', cwd, home, local: true, env: {} };
  assert.equal((await setup(options)).paths.grokBotSkill, undefined);
  assert.deepEqual(await readdir(home), []);
  const root = join(home, 'agent-data', 'workflows');
  await mkdir(root, { recursive: true });
  const disabled = { ...options, env: { GROK_BOT_WORKFLOWS_DIR: '' } };
  assert.equal((await setup(disabled)).paths.grokBotSkill, undefined);
  assert.deepEqual(await readdir(root), []);
  assert.equal((await setup(options)).paths.grokBotSkill, join(root, 'steercards'));
  await rm(root, { recursive: true });
  assert.equal((await setup(options)).paths.grokBotSkill, undefined);
  await assert.rejects(lstat(root), { code: 'ENOENT' });
});

test('Grok Bot accepts a linked agent-data parent but refuses linked workflow destinations', { skip: process.platform === 'win32' }, async t => {
  const { cwd, home, source } = await fixture(t);
  const data = join(home, 'sand-data');
  const workflows = join(data, 'workflows');
  const skill = join(workflows, 'steercards');
  await mkdir(workflows, { recursive: true });
  await symlink(data, join(home, 'agent-data'));
  const options = { client: 'grok-bot', cwd, home, local: true, env: {} };
  const { paths } = await setup(options);
  assert.equal(paths.grokBotSkill, skill);
  assert.deepEqual(await readFile(join(skill, 'SKILL.md')), await readFile('skills/grok-bot/steercards/SKILL.md'));

  for (const path of [join(workflows, '.steercards-setup.lock'), join(skill, '.steercards.json'), skill]) {
    await rm(path, { recursive: true, force: true });
    await symlink(source, path);
    await assert.rejects(setup(options), /symbolic link/);
    await rm(path);
  }
});

test('Grok Bot creates missing explicit workflows below a linked ancestor', { skip: process.platform === 'win32' }, async t => {
  const { cwd, home } = await fixture(t);
  const data = join(home, 'sand-data');
  await mkdir(data);
  await symlink(data, join(home, 'agent-data'));
  const env = { GROK_BOT_WORKFLOWS_DIR: join(home, 'agent-data', 'new', 'workflows') };
  const { paths } = await setup({ client: 'grok-bot', cwd, home, local: true, env });
  assert.equal(paths.grokBotSkill, join(data, 'new', 'workflows', 'steercards'));
  assert.ok((await lstat(join(paths.grokBotSkill!, 'SKILL.md'))).isFile());
});

test('Grok Bot refuses redirected workflow roots and nested links', { skip: process.platform === 'win32' }, async t => {
  const { root, cwd, home } = await fixture(t);
  const workflows = join(root, 'workflows');
  const options = { client: 'grok-bot', cwd, local: true };
  await symlink(home, workflows);
  await assert.rejects(setup(options, { grokBotWorkflowsDir: workflows }), /symbolic link/);
  await rm(workflows);
  await mkdir(join(workflows, 'steercards'), { recursive: true });
  await symlink(home, join(workflows, 'steercards', 'scripts'));
  await assert.rejects(setup(options, { grokBotWorkflowsDir: workflows }), /symbolic link/);
  assert.deepEqual(await readdir(cwd), []);
  assert.deepEqual(await readdir(home), []);
});

for (const mode of ['managed', 'no manifest', 'install.json only']) {
  test(`Grok Bot upgrades the full 0.18.0 skill with ${mode} and preserves .env bytes`, async t => {
    const { cwd, home } = await fixture(t);
    const options = { client: 'grok-bot', cwd, home, env: {} };
    // 0.18.0 shipped the shared bundle and tracked it in .steercards/setup/grok-bot.json.
    const { paths } = await setup(options, { version: '0.18.0', source: 'skills/steercards' });
    const guide = join(paths.skill!, 'SKILL.md');
    assert.deepEqual(await readFile(guide), await readFile('skills/steercards/SKILL.md'));
    const install = join(cwd, '.steercards', 'install.json');
    const manifest = await readFile(paths.manifest);
    if (mode === 'install.json only') await writeFile(install, manifest);
    if (mode !== 'managed') await rm(paths.manifest);
    const auth = Buffer.from('# keep spacing\r\nSTEERCARDS_AGENT_KEY="fixture-key"\r\nSTEERCARDS_AGENT_PROFILE_ID=11111111-1111-4111-8111-111111111111');
    await writeFile(join(cwd, '.env'), auth);

    assert.equal((await setup(options)).status, mode === 'managed' ? 'updated' : 'installed');
    assert.deepEqual(await readFile(guide), await readFile('skills/grok-bot/steercards/SKILL.md'));
    assert.equal((await setup(options)).status, 'unchanged');
    assert.deepEqual(await readFile(join(cwd, '.env')), auth);
    if (mode === 'install.json only') assert.deepEqual(await readFile(install), manifest);
  });
}

for (const mode of ['managed', 'missing entry', 'no manifest', 'schema 2']) {
  test(`Grok Bot upgrades a partial 0.17.0 skill with ${mode} and preserves auth bytes`, async t => {
    const { cwd, home, source } = await fixture(t);
    const options = { client: 'grok-bot', cwd, home, env: {} };
    await rm(join(source, 'references', 'work.md'));
    await writeFile(join(source, 'SKILL.md'), await readFile('skills/steercards/SKILL.md'));
    const guide = await readFile('skills/steercards/references/live-link.md', 'utf8');
    const oldGuide = guide.replace(/^Before processing an assignment.*\n\n/m, '');
    assert.notEqual(oldGuide, guide);
    await put(join(source, 'references', 'live-link.md'), oldGuide);
    const { paths } = await setup(options, { source, version: '0.17.0' });
    const manifest = JSON.parse(await readFile(paths.manifest, 'utf8'));
    if (mode === 'no manifest') await rm(paths.manifest);
    if (mode === 'missing entry' || mode === 'schema 2') {
      delete manifest.skills.steercards;
      if (mode === 'schema 2') {
        manifest.schemaVersion = 2;
        delete manifest.launcherHash;
        delete manifest.paths.skills;
      }
      await writeFile(paths.manifest, JSON.stringify(manifest));
    }
    const auth = Buffer.from('# preserved\r\nSTEERCARDS_AGENT_KEY="fixture-key"\r\nSTEERCARDS_AGENT_PROFILE_ID=11111111-1111-4111-8111-111111111111\r\n');
    await writeFile(join(cwd, '.env'), auth);
    await setup(options);
    assert.deepEqual(await readFile(join(cwd, '.env')), auth);
    const skill = paths.skill!;
    assert.match(await readFile(join(skill, 'SKILL.md'), 'utf8'), /grok-bot\.mjs/);
    for (const file of ['references/live-link.md', 'references/codex-usage.md', 'scripts/codex-usage.mjs']) {
      assert.deepEqual(await readFile(join(skill, file)), await readFile(join('skills/steercards', file)));
    }
    assert.equal((await setup(options)).status, 'unchanged');
  });
}

test('Grok Bot refuses custom files even with valid Steercards frontmatter', async t => {
  const { cwd, home } = await fixture(t);
  const options = { client: 'grok-bot', cwd, home, env: {}, local: true };
  const skill = join(cwd, '.claude', 'skills', 'steercards');
  const original = await readFile('skills/steercards/SKILL.md', 'utf8');
  for (const name of ['SKILL.md', 'references/cards.md', 'my-notes.md']) {
    await put(join(skill, 'SKILL.md'), original);
    await put(join(skill, name), original + '\nLocal changes');
    const before = await tree(cwd);
    await assert.rejects(setup(options), /unmanaged skill file|unrecognized files/);
    assert.deepEqual(await tree(cwd), before);
    await rm(join(skill, name));
  }
});

test('workflow ownership cannot redirect removals and concurrent projects respect the workflow lock', async t => {
  const { cwd, home, root } = await fixture(t);
  const options = { client: 'grok-bot', cwd, local: true, env: { GROK_BOT_WORKFLOWS_DIR: home } };
  const lock = join(home, '.steercards-setup.lock');
  await put(lock, 'another project');
  await assert.rejects(setup(options), /Another setup holds/);
  assert.deepEqual(await readdir(cwd), []);
  assert.equal(await readFile(lock, 'utf8'), 'another project');
  await rm(lock);
  const { paths } = await setup(options);
  const marker = join(paths.grokBotSkill!, '.steercards.json');
  const record = JSON.parse(await readFile(marker, 'utf8'));
  await put(join(home, 'other', 'notes'), 'mine');
  record.files['../other/notes'] = createHash('sha256').update('mine').digest('hex');
  await writeFile(marker, JSON.stringify(record));
  const before = await tree(root);
  await assert.rejects(setup(options), /invalid skill ownership/);
  assert.deepEqual(await tree(root), before);
});
