#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { configureForgeKey, freePort, publishLocal, sql, startLocal, waitReady, stopChild } from './lib/spacetime.mjs';
import { repoRoot, runProc, startProc, stopProc, waitHttp } from './lib/procs.mjs';
import { GL_MODE, forgeEnv, forgeLiveMode, glLabel, launchArgs } from './lib/e2e-common.mjs';

const OUT = process.env.E2E_OUT || join(homedir(), 'orchestra-hack-e2e');
const DB = 'oh-e2e';
const HEADLESS = process.env.E2E_HEADED !== '1';
const VIEW = { width: 1280, height: 720 };
const FORGE_PROMPT = process.env.E2E_FORGE_PROMPT || 'steampunk crocodile revolver';
const MAPS_ORDER = ['corgi-cafe', 'corgi-horror'];

mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (f.endsWith('.png')) rmSync(join(OUT, f));
const logPath = join(OUT, 'e2e.log');
const procLog = join(OUT, 'processes.log');
writeFileSync(logPath, '');
writeFileSync(procLog, '');
const t0 = Date.now();
const result = { ok: false, steps: [], maps: {}, forge: null, consoleErrors: [], consoleWarnings: [], screenshots: [], failure: null, env: { node: process.version, platform: process.platform, arch: process.arch, gl: GL_MODE, glLabel: glLabel(), forgeKitLive: forgeLiveMode() } };

function log(msg) {
  const line = `[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${msg}`;
  console.log(line);
  appendFileSync(logPath, line + '\n');
}

function step(name, data = {}) {
  result.steps.push({ name, ...data });
  log(`ok: ${name}${Object.keys(data).length ? ' ' + JSON.stringify(data) : ''}`);
}

function assert(cond, msg) {
  if (!cond) throw new Error(`assertion failed: ${msg}`);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const hex = v => String(v ?? '').toLowerCase().replace(/^0x/, '');

async function until(label, fn, timeoutMs = 20000, everyMs = 150) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeoutMs) {
    last = await fn();
    if (last) return last;
    await sleep(everyMs);
  }
  throw new Error(`timed out: ${label}`);
}

const procs = [];
let stdbChild = null;
let browser = null;
let dataDir = null;

async function teardown() {
  for (const b of browsers) await b.close().catch(() => undefined);
  if (browser) await browser.close().catch(() => undefined);
  for (const p of procs.reverse()) await stopProc(p).catch(() => undefined);
  if (stdbChild) await stopChild(stdbChild).catch(() => undefined);
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
}

let shuttingDown = false;
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`received ${sig}, tearing down`);
    teardown().finally(() => process.exit(130));
  });
}

async function serverRows(port, table) {
  return sql({ port, db: DB, query: `SELECT * FROM ${table}` });
}

function field(row, ...names) {
  for (const n of names) if (row && row[n] !== undefined) return row[n];
  return undefined;
}

async function shot(page, name) {
  const file = join(OUT, `${name}.png`);
  await page.screenshot({ path: file, timeout: 180000 });
  result.screenshots.push(file);
  log(`screenshot ${file}`);
}

function attachConsole(page, label) {
  page.on('console', msg => {
    const type = msg.type();
    const text = `${label}: ${msg.text()}`;
    if (type === 'error') {
      result.consoleErrors.push(text);
      log(`console error ${text}`);
    } else if (type === 'warning') {
      result.consoleWarnings.push(text);
    }
  });
  page.on('pageerror', err => {
    result.consoleErrors.push(`${label}: pageerror ${err.message}`);
    log(`page error ${label}: ${err.message}`);
  });
  page.on('requestfailed', req => {
    const u = req.url();
    if (u.startsWith('data:')) return;
    result.consoleWarnings.push(`${label}: request failed ${u} ${req.failure()?.errorText ?? ''}`);
  });
}

const LAUNCH_ARGS = launchArgs();
const browsers = [];

async function openPlayer(_browser, base, mapId, name, spawn) {
  const b = await chromium.launch({ headless: HEADLESS, args: LAUNCH_ARGS });
  browsers.push(b);
  const context = await b.newContext({ viewport: VIEW });
  const page = await context.newPage();
  attachConsole(page, name);
  const url = `${base}&map=${mapId}&name=${name}&spawn=${spawn}&mode=pvp`;
  await page.goto(url);
  return { context, page, name };
}

