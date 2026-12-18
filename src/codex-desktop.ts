import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const file = (path: string) => stat(path).then(info => info.isFile(), () => false);

async function readBundle(path: string) {
  // plutil reads XML and binary plists. '-' directs the conversion to stdout.
  const { stdout } = await promisify(execFile)('/usr/bin/plutil',
    ['-convert', 'json', '-o', '-', '--', path], { timeout: 1500 });
  return JSON.parse(stdout) as { CFBundleIdentifier: string; CFBundleExecutable: string };
}

async function macBundle(root: string, product: 'Codex' | 'ChatGPT', read: typeof readBundle) {
  const contents = join(root, product + '.app', 'Contents');
  const path = join(contents, 'Info.plist');
  try {
    if (!await file(path)) return false;
    const { CFBundleIdentifier, CFBundleExecutable } = await read(path);
    const expected = product === 'Codex' ? 'com.openai.codex' : 'com.openai.chat';
    if (CFBundleIdentifier !== expected || CFBundleExecutable !== product ||
        !await file(join(contents, 'MacOS', product))) return false;
    return product === 'Codex' || await file(join(contents, 'Resources', 'codex')) ||
      await file(join(contents, 'Frameworks', 'Codex.framework', 'Codex'));
  } catch { return false; }
}

export async function desktopInstalled(env: NodeJS.ProcessEnv, platform = process.platform, read = readBundle) {
  if (platform === 'darwin') {
    for (const root of ['/Applications', join(env.HOME || homedir(), 'Applications')]) {
      for (const product of ['Codex', 'ChatGPT'] as const) {
        if (await macBundle(root, product, read)) return true;
      }
    }
  }
  if (platform === 'win32') {
    for (const root of [env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs'),
      env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432]) {
      if (!root) continue;
      for (const product of ['Codex', 'ChatGPT']) {
        const dir = join(root, product);
        if (await file(join(dir, product + '.exe')) && await file(join(dir, 'resources', 'app.asar')) &&
            (product === 'Codex' || await file(join(dir, 'resources', 'codex.exe')))) return true;
      }
    }
  }
  return false;
}
