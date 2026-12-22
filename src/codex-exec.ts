import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { clients } from './install.js';
import type { Change } from './usage.js';

function launcherClient() {
  return clients.find(client => basename(process.argv[1]) === client + '.mjs');
}

const completionTools = new Set(['clear_agent_status', 'submit_card', 'finish_agent_run']);

export async function completionNotices(cwd: string, changes: Change[]) {
  if (resolve(process.argv[1]) === resolve(cwd, '.steercards/cli/codex.mjs')) return;
  const client = launcherClient() ?? '<client>';
  const checked = new Set<number>();
  for (const { tool, cardId } of changes) {
    if (!cardId || !completionTools.has(tool) || checked.has(cardId)) continue;
    checked.add(cardId);
    try {
      const marker = await stat(resolve(cwd, '.steercards/usage/reported', cardId + '.json'));
      if (marker.isFile() && Date.now() - marker.mtimeMs < 6 * 3600_000) continue;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') continue;
    }
    process.stderr.write(`[steercards] Notice: No Codex usage report recorded for card ${cardId} recently. If you ran Codex for this card, run: node -- .steercards/cli/${client}.mjs usage report ${cardId} --exec-json <FILE> --work "<name>"\n`);
  }
}

async function report(cwd: string, args: string[], automatic = false) {
  for (const dir of ['.agents', '.claude', '.cursor']) {
    const script = resolve(cwd, dir, 'skills/steercards/scripts/codex-usage.mjs');
    if (!(await stat(script).catch(() => undefined))?.isFile()) continue;
    const client = launcherClient();
    const inferred = client && !args.some(arg => arg === '--client' || arg.startsWith('--client='))
      ? ['--client', client] : [];
    return new Promise<number>(resolveExit => {
      const child = spawn(process.execPath, ['--', script, 'report', ...inferred, ...args], {
        cwd, env: { ...process.env, STEERCARDS_USAGE_MARKER: '1' },
        stdio: ['ignore', automatic ? 2 : 'inherit', 'inherit'],
      });
      child.once('error', () => resolveExit(1));
      child.once('close', code => resolveExit(code ?? 1));
    });
  }
  process.stderr.write('[steercards] Missing codex-usage.mjs. Run setup or reinstall the Steercards skill.\n');
  return 1;
}

function shellArg(value: string) {
  return /^[\w./:@=-]+$/.test(value) ? value : "'" + value.replaceAll("'", "'\\''") + "'";
}

async function runCodex(cwd: string, args: string[], fd: number) {
  const child = spawn(process.env.STEERCARDS_CODEX_BIN || 'codex', ['exec', ...args], {
    cwd, stdio: ['inherit', fd, 'inherit'],
  });
  const interrupt = () => child.kill('SIGINT');
  const terminate = () => child.kill('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    return await new Promise<number>((resolveExit, reject) => {
      child.once('error', () => reject(new Error('Could not start Codex. Check the codex executable.')));
      child.once('close', (code, signal) => resolveExit(code ?? (signal === 'SIGINT' ? 130 : 143)));
    });
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}

async function hasThread(file: string) {
  const stream = createReadStream(file);
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      try { if (JSON.parse(line)?.type === 'thread.started') return true; }
      catch { /* A partially written event may follow an interrupted run. */ }
    }
    return false;
  } finally { stream.destroy(); }
}

const wrapperOptions = new Set(['--work', '--workspace', '--profile', '--title', '--client', '--json-out']);

async function codexExec(cwd: string, args: string[]) {
  const card = args.shift();
  if (!card || !(/^[A-Za-z][A-Za-z0-9]*-[1-9]\d*$/.test(card) || (/^\d+$/.test(card) && Number.isSafeInteger(+card) && +card > 0)))
    throw new Error('codex-exec requires a card key or positive numeric ID.');
  const options = new Map<string, string>();
  while (wrapperOptions.has(args[0]?.split('=', 1)[0])) {
    const raw = args.shift()!;
    const key = raw.split('=', 1)[0];
    const value = raw === key ? args.shift() : raw.slice(key.length + 1);
    if (!value || value.startsWith('--') || options.has(key)) throw new Error('Expected one value for ' + key + '.');
    if (key === '--workspace' && (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(+value)))
      throw new Error('--workspace must be a positive safe integer.');
    options.set(key, value);
  }
  if (args[0] === '--') args.shift();
  if (args[0] === 'exec') args.shift();
  const separator = args.indexOf('--');
  if (!args.slice(0, separator < 0 ? args.length : separator).includes('--json')) args.unshift('--json');
  const file = resolve(cwd, options.get('--json-out') ?? resolve(tmpdir(), 'steercards-' + randomUUID() + '.jsonl'));
  options.delete('--json-out');
  const capture = await open(file, 'wx', 0o600);
  process.stderr.write('[steercards] Codex JSONL saved to ' + file + '\n');
  try {
    process.exitCode = await runCodex(cwd, args, capture.fd);
  } finally { await capture.close(); }

  // Surface the capture without echoing prompts or agent response bodies.
  process.stdout.write(JSON.stringify({ jsonOut: file, exitCode: process.exitCode }) + '\n');
  const reportArgs = [card, '--exec-json', file, '--all-turns', ...Array.from(options).flat()];
  try {
    if (!await hasThread(file)) return;
    if (await report(cwd, reportArgs, true) === 0) return;
  } catch { /* Keep the Codex exit status even if capture inspection fails. */ }
  const launcher = dirname(resolve(process.argv[1])) === resolve(cwd, '.steercards/cli')
    ? '.steercards/cli/' + basename(process.argv[1]) : process.argv[1];
  const retry = ['node', '--', launcher, 'usage', 'report', ...reportArgs].map(shellArg).join(' ');
  process.stderr.write(`[steercards] Warning: Codex usage report failed. Saved JSONL: ${file}\nRetry: ${retry}\n`);
}

// Consume only launcher defaults before dispatch. Codex arguments must never
// reach the main parser, which treats --json as a string and echoes bad flags.
export async function externalUsageCommand(args: string[]) {
  let cwd = process.cwd();
  while (args.length) {
    if (args[0] === '--project-file') args.shift();
    else if (['--cwd', '--url', '--env-file'].includes(args[0]) && args.length > 1) {
      if (args[0] === '--cwd') cwd = resolve(args[1]);
      args.splice(0, 2);
    } else break;
  }
  if (args[0] === 'usage' && args[1] === 'report') process.exitCode = await report(cwd, args.slice(2));
  else if (args[0] === 'codex-exec') await codexExec(cwd, args.slice(1));
  else return false;
  return true;
}