async function pw(page, expr, arg) {
  return page.evaluate(([e, a]) => {
    const fn = new Function('pw', 'arg', `return (${e})(pw, arg);`);
    return fn(window.__pw, a);
  }, [expr, arg]);
}

async function state(p) {
  return pw(p.page, 'pw => pw.state()');
}

async function walk(p, code, minDist, maxMs = 15000) {
  const s0 = await state(p);
  await pw(p.page, '(pw, a) => pw.setKey(a, true)', code);
  const start = Date.now();
  let d = 0;
  while (Date.now() - start < maxMs) {
    await sleep(80);
    const s = await state(p);
    d = Math.hypot(s.pos.x - s0.pos.x, s.pos.z - s0.pos.z);
    if (d >= minDist) break;
  }
  await pw(p.page, '(pw, a) => pw.setKey(a, false)', code);
  return d;
}

async function waitReadyPage(p, timeoutMs = 240000) {
  await p.page.waitForFunction(() => !!window.__pw && window.__pw.ready === true, null, { timeout: timeoutMs, polling: 250 });
}

async function fireUntil(port, shooter, victimId, label, stopWhen, maxShots = 60) {
  let shots = 0;
  let accepted = 0;
  const reasons = {};
  while (shots < maxShots) {
    if (await stopWhen()) break;
    await pw(shooter.page, '(pw, a) => pw.aimAt(a.id, a.zone)', { id: victimId, zone: shots % 4 === 3 ? 'head' : 'body' });
    const r = await pw(shooter.page, 'pw => pw.fire()');
    shots++;
    if (r && r.ok) accepted++;
    else reasons[r ? r.reason : 'none'] = (reasons[r ? r.reason : 'none'] || 0) + 1;
    const st = await state(shooter);
    const interval = st.stats ? 60000 / st.stats.rpm : 400;
    await sleep(r && r.reason === 'reloading' ? 400 : Math.max(120, interval * 1.15));
  }
  log(`${label}: ${shots} trigger pulls, ${accepted} accepted, rejected ${JSON.stringify(reasons)}`);
  return { shots, accepted, reasons };
}

async function hitLog(port) {
  return serverRows(port, 'hit_log');
}

async function playerRow(port, id) {
  const rows = await serverRows(port, 'player');
  return rows.find(r => hex(r.identity) === hex(id));
}

async function poseRow(port, id) {
  const rows = await serverRows(port, 'pose');
  return rows.find(r => hex(r.identity) === hex(id));
}

