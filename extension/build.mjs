import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const distDir = resolve('dist');
rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

const common = {
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  minify: false,
  sourcemap: false,
};

await Promise.all([
  build({
    ...common,
    entryPoints: ['src/inject/main-world.ts'],
    outfile: 'dist/main-world.js',
  }),
  build({
    ...common,
    entryPoints: ['src/content/bridge.ts'],
    outfile: 'dist/bridge.js',
  }),
  build({
    ...common,
    entryPoints: ['src/background/service-worker.ts'],
    outfile: 'dist/background.js',
  }),
  build({
    ...common,
    entryPoints: ['src/popup/popup.ts'],
    outfile: 'dist/popup.js',
  }),
]);

cpSync('manifest.json', 'dist/manifest.json');
cpSync('src/popup/popup.html', 'dist/popup.html');
cpSync('src/popup/popup.css', 'dist/popup.css');
cpSync('icons', 'dist/icons', { recursive: true });

console.log('XPlay Zero extension built -> extension/dist');
