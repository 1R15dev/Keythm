import { build as bundle } from 'esbuild';
import { build as webBuild } from 'vite';
import { resolve } from 'node:path';
await import('./build-native.mjs');
await bundle({
  entryPoints: {index: 'src/main/index.ts', preload: 'src/main/preload.ts', collector: 'src/main/collector.ts'},
  outdir: 'out/main', outExtension: {'.js': '.cjs'}, bundle: true, platform: 'node',
  format: 'cjs', target: 'node24', external: ['electron', 'uiohook-napi'], sourcemap: false,
});
await bundle({entryPoints: ['tests/support/synthetic-capture.ts'], outfile: 'out/test/synthetic.cjs', bundle: true, platform: 'node', format: 'cjs'});
await webBuild({root: resolve('src/renderer'), base: './', build: {outDir: resolve('out/renderer'), emptyOutDir: true}});