async function runMap(port, base, mapId, index) {
  const tag = `map${index + 1}-${mapId}`;
  log(`=== ${tag}`);
  const mres = { mapId, players: {} };
  result.maps[mapId] = mres;
  const A = await openPlayer(browser, base, mapId, `Alice${index + 1}`, 0);
  const B = await openPlayer(browser, base, mapId, `Bob${index + 1}`, 1);
  await Promise.all([waitReadyPage(A), waitReadyPage(B)]);
  await pw(A.page, 'pw => pw.resetFrameStats()');
  await pw(B.page, 'pw => pw.resetFrameStats()');
  let sa = await state(A);
  let sb = await state(B);
  assert(sa.mapId === mapId && sb.mapId === mapId, `both clients loaded ${mapId}`);
  step(`${tag}: both players joined`, { a: sa.id.slice(0, 8), b: sb.id.slice(0, 8), aPos: sa.pos, bPos: sb.pos });
  await until(`${tag}: players see each other`, async () => {
    const [x, y] = [await state(A), await state(B)];
    return x.players.some(p => p.id === sb.id && Number.isFinite(p.pos.x)) && y.players.some(p => p.id === sa.id && Number.isFinite(p.pos.x));
  });
  step(`${tag}: players see each other`);
  await sleep(1500);
  await shot(A.page, `${tag}-overview`);

  const srvA0 = await poseRow(port, sa.id);
  const srvB0 = await poseRow(port, sb.id);
  const remoteB0 = (await state(A)).players.find(p => p.id === sb.id).pos;
  const [wa, wb] = await Promise.all([walk(A, 'KeyS', 0.8), walk(B, 'KeyA', 0.8)]);
  await sleep(900);
  const sa1 = await state(A);
  const sb1 = await state(B);
  const dA = Math.hypot(sa1.pos.x - sa.pos.x, sa1.pos.z - sa.pos.z);
  const dB = Math.hypot(sb1.pos.x - sb.pos.x, sb1.pos.z - sb.pos.z);
  assert(dA > 0.3, `A moved on its own client (${dA.toFixed(2)} m)`);
  assert(dB > 0.3, `B moved on its own client (${dB.toFixed(2)} m)`);
  const remoteB1 = sa1.players.find(p => p.id === sb.id).pos;
  const remoteA1 = sb1.players.find(p => p.id === sa.id).pos;
  const dBonA = Math.hypot(remoteB1.x - remoteB0.x, remoteB1.z - remoteB0.z);
  assert(dBonA > 0.3, `B's movement visible on A's client (${dBonA.toFixed(2)} m)`);
  const dAonB = Math.hypot(remoteA1.x - sa1.pos.x, remoteA1.z - sa1.pos.z);
  assert(dAonB < 0.6, `A's position on B's client matches A (${dAonB.toFixed(2)} m off)`);
  const srvA1 = await poseRow(port, sa.id);
  const srvB1 = await poseRow(port, sb.id);
  const sdA = Math.hypot(srvA1.x - srvA0.x, srvA1.z - srvA0.z);
  const sdB = Math.hypot(srvB1.x - srvB0.x, srvB1.z - srvB0.z);
  assert(sdA > 0.3 && sdB > 0.3, `server poses moved (A ${sdA.toFixed(2)} m, B ${sdB.toFixed(2)} m)`);
  await Promise.all([walk(A, 'KeyW', wa * 0.9), walk(B, 'KeyD', wb * 0.9)]);
  await sleep(900);
  step(`${tag}: movement on both clients and server`, { clientA: +dA.toFixed(2), clientB: +dB.toFixed(2), bSeenByA: +dBonA.toFixed(2), serverA: +sdA.toFixed(2), serverB: +sdB.toFixed(2) });

  const logBefore = (await hitLog(port)).length;
  const firstHit = await fireUntil(port, A, sb.id, `${tag} first hit`, async () => {
    const rows = await hitLog(port);
    return rows.length > logBefore && rows.some(r => hex(r.attacker) === hex(sa.id) && hex(r.victim) === hex(sb.id));
  }, 25);
  const rowsAfterHit = await hitLog(port);
  const hitRow = rowsAfterHit.slice(logBefore).find(r => hex(r.attacker) === hex(sa.id) && hex(r.victim) === hex(sb.id));
  if (!hitRow) {
    const pa = await poseRow(port, sa.id);
    const pb = await poseRow(port, sb.id);
    const st = await state(A);
    log(`diagnostics: server A ${JSON.stringify([pa.x, pa.y, pa.z])} B ${JSON.stringify([pb.x, pb.y, pb.z])} client A yaw ${st.yaw} pitch ${st.pitch} lastFire ${JSON.stringify(st.lastFire)}`);
  }
  assert(hitRow, `server hit_log has A->B hit (${JSON.stringify(firstHit)})`);
  const bAfterHit = await playerRow(port, sb.id);
  assert(Number(bAfterHit.hp) < 100 || bAfterHit.alive === false, 'B lost HP on the server');
  step(`${tag}: server registered hit`, { damage: field(hitRow, 'damage'), zone: field(hitRow, 'zone'), hpAfter: field(hitRow, 'hp_after', 'hpAfter'), bServerHp: bAfterHit.hp });
  await shot(A.page, `${tag}-hit`);

  const deathsBefore = Number((await playerRow(port, sb.id)).deaths);
  const spawnSeqBefore = Number(field(await poseRow(port, sb.id), 'spawn_seq', 'spawnSeq') ?? 0);
  const killsBefore = Number((await playerRow(port, sa.id)).kills);
  await fireUntil(port, A, sb.id, `${tag} kill`, async () => (await playerRow(port, sb.id)).alive === false, 80);
  const bDead = await playerRow(port, sb.id);
  assert(bDead.alive === false, 'B is dead on the server');
  assert(Number(bDead.deaths) === deathsBefore + 1, 'B deaths incremented');
  const aRow = await playerRow(port, sa.id);
  assert(Number(aRow.kills) === killsBefore + 1, 'A kills incremented');
  const killRows = (await hitLog(port)).filter(r => hex(r.victim) === hex(sb.id) && (r.killed === true || r.killed === 1));
  assert(killRows.length > 0, 'hit_log has the kill');
  step(`${tag}: kill registered`, { aKills: aRow.kills, bDeaths: bDead.deaths });
  await until(`${tag}: B client sees own death`, async () => (await state(B)).alive === false, 10000);
  await shot(B.page, `${tag}-killed`);
  await shot(A.page, `${tag}-kill-feed`);

  await until(`${tag}: B respawned on server`, async () => (await playerRow(port, sb.id)).alive === true, 15000, 250);
  const bResp = await playerRow(port, sb.id);
  assert(Number(bResp.hp) === 100, 'B full HP after respawn');
  const sbResp = await until(`${tag}: B client respawned`, async () => {
    const s = await state(B);
    return s.alive && s.hp === 100 ? s : null;
  }, 10000);
  const poseAfter = await poseRow(port, sb.id);
  const spawnSeqAfter = Number(field(poseAfter, 'spawn_seq', 'spawnSeq') ?? 0);
  assert(spawnSeqAfter > spawnSeqBefore, `spawnSeq bumped (${spawnSeqBefore} -> ${spawnSeqAfter})`);
  const clientVsServer = Math.hypot(sbResp.pos.x - poseAfter.x, sbResp.pos.z - poseAfter.z);
  assert(clientVsServer < 1.5, `B client at server respawn point (${clientVsServer.toFixed(2)} m)`);
  step(`${tag}: B respawned`, { pos: sbResp.pos, server: { x: poseAfter.x, y: poseAfter.y, z: poseAfter.z } });
  await sleep(500);
  await shot(B.page, `${tag}-respawn`);

  for (const P of [A, B]) await pw(P.page, 'pw => pw.showScoreboard(true)');
  await sleep(400);
  const boards = await Promise.all([state(A), state(B)]);
  for (const [i, s] of boards.entries()) {
    const label = i === 0 ? 'A' : 'B';
    assert(s.scoreboardVisible, `${label} scoreboard visible`);
    const rowA = s.scoreboardRows.find(r => r.includes(`Alice${index + 1}`));
    const rowB = s.scoreboardRows.find(r => r.includes(`Bob${index + 1}`));
    assert(rowA && new RegExp(` ${aRow.kills} ${aRow.deaths} \\d+ \\d+$`).test(rowA), `${label} scoreboard shows Alice ${aRow.kills}/${aRow.deaths}: ${JSON.stringify(s.scoreboardRows)}`);
    assert(rowB && new RegExp(` ${bDead.kills} ${bDead.deaths} \\d+ \\d+$`).test(rowB), `${label} scoreboard shows Bob ${bDead.kills}/${bDead.deaths}: ${JSON.stringify(s.scoreboardRows)}`);
  }
  step(`${tag}: scoreboard updated on both clients`, { rows: boards[0].scoreboardRows });
  await shot(A.page, `${tag}-scoreboard-a`);
  await shot(B.page, `${tag}-scoreboard-b`);
  for (const P of [A, B]) await pw(P.page, 'pw => pw.showScoreboard(false)');

  await sleep(3000);
  for (const [P, key] of [[A, 'A'], [B, 'B']]) {
    const fs = await pw(P.page, 'pw => pw.frameStats()');
    mres.players[key] = { avgMs: +fs.avgMs.toFixed(2), p5Ms: +fs.p5Ms.toFixed(2), p95Ms: +fs.p95Ms.toFixed(2), fps: +fs.fps.toFixed(1), samples: fs.samples, mapStats: (await state(P)).map };
    log(`${tag} fps ${key}: avg ${fs.fps.toFixed(1)} fps, avg frame ${fs.avgMs.toFixed(1)} ms, p5 ${fs.p5Ms.toFixed(1)} ms, p95 ${fs.p95Ms.toFixed(1)} ms over ${fs.samples} frames`);
  }
  return { A, B };
}

