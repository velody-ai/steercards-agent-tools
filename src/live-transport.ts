import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ListenOptions, LiveEvent } from './live-link.js';
import { readJson, saveJson, validId } from './live-sessions.js';

interface Marker { transport: 'app-server'; sessionId: string; needsName?: boolean }
type Delivery = 'dispatching' | 'completed';
interface Metadata {
  version: 1;
  sessions: Record<string, Marker>;
  pending: Record<string, Marker>;
  events: Record<string, Delivery>;
}

function markers(map: Record<string, Marker>) {
  return map && typeof map === 'object' && !Array.isArray(map) &&
    Object.values(map).every(m => m?.transport === 'app-server' && validId(m.sessionId));
}

export async function transportStore(path: string, key: string, options: ListenOptions, event: LiveEvent) {
  const sidecar = path.replace(/\.json$/i, '') + '.transport.json';
  const data: Metadata = await readJson(sidecar) ?? { version: 1, sessions: {}, pending: {}, events: {} };
  data.pending ??= {};
  data.events ??= {};
  if (data.version !== 1 || !markers(data.sessions) || !markers(data.pending) ||
      typeof data.events !== 'object' || Array.isArray(data.events) ||
      Object.values(data.events).some(state => state !== 'dispatching' && state !== 'completed')) {
    throw new Error('Invalid Live Link transport store.');
  }
  const delivery = createHash('sha256').update(JSON.stringify([
    options.baseUrl, options.workspaceId, options.profileId, key, event.seq,
  ])).digest('hex');
  const save = () => saveJson(sidecar, data, options);
  const marker = (sessionId: string): Marker => ({ sessionId, transport: 'app-server', needsName: true });

  return {
    delivery: data.events[delivery],
    async recover(sessionId?: string) {
      // Only promote a pending write if the legacy file was actually replaced.
      if (Object.hasOwn(data.pending, key)) {
        if (data.pending[key].sessionId === sessionId) data.sessions[key] = data.pending[key];
        delete data.pending[key];
        await save();
      }
      const entry = data.sessions[key];
      return sessionId && entry?.sessionId === sessionId ? entry : undefined;
    },
    async dispatch() {
      data.events[delivery] = 'dispatching';
      await save();
    },
    async unsupportedThread() {
      delete data.events[delivery];
      await save();
    },
    async remember(id: string, persist: () => Promise<void>) {
      data.pending[key] = marker(id);
      await save();
      await persist();
      data.sessions[key] = data.pending[key];
      delete data.pending[key];
      await save();
    },
    async complete() {
      delete data.sessions[key].needsName;
      data.events[delivery] = 'completed';
      await save();
    },
  };
}

// Serialize read/modify/write across listeners. Publish a populated directory
// atomically so a crash never leaves an ownerless lock at acquisition.
export async function lockStore(path: string) {
  const lock = path + '.lock';
  const owner = process.pid + '-' + randomUUID();
  const temp = lock + '.' + owner;
  await mkdir(dirname(lock), { recursive: true, mode: 0o700 });
  await mkdir(temp, { mode: 0o700 });
  try {
    await writeFile(temp + '/' + owner, '', { mode: 0o600 });
    try { await rename(temp, lock); }
    catch {
      const [previous] = await readdir(lock);
      const pid = /^(\d+)-[a-f0-9-]+$/.exec(previous)?.[1];
      if (!pid) throw new Error('Invalid Live Link session lock.');
      try {
        process.kill(Number(pid), 0);
        throw new Error('Live Link session store is in use.');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
      await unlink(lock + '/' + previous);
      await rmdir(lock);
      await rename(temp, lock);
    }
  } finally { await rm(temp, { recursive: true, force: true }); }
  return async () => {
    await unlink(lock + '/' + owner);
    await rmdir(lock);
  };
}
