import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Readable } from 'node:stream';
import type { ListenOptions } from './live-link.js';

interface Session { runner: 'codex' | 'claude'; sessionId: string; cardKey?: string; updatedAt: string }

function secrets(options: ListenOptions) {
  return [options.token, (options.env ?? process.env).STEERCARDS_AGENT_KEY].filter((value): value is string => !!value);
}

export function redact(text: string, options: ListenOptions) {
  for (const secret of secrets(options)) text = text.replaceAll(secret, '[REDACTED]');
  return text.replace(/sc_agent_[A-Za-z0-9_-]{43}/g, '[REDACTED]');
}

// Forward progress immediately, retaining only a possible split credential.
export function forwardOutput(stream: Readable, options: ListenOptions) {
  const output = options.stderr ?? process.stderr;
  const prefixes = [...secrets(options), 'sc_agent_'];
  let pending = '';
  stream.setEncoding('utf8').on('data', chunk => {
    const text = redact(pending + chunk, options);
    let length = text.match(/sc_agent_[A-Za-z0-9_-]{0,42}$/)?.[0].length ?? 0;
    for (const secret of prefixes) {
      for (let i = Math.min(secret.length - 1, text.length); i > length; i--) {
        if (text.endsWith(secret.slice(0, i))) { length = i; break; }
      }
    }
    pending = text.slice(text.length - length);
    if (length < text.length) output.write(text.slice(0, text.length - length));
  });
  stream.on('end', () => { if (pending) output.write(pending); });
}

export function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9._:-]*$/.test(value);
}

export async function readJson(path: string) {
  let raw: string;
  try { raw = await readFile(path, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Never echo file contents. */ }
  throw new Error('Invalid Live Link session store. Check --session-store.');
}

export async function readSessions(path: string): Promise<Record<string, Session>> {
  const map = await readJson(path) ?? {};
  try {
    if (map && typeof map === 'object' && !Array.isArray(map) && Object.values<Session>(map).every(entry =>
      (entry.runner === 'claude' || entry.runner === 'codex') && validId(entry.sessionId) &&
      (entry.cardKey === undefined || typeof entry.cardKey === 'string') && typeof entry.updatedAt === 'string' &&
      Object.keys(entry).every(field => ['runner', 'sessionId', 'cardKey', 'updatedAt'].includes(field)))) return map;
  } catch { /* Do not echo file contents. */ }
  throw new Error('Invalid Live Link session store. Check --session-store.');
}

export async function saveSession(path: string, key: string, entry: Session, options: ListenOptions) {
  const map = await readSessions(path);
  await saveJson(path, { ...map, [key]: entry }, options);
}

export async function saveJson(path: string, value: object, options: ListenOptions) {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const json = JSON.stringify(value, null, 2) + '\n';
  if (redact(json, options) !== json) throw new Error('Refusing to store a credential in Live Link sessions.');
  const temp = join(dir, '.live-' + randomUUID());
  try {
    await writeFile(temp, json, { mode: 0o600, flag: 'wx' });
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
}