async function runForge(port, forgePort, players, health) {
  const { A, B } = players;
  const tag = 'forge';
  log('=== forge kit weapon');
  const kit = health.generators.find(g => g.id === 'kit');
  log(`forge health: mock=${health.mock} kit=${kit?.mode} (${kit?.reason ?? ''})`);
  const forged = await pw(A.page, '(pw, a) => pw.forge(a, "kit")', FORGE_PROMPT);
  assert(forged && forged.weaponId, 'forge returned a weapon');
  assert(forged.generator === 'kit', `kit generator used (got ${forged.generator}, fallback ${JSON.stringify(forged.fallbackFrom)})`);
  const sa = await state(A);
  assert(sa.weaponId === forged.weaponId, 'A equipped the forged weapon');
  assert(sa.glbLoaded === forged.glbUrl, `GLB loaded in the client (${sa.glbLoaded})`);
  const weaponRows = await serverRows(port, 'weapon');
  const wrow = weaponRows.find(r => String(r.id) === String(forged.weaponId));
  assert(wrow, 'weapon row on server');
  const serverStats = JSON.parse(field(wrow, 'stats_json', 'statsJson'));
  assert(JSON.stringify(serverStats) === JSON.stringify(sa.stats), 'client uses the server-clamped stats');
  const glbRes = await fetch(`http://127.0.0.1:${forgePort}${forged.glbUrl}`);
  assert(glbRes.ok, 'forge serves the GLB');
  const glbBytes = (await glbRes.arrayBuffer()).byteLength;
  result.forge = { prompt: FORGE_PROMPT, mode: forged.mode, cached: forged.cached, generator: forged.generator, fallbackFrom: forged.fallbackFrom, weaponId: forged.weaponId, glbUrl: forged.glbUrl, glbBytes, fit: forged.fit, forgeStats: forged.forgeStats, serverStats, kitMode: kit?.mode };
  step(`${tag}: weapon forged and equipped`, { mode: forged.mode, cached: forged.cached, name: serverStats.name, weaponClass: serverStats.weaponClass, damage: serverStats.damage, glbBytes });
  log(`forge kit generation mode: ${forged.mode}${forged.cached ? ' (served from the prompt cache of an earlier ' + forged.mode + ' generation)' : ''}`);
  await sleep(800);
  await shot(A.page, 'forge-weapon-in-hand');

  const sb = await state(B);
  await until('B alive for forge test', async () => (await playerRow(port, sb.id)).alive === true, 15000, 250);
  for (const [P, hint] of [[B, 1], [A, 0]]) {
    const r = await until(`${P.name} redeploys to spawn ${hint}`, async () => {
      const x = await pw(P.page, '(pw, a) => pw.redeploy(a)', hint);
      if (!x.ok) await sleep(500);
      return x.ok ? x : null;
    }, 20000, 100);
    assert(r.ok, `redeploy ${hint}`);
  }
  await until('players see each other after redeploy', async () => {
    const s = await state(A);
    const b = s.players.find(p => p.id === sb.id);
    return b && Number.isFinite(b.pos.x) && Math.hypot(b.pos.x - s.pos.x, b.pos.z - s.pos.z) < 14;
  }, 15000);
  step(`${tag}: both redeployed to the duel spawns`);
  await sleep(600);
  const before = (await hitLog(port)).length;
  const wid = String(forged.weaponId);
  await fireUntil(port, A, sb.id, 'forged weapon hit', async () => {
    const rows = await hitLog(port);
    return rows.slice(before).some(r => String(field(r, 'weapon_id', 'weaponId')) === wid && hex(r.attacker) === hex(sa.id));
  }, 30);
  const rows = (await hitLog(port)).slice(before).filter(r => String(field(r, 'weapon_id', 'weaponId')) === wid && hex(r.attacker) === hex(sa.id));
  assert(rows.length > 0, 'server registered damage from the forged weapon');
  const maxDirect = serverStats.damage * serverStats.pellets * serverStats.headMult + 0.5 + (serverStats.splashRadius > 0 ? serverStats.damage : 0);
  for (const r of rows) assert(Number(r.damage) <= maxDirect, `forged weapon damage ${r.damage} within clamped stats (max ${maxDirect})`);
  result.forge.hits = rows.map(r => ({ damage: r.damage, zone: r.zone, killed: r.killed }));
  step(`${tag}: server registered forged weapon damage`, { hits: rows.length, damage: rows.map(r => r.damage) });
  await shot(A.page, 'forge-weapon-fired');
}

