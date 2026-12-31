import { build } from 'esbuild';
import { appendFile, readFile, readdir } from 'node:fs/promises';

const { name, version } = JSON.parse(await readFile('package.json', 'utf8'));
const guideRoot = 'skills/steercards';
const guides = { overview: await readFile(guideRoot + '/SKILL.md', 'utf8') };
for (const file of await readdir(guideRoot + '/references')) {
  if (file.endsWith('.md')) guides[file.slice(0, -3)] = await readFile(guideRoot + '/references/' + file, 'utf8');
}

// A project keeps this single artifact, including its release-time dependencies
// and guides, so reconnect works even after npm's cache has been removed.
const { metafile } = await build({
  metafile: true,
  entryPoints: ['src/cli.ts'],
  outfile: 'dist/pinned-runtime.mjs',
  bundle: true,
  platform: 'node',
  mainFields: ['module', 'main'],
  format: 'esm',
  target: 'node22',
  // Keep function names and readable stack frames in the self-contained CLI.
  minifyWhitespace: true,
  minifySyntax: true,
  lineLimit: 160,
  banner: { js: 'import { createRequire as createBundleRequire } from "node:module"; const require = createBundleRequire(import.meta.url);' },
  plugins: [{
    name: 'embedded-package-assets',
    setup(build) {
      build.onLoad({ filter: /[\\/]src[\\/]package\.ts$/ }, () => ({
        contents: [
          'import { fileURLToPath } from "node:url";',
          'export const packageRoot = fileURLToPath(new URL(".", import.meta.url));',
          'export const pinnedRuntime = true;',
          'export const packageInfo = ' + JSON.stringify({ name, version }) + ';',
          'const guides = ' + JSON.stringify(guides) + ';',
          'export const readGuide = async topic => guides[topic];',
        ].join('\n'),
      }));
    },
  }],
});

// Include notices with the standalone executable even when npm is unavailable.
const packageDirs = new Set();
for (const input of Object.keys(metafile.inputs)) {
  const match = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
  if (match) packageDirs.add(match[1]);
}
const notices = [await readFile('LICENSE', 'utf8')];
for (const dir of [...packageDirs].sort()) {
  const files = (await readdir(dir)).filter(file => /^(license|licence|notice|copyright)([.-].*)?$/i.test(file));
  if (!files.length) throw new Error('Missing bundled dependency license in ' + dir);
  const pkg = JSON.parse(await readFile(dir + '/package.json', 'utf8'));
  for (const file of files.sort()) notices.push(pkg.name + '@' + pkg.version + '\n' + await readFile(dir + '/' + file, 'utf8'));
}
await appendFile('dist/pinned-runtime.mjs', '\n/* Third-party notices\n' + notices.join('\n\n').replaceAll('*/', '* /') + '\n*/\n');
