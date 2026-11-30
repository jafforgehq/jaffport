import { build } from 'esbuild';
import { chmod, cp, mkdir, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
await mkdir('dist/renderer', { recursive: true });

const common = { bundle: true, sourcemap: true, logLevel: 'warning', target: 'es2023' };
const node = { ...common, platform: 'node', format: 'cjs', external: ['electron'] };

await Promise.all([
  build({ ...node, entryPoints: ['src/main/index.ts'], outfile: 'dist/main.js' }),
  build({ ...node, entryPoints: ['src/preload/index.ts'], outfile: 'dist/preload.js' }),
  build({
    ...node,
    entryPoints: ['src/cli/index.ts'],
    outfile: 'dist/cli.js',
    sourcemap: false,
    banner: { js: '#!/usr/bin/env node' },
  }),
  build({
    ...common,
    platform: 'browser',
    format: 'iife',
    entryPoints: ['src/renderer/index.ts'],
    outfile: 'dist/renderer/app.js',
  }),
]);

await cp('src/renderer/index.html', 'dist/renderer/index.html');
await cp('src/renderer/styles.css', 'dist/renderer/styles.css');
await cp('assets', 'dist/assets', { recursive: true });
await chmod('dist/cli.js', 0o755);