async function main() {
  log(`e2e output: ${OUT}`);
  log(`rendering: ${glLabel()}; forge kit live mode: ${forgeLiveMode()} (set E2E_LIVE_FORGE=1 for a live kit call)`);
  await runProc('sync-maps', process.execPath, ['scripts/sync-maps.mjs'], { logFile: procLog });
  const maps = MAPS_ORDER.filter(id => existsSync(join(repoRoot, 'maps', id, 'map.json')));
  assert(maps.length === 2, `both maps present (${maps.join(', ')})`);

  const stdbPort = await freePort();
  dataDir = mkdtempSync(join(tmpdir(), 'oh-e2e-stdb-'));
  const { createWriteStream } = await import('node:fs');
  stdbChild = startLocal({ port: stdbPort, dataDir, logStream: createWriteStream(procLog, { flags: 'a' }) });
  await waitReady(stdbPort);
  log(`spacetime local on 127.0.0.1:${stdbPort}`);
  await publishLocal({ port: stdbPort, db: DB, modulePath: join(repoRoot, 'server'), clear: true });
  const receiptKey = await configureForgeKey({ port: stdbPort, db: DB });
  step('module published to local SpacetimeDB', { port: stdbPort, db: DB });

  const forgePort = await freePort();
  const forge = startProc('forge', process.execPath, ['forge/src/main.ts'], {
    env: forgeEnv(forgePort, receiptKey),
    logFile: procLog,
  });
  procs.push(forge);
  const health = await (await waitHttp(`http://127.0.0.1:${forgePort}/api/forge/health`, 30000)).json();
  step('forge up in mock mode', { port: forgePort, mock: health.mock, generators: health.generators.map(g => `${g.id}:${g.mode}`) });

  const viteJs = join(repoRoot, 'client', 'node_modules', 'vite', 'bin', 'vite.js');
  await runProc('vite-build', process.execPath, [viteJs, 'build'], { cwd: join(repoRoot, 'client'), logFile: procLog });
  step('client production build');
  const clientPort = await freePort();
  const preview = startProc('preview', process.execPath, [viteJs, 'preview', '--port', String(clientPort), '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], {
    cwd: join(repoRoot, 'client'),
    env: { FORGE_URL: `http://127.0.0.1:${forgePort}`, CLIENT_HOST: '127.0.0.1' },
    logFile: procLog,
  });
  procs.push(preview);
  await waitHttp(`http://127.0.0.1:${clientPort}/`, 30000);
  step('client preview served', { port: clientPort });

  const base = `http://127.0.0.1:${clientPort}/harness.html?e2e=1&stdb=ws://127.0.0.1:${stdbPort}&db=${DB}`;
  let last = null;
  for (const [i, mapId] of maps.entries()) {
    if (last) {
      await last.A.context.browser()?.close();
      await last.B.context.browser()?.close();
    }
    last = await runMap(stdbPort, base, mapId, i);
  }
  await runForge(stdbPort, forgePort, last, health);
  await last.A.context.browser()?.close();
  await last.B.context.browser()?.close();

  assert(result.consoleErrors.length === 0, `no console errors (${result.consoleErrors.length}): ${result.consoleErrors.slice(0, 5).join(' | ')}`);
  step('no console errors on any page', { warnings: result.consoleWarnings.length });
  result.ok = true;
}

