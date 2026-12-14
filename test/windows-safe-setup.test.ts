import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { Script } from 'node:vm';
import { unzipSync } from 'fflate';
import { parse as parseToml } from 'smol-toml';
import { clientConfig, clients, isShellClient, packageInfo } from '../src/install.js';
import { setup } from '../src/setup.js';

// Model loss of embedded double quotes at the native argument boundary.
function stripWindowsQuotes(commandLine: string): string {
  return commandLine.replaceAll('"', '');
}

test('negative control: quote loss breaks a Foundocs-style inline hook', () => {
  const command = 'node -e if (project_id !== ' + JSON.stringify('demo project') + ') process.exit(1)';
  const source = (line: string) => line.slice('node -e '.length);
  assert.doesNotThrow(() => new Script(source(command)));
  assert.throws(() => new Script(source(stripWindowsQuotes(command))), SyntaxError);
});

function checkPath(path: string) {
  assert.doesNotMatch(path, /(^|\/)\.claude\/settings(?:\.local)?\.json$/i);
  assert.doesNotMatch(path, /(^|\/)hooks[^/]*/i);
}

function checkContents(path: string, bytes: Uint8Array): void {
  if (path.endsWith('.zip')) {
    for (const [name, entry] of Object.entries(unzipSync(bytes))) {
      checkPath(name);
      checkContents(name, entry);
    }
    return;
  }
  const text = Buffer.from(bytes).toString('utf8');
  // Skill prose may discuss hooks. Only frontmatter can register them.
  const config = /\.md$/i.test(path)
    ? text.match(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)(?:\n---[ \t]*(?:\r?\n|$)|$)/)?.[1] ?? ''
    : text;
  assert.ok(!/\b(?:hooks|UserPromptSubmit|PreToolUse|Stop)["']?\s*[:=]/i.test(config), path);
  if (path.endsWith('.toml')) assert.doesNotMatch(config, /^\s*\[+hooks\b/im, path);
}

for (const client of clients) {
  test(`${client} CLI setup installs no hooks and launches a file safely`, async t => {
    const cwd = await realpath(await mkdtemp(join(tmpdir(), "Steercards 한글 O'Brien ")));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    // On POSIX the backslashes remain literal characters in the resolved path.
    const envFile = String.raw`C:\My Project\.env`;
    const report = await setup({
      client, cwd, cliOnly: true, envFile, platform: 'win32', home: cwd, env: { APPDATA: cwd },
    });
    const id = client.startsWith('codex') ? 'codex' : client;
    const launcher = join(cwd, '.steercards', 'cli', id + '.mjs');
    assert.equal(report.cliPath, launcher);
    const files = await readdir(cwd, { recursive: true, withFileTypes: true });
    for (const file of files) {
      const path = join(file.parentPath, file.name);
      checkPath(relative(cwd, path).split(sep).join('/'));
      if (file.isFile()) checkContents(path, await readFile(path));
    }

    const source = await readFile(launcher, 'utf8');
    const defaults = ['--project-file', '--cwd', cwd, '--env-file', resolve(cwd, envFile)];
    const target = `../runtime/${id}/${packageInfo.version}/cli.mjs`;
    assert.equal(source,
      `process.argv.splice(2, 0, ${defaults.map(arg => JSON.stringify(arg)).join(', ')});\n` +
      `await import(${JSON.stringify(target)});\n`);
    assert.doesNotMatch(source, /\b(?:node\s+-e|sh\s+-c|cmd\s+\/c|powershell\s+-Command)\b/i);
    // Only the executable and launcher path cross the shell boundary.
    const invocation = [process.execPath, launcher];
    assert.deepEqual(invocation.map(stripWindowsQuotes), invocation);
    await promisify(execFile)(process.execPath, ['--check', launcher]);
  });

  if (isShellClient(client)) continue;
  test(`${client} MCP snippets pass distinct arguments without shell evaluation`, () => {
    const cwd = resolve('My Project');
    for (const options of [{}, { local: true }, { runtimePath: join(cwd, 'cli.mjs') }]) {
      const snippet = clientConfig(client, { cwd, envFile: '.env', ...options });
      const codex = client.startsWith('codex');
      const config = codex ? parseToml(snippet) : JSON.parse(snippet);
      const { command, args } = (codex ? config.mcp_servers : config.mcpServers).steercards;
      assert.equal(command, options.local || options.runtimePath ? process.execPath : 'npx');
      assert.ok(Array.isArray(args));
      assert.ok(args.includes('serve') && args.includes(cwd));
      for (const arg of args) {
        assert.equal(typeof arg, 'string');
        assert.doesNotMatch(arg, /^(?:-e|--eval|-p|-c|\/c|-command)(?:$|[=\s])/i);
        assert.doesNotMatch(arg, /["';&|<>`$^\r\n]/);
      }
      assert.equal(stripWindowsQuotes(command), command);
      assert.deepEqual(args.map(stripWindowsQuotes), args);
    }
  });
}
