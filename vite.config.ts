/**
 * build โหมด SPA (Shared pod ของ BMS Developer Portal): npm run build → dist/index.html + dist/assets + dist/static
 * โหมด Dedicated (Node server) ใช้ npm run build:server (tsc) — ดู Dockerfile
 */
import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

const r = (p: string) => path.resolve(__dirname, p);
const shim = (n: string) => r('spa/shims/' + n);
let outDir = r('dist');

export default defineConfig({
  root: r('spa'),
  base: './',
  publicDir: false,
  envPrefix: 'VITE_',
  define: {
    'process.env': 'globalThis.__ENV__',
    __dirname: JSON.stringify('/app/src'),
    __SPA__: 'true',
    __PUBLIC_FILES__: JSON.stringify(fs.readdirSync(r('public'))),   // ให้ fs.existsSync('public/logo.png') ตอบได้
  },
  resolve: {
    alias: [
      { find: /^node:async_hooks$/, replacement: shim('async_hooks.ts') },
      { find: /^(node:)?fs$/, replacement: shim('fs.ts') },
      { find: /^(node:)?path$/, replacement: shim('path.ts') },
      { find: /^node:crypto$/, replacement: shim('crypto.ts') },
      { find: /^dotenv\/config$/, replacement: shim('empty.ts') },
      { find: /^(mysql2\/promise|pg|iconv-lite)$/, replacement: shim('nodb.ts') },
      { find: /^express$/, replacement: shim('express.ts') },
      { find: /^\.\/auth$/, replacement: shim('auth.ts') },
    ],
  },
  build: {
    outDir: r('dist'),
    emptyOutDir: false,          // dist/ ใช้ร่วมกับ build ของเซิร์ฟเวอร์ (tsc) ได้
    target: 'es2020',
    chunkSizeWarningLimit: 1500,
    sourcemap: false,
  },
  plugins: [{
    name: 'ksk-copy-static',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {   // หน้าเว็บอ้าง static/*.js|css เหมือนโหมด Dedicated
      const out = path.join(outDir, 'static');
      fs.mkdirSync(out, { recursive: true });
      for (const f of fs.readdirSync(r('public'))) fs.copyFileSync(r('public/' + f), path.join(out, f));
    },
  }],
});
