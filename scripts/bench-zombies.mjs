#!/usr/bin/env node
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { freePort } from './lib/spacetime.mjs';
import { repoRoot, runProc, startProc, stopProc, waitHttp } from './lib/procs.mjs';
import { GL_MODE, glLabel, launchArgs } from './lib/e2e-common.mjs';

const { values: opts } = parseArgs({
  options: {
    counts: { type: 'string', default: '28,60' },
    hordes: { type: 'string', default: 'procedural,skinned' },
    near: { type: 'string', default: '' },
    warmup: { type: 'string', default: '4000' },
    measure: { type: 'string', default: '10000' },
    repeat: { type: 'string', default: '1' },
    quality: { type: 'string', default: 'high' },
    'no-build': { type: 'boolean', default: false },
    uncapped: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (opts.help) {
  console.log('usage: node scripts/bench-zombies.mjs [--counts 28,60] [--hordes procedural,skinned] [--near n] [--warmup ms] [--measure ms] [--repeat n] [--quality high|low] [--uncapped] [--no-build]');
  console.log('env: E2E_GL=gpu for hardware GL, E2E_OUT for the output folder');
  process.exit(0);
}

const OUT = process.env.E2E_OUT || join(homedir(), 'orchestra-hack-e2e', 'bench-zombies');
const VIEW = { width: 960, height: 540 };
const counts = opts.counts.split(',').map(s => Number(s.trim())).filter(n => Number.isFinite(n) && n >= 0);
const hordes = opts.hordes.split(',').map(s => s.trim()).filter(Boolean);
const warmupMs = Number(opts.warmup);
const measureMs = Number(opts.measure);
const repeat = Math.max(1, Number(opts.repeat) || 1);
const dist = join(OUT, 'dist');

mkdirSync(OUT, { recursive: true });
const procLog = join(OUT, 'processes.log');
writeFileSync(procLog, '');

const procs = [];
let browser = null;

async function main() {
  const viteJs = join(repoRoot, 'client', 'node_modules', 'vite', 'bin', 'vite.js');
  if (!opts['no-build']) {
    rmSync(dist, { recursive: true, force: true });
    await runProc('vite-build', process.execPath, [viteJs, 'build', '--outDir', dist, '--emptyOutDir'], { cwd: join(repoRoot, 'client'), logFile: procLog });
  }
  const port = await freePort();
  procs.push(startProc('preview', process.execPath, [viteJs, 'preview', '--outDir', dist, '--port', String(port), '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], { cwd: join(repoRoot, 'client'), env: { CLIENT_HOST: '127.0.0.1' }, logFile: procLog }));
  await waitHttp(`http://127.0.0.1:${port}/bench.html`, 30000);
  const args = opts.uncapped ? [...launchArgs(), '--disable-gpu-vsync', '--disable-frame-rate-limit'] : launchArgs();
  browser = await chromium.launch({ headless: true, args });
  const rows = [];
  for (let r = 0; r < repeat; r++) {
    for (const n of counts) {
      for (const horde of hordes) {
        const context = await browser.newContext({ viewport: VIEW });
        const page = await context.newPage();
        const errors = [];
        page.on('console', m => {
          if (m.type() === 'error') errors.push(m.text());
        });
        page.on('pageerror', e => errors.push(e.message));
        const q = new URLSearchParams({ n: String(n), quality: opts.quality });
        if (horde === 'procedural') q.set('horde', 'procedural');
        if (opts.near) q.set('hordeNear', opts.near);
        await page.goto(`http://127.0.0.1:${port}/bench.html?${q}`);
        await page.waitForFunction(() => window.__bench && (window.__bench.ready || window.__bench.error), null, { timeout: 60000 });
        const err = await page.evaluate(() => window.__bench.error);
        if (err) throw new Error(`bench page failed: ${err}`);
        const lod = await page.evaluate(() => window.__bench.lod());
        await page.waitForTimeout(warmupMs);
        await page.evaluate(() => window.__bench.reset());
        await page.waitForTimeout(measureMs);
        const s = await page.evaluate(() => window.__bench.stats());
        await page.screenshot({ path: join(OUT, `${GL_MODE}-${horde}-${n}.png`) });
        const row = {
          gl: GL_MODE,
          horde,
          lod,
          zombies: n,
          visible: s.visible,
          avgFps: Number(s.fps.toFixed(1)),
          p5Fps: s.p95Ms > 0 ? Number((1000 / s.p95Ms).toFixed(1)) : 0,
          avgMs: Number(s.avgMs.toFixed(2)),
          p95Ms: Number(s.p95Ms.toFixed(2)),
          samples: s.samples,
          drawCalls: s.calls,
          triangles: s.triangles,
          consoleErrors: errors.length,
        };
        rows.push(row);
        console.log(`${glLabel()} | ${horde.padEnd(10)} (${lod}) | ${String(n).padStart(3)} zombies | avg ${row.avgFps} fps | p5 ${row.p5Fps} fps | ${row.drawCalls} calls | ${row.triangles} tris${errors.length ? ` | ${errors.length} console errors: ${errors[0]}` : ''}`);
        await context.close();
      }
    }
  }
  const file = join(OUT, `bench-${GL_MODE}.json`);
  writeFileSync(file, JSON.stringify({ gl: glLabel(), view: VIEW, quality: opts.quality, warmupMs, measureMs, rows }, null, 2));
  console.log(`results: ${file}`);
}

try {
  await main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => undefined);
  for (const p of procs) await stopProc(p);
}