let code = 0;
try {
  await main();
} catch (e) {
  code = 1;
  result.failure = e instanceof Error ? e.stack || e.message : String(e);
  log(`FAILED: ${result.failure}`);
  if (browsers.length) {
    try {
      const ctxs = browsers.filter(b => b.isConnected()).flatMap(b => b.contexts());
      for (const [i, c] of ctxs.entries()) for (const [j, p] of c.pages().entries()) await shot(p, `failure-${i}-${j}`).catch(() => undefined);
    } catch {
      code = 1;
    }
  }
} finally {
  result.durationS = +((Date.now() - t0) / 1000).toFixed(1);
  const uniqWarn = [...new Set(result.consoleWarnings)];
  result.consoleWarnings = uniqWarn;
  if (uniqWarn.length) {
    log(`console warnings (${uniqWarn.length} unique):`);
    for (const w of uniqWarn.slice(0, 40)) log(`  warn ${w}`);
  }
  for (const [mapId, m] of Object.entries(result.maps)) {
    for (const [k, v] of Object.entries(m.players)) log(`fps [${glLabel()}] ${mapId} ${k}: ${v.fps} fps avg (avg frame ${v.avgMs} ms, p5 ${v.p5Ms} ms, p95 ${v.p95Ms} ms)`);
  }
  await teardown();
  writeFileSync(join(OUT, 'e2e.json'), JSON.stringify(result, null, 2));
  log(result.ok ? `E2E PASSED in ${result.durationS}s` : `E2E FAILED in ${result.durationS}s`);
}
process.exit(code);
