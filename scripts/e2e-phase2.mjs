#!/usr/bin/env node
import { appendFileSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { configureForgeKey, freePort, publishLocal, sql, startLocal, stopChild, waitReady } from './lib/spacetime.mjs';
import { repoRoot, runProc, startProc, stopProc, waitHttp } from './lib/procs.mjs';
import { GL_MODE, forgeEnv, forgeLiveMode, glLabel, launchArgs } from './lib/e2e-common.mjs';

const OUT = process.env.E2E_OUT || join(homedir(), 'orchestra-hack-e2e', 'phase2');
const DB = 'oh-e2e-p2';
const HEADLESS = process.env.E2E_HEADED !== '1';
const VIEW = { width: 960, height: 540 };
const MAP = 'corgi-horror';
const GLOSSY = 'corgi-cafe';
const MODE = 'mixed';
const FORGE_PROMPT = process.env.E2E_FORGE_PROMPT || 'bone saw shotgun for a zombie hunter';
const CHARACTER_PROMPT = process.env.E2E_CHARACTER_PROMPT || 'corgi in a rain slicker';
const FPS_FLOOR = Number(process.env.E2E_FPS_FLOOR || (GL_MODE === 'gpu' ? 30 : 1));
const VIDEO_MS = Number(process.env.E2E_VIDEO_MS || 32000);
const WALK_SPEED = 4.6;

mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (/\.(png|webm|log|json)$/.test(f)) rmSync(join(OUT, f));
const videoTmp = join(OUT, 'video-tmp');
rmSync(videoTmp, { recursive: true, force: true });
const logPath = join(OUT, 'e2e.log');
const procLog = join(OUT, 'processes.log');
writeFileSync(logPath, '');
writeFileSync(procLog, '');
const t0 = Date.now();
const result = {
  ok: false,
  steps: [],
  fps: {},
  fpsFloor: FPS_FLOOR,
  video: null,
  screenshots: [],
  consoleErrors: [],
  consoleWarnings: [],
  failure: null,
  env: { node: process.version, platform: process.platform, arch: process.arch, gl: GL_MODE, glLabel: glLabel(), forgeKitLive: forgeLiveMode(), map: MAP, mode: MODE },
};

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

async function until(label, fn, timeoutMs = 20000, everyMs = 200) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await sleep(everyMs);
  }
  throw new Error(`timed out: ${label}`);
}

const procs = [];
const browsers = [];
let stdbChild = null;
let dataDir = null;

async function teardown() {
  for (const b of browsers) await b.close().catch(() => undefined);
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

let PORT = 0;
const rows = table => sql({ port: PORT, db: DB, query: `SELECT * FROM ${table}` });
const playerRow = async id => (await rows('player')).find(r => hex(r.identity) === hex(id));
const poseRow = async id => (await rows('pose')).find(r => hex(r.identity) === hex(id));
const num = v => Number(v);
const truthy = v => v === true || v === 1 || v === 'true';

async function shot(page, name) {
  const file = join(OUT, `${name}.png`);
  await page.screenshot({ path: file, timeout: 180000 });
  result.screenshots.push(file);
  log(`screenshot ${file}`);
}

function attachConsole(page, label) {
  page.on('console', msg => {
    const text = `${label}: ${msg.text()}`;
    if (msg.type() === 'error') {
      result.consoleErrors.push(text);
      log(`console error ${text}`);
    } else if (msg.type() === 'warning') result.consoleWarnings.push(text);
  });
  page.on('pageerror', err => {
    result.consoleErrors.push(`${label}: pageerror ${err.message}`);
    log(`page error ${label}: ${err.message}`);
  });
}

async function openPlayer(base, mapId, name, spawn, video = false) {
  const b = await chromium.launch({ headless: HEADLESS, args: launchArgs() });
  browsers.push(b);
  const opts = { viewport: VIEW };
  if (video) opts.recordVideo = { dir: videoTmp, size: VIEW };
  const context = await b.newContext(opts);
  const page = await context.newPage();
  attachConsole(page, name);
  await page.goto(`${base}&map=${mapId}&name=${name}&spawn=${spawn}&mode=${MODE}`);
  return { browser: b, context, page, name, openedAt: Date.now() };
}

async function pw(page, expr, arg) {
  return page.evaluate(([e, a]) => {
    const fn = new Function('pw', 'arg', `return (${e})(pw, arg);`);
    return fn(window.__pw, a);
  }, [expr, arg]);
}

const state = p => pw(p.page, 'pw => pw.state()');
const ready = p => p.page.waitForFunction(() => !!window.__pw && window.__pw.ready === true, null, { timeout: 240000, polling: 250 });

async function walk(p, code, minDist, maxMs = 12000) {
  const s0 = await state(p);
  await pw(p.page, '(pw, a) => pw.setKey(a, true)', code);
  const start = Date.now();
  let d = 0;
  while (Date.now() - start < maxMs) {
    await sleep(100);
    const s = await state(p);
    d = Math.hypot(s.pos.x - s0.pos.x, s.pos.z - s0.pos.z);
    if (d >= minDist) break;
  }
  await pw(p.page, '(pw, a) => pw.setKey(a, false)', code);
  return d;
}

async function fpsOf(p) {
  const fs = await pw(p.page, 'pw => pw.frameStats()');
  return { fpsAvg: +fs.fps.toFixed(1), fpsP5: fs.p95Ms > 0 ? +(1000 / fs.p95Ms).toFixed(1) : 0, avgMs: +fs.avgMs.toFixed(1), p95Ms: +fs.p95Ms.toFixed(1), samples: fs.samples };
}

async function phaseMove(players) {
  const before = await Promise.all(players.map(state));
  const ids = before.map(s => s.id);
  await until('every client sees every other player', async () => {
    const ss = await Promise.all(players.map(state));
    return ss.every((s, i) => ids.every((id, j) => i === j || s.players.some(p => p.id === id && Number.isFinite(p.pos.x))));
  }, 30000);
  const seen0 = await Promise.all(players.map(state));
  const keys = ['KeyS', 'KeyA', 'KeyD'];
  const dists = await Promise.all(players.map((p, i) => walk(p, keys[i % keys.length], 0.9)));
  const moved = ss =>
    ss.every((s, i) =>
      ids.every((id, j) => {
        if (i === j) return true;
        const a = seen0[i].players.find(p => p.id === id).pos;
        const b = s.players.find(p => p.id === id)?.pos;
        return b && Math.hypot(b.x - a.x, b.z - a.z) > 0.4;
      }),
    );
  let seen1 = await Promise.all(players.map(state));
  const settle = Date.now();
  while (!moved(seen1) && Date.now() - settle < 10000) {
    await sleep(300);
    seen1 = await Promise.all(players.map(state));
  }
  const matrix = {};
  for (const [i, s] of seen1.entries()) {
    for (const [j, id] of ids.entries()) {
      if (i === j) continue;
      const a = seen0[i].players.find(p => p.id === id).pos;
      const b = s.players.find(p => p.id === id).pos;
      const d = Math.hypot(b.x - a.x, b.z - a.z);
      matrix[`${players[j].name}@${players[i].name}`] = +d.toFixed(2);
      if (d <= 0.4) {
        const srv = await poseRow(id);
        const diag = await pw(players[i].page, 'pw => pw.netDebug()').catch(e => String(e));
        log(`diagnostics: ${players[j].name} server ${JSON.stringify(srv && [srv.x, srv.z, srv.seq])} seen before ${JSON.stringify(a)} after ${JSON.stringify(b)} viewer net ${JSON.stringify(diag)}`);
      }
      assert(d > 0.4, `${players[i].name} sees ${players[j].name} move (${d.toFixed(2)} m)`);
    }
  }
  step('each player sees the others move', { walked: dists.map(d => +d.toFixed(2)), seen: matrix });
}

async function phaseSprintJump(S, J) {
  await pw(S.page, 'pw => pw.resetMaxSpeed()');
  const s0 = await state(S);
  const srv0 = await poseRow(s0.id);
  await pw(S.page, 'pw => { pw.setKey("ShiftLeft", true); pw.setKey("KeyW", true); }');
  const tStart = Date.now();
  let s1 = s0;
  await until('sprint drains stamina', async () => {
    s1 = await state(S);
    return s1.stamina < 0.9 && s1.maxSpeedSeen > WALK_SPEED * 1.15;
  }, 15000, 120);
  const sprintMs = Date.now() - tStart;
  await pw(S.page, 'pw => { pw.setKey("ShiftLeft", false); pw.setKey("KeyW", false); }');
  await sleep(600);
  const srv1 = await poseRow(s0.id);
  const srvDist = Math.hypot(num(srv1.x) - num(srv0.x), num(srv1.z) - num(srv0.z));
  assert(s1.maxSpeedSeen > WALK_SPEED * 1.15, `sprint speed above walk (${s1.maxSpeedSeen.toFixed(2)} m/s vs walk ${WALK_SPEED})`);
  assert(s1.stamina < 0.9, `stamina drains while sprinting (${s1.stamina.toFixed(2)})`);
  assert(srvDist > 0.5, `server accepted the sprint (${srvDist.toFixed(2)} m)`);
  step('sprint: speed above walk while stamina drains', { maxSpeed: +s1.maxSpeedSeen.toFixed(2), walkSpeed: WALK_SPEED, stamina: +s1.stamina.toFixed(2), sprintMs, serverDist: +srvDist.toFixed(2) });
  await until('stamina regenerates', async () => (await state(S)).stamina > s1.stamina + 0.05, 10000, 200);
  step('stamina regenerates after the delay');

  const j0 = await state(J);
  await until('jumper grounded', async () => (await state(J)).grounded, 5000, 100);
  await pw(J.page, 'pw => pw.setKey("Space", true)');
  let peak = j0.pos.y;
  const start = Date.now();
  while (Date.now() - start < 2500) {
    const s = await state(J);
    peak = Math.max(peak, s.pos.y);
    await sleep(40);
  }
  await pw(J.page, 'pw => pw.setKey("Space", false)');
  const rise = peak - j0.pos.y;
  assert(rise > 0.35, `jump vertical displacement (${rise.toFixed(2)} m)`);
  const seenBy = await state(S);
  step('jump: vertical displacement', { rise: +rise.toFixed(2), baseY: +j0.pos.y.toFixed(2), peakY: +peak.toFixed(2), jumperSeenBy: seenBy.players.some(p => p.id === j0.id) });
}

async function phaseZombies(players, ids) {
  const zrows = await until('zombies spawned on the server', async () => {
    const z = (await rows('zombie')).filter(r => num(r.state) !== 2);
    return z.length > 0 ? z : null;
  }, 40000, 400);
  const wave = (await rows('wave'))[0];
  await until('zombies rendered on every client', async () => {
    const ss = await Promise.all(players.map(state));
    return ss.every(s => s.zombieCount > 0 && s.wave && s.wave.wave >= 1);
  }, 30000);
  const ss = await Promise.all(players.map(state));
  step('zombies spawn and render on every client', { serverZombies: zrows.length, wave: num(wave.wave), clientCounts: ss.map(s => s.zombieCount), waveText: ss.map(s => s.waveText) });
  await shot(players[0].page, 'zombies-a');

  const playerIds = new Set(ids.map(hex));
  let seen = null;
  await until('a zombie damages a player (server row, server HP and client HP)', async () => {
    const log = await rows('hit_log');
    const zombieVictims = new Set(log.filter(r => !playerIds.has(hex(r.attacker)) && playerIds.has(hex(r.victim))).map(r => hex(r.victim)));
    for (const [i, id] of ids.entries()) {
      if (!zombieVictims.has(hex(id))) continue;
      const srv = await playerRow(id);
      if (!truthy(srv.alive) || num(srv.hp) >= 100) continue;
      const cs = await state(players[i]);
      if (cs.alive && cs.hp < 100 && Math.abs(cs.hp - num(srv.hp)) < 25) {
        seen = { i, srvHp: num(srv.hp), clientHp: cs.hp, hits: log.filter(r => hex(r.victim) === hex(id) && !playerIds.has(hex(r.attacker))).length };
        return true;
      }
    }
    return false;
  }, 90000, 300);
  const vp = players[seen.i];
  step('zombies damage players (server rows and client HP)', { victim: vp.name, zombieHits: seen.hits, serverHp: seen.srvHp, clientHp: seen.clientHp });
  const vs = await state(vp);
  const near = (await pw(vp.page, 'pw => pw.zombies()')).filter(z => !z.dead).sort((a, b) => Math.hypot(a.pos.x - vs.pos.x, a.pos.z - vs.pos.z) - Math.hypot(b.pos.x - vs.pos.x, b.pos.z - vs.pos.z));
  if (near.length) {
    await pw(vp.page, '(pw, a) => pw.aimAtZombie(a, "body")', near[0].id);
    await sleep(500);
  }
  await shot(vp.page, 'zombie-attack');
}

async function killZombie(K, ids) {
  const st0 = await playerRow(ids[2]);
  const zk0 = num(st0.zombie_kills ?? st0.zombieKills);
  let shots = 0;
  let accepted = 0;
  let target = null;
  let targetHits = 0;
  let targetShots = 0;
  await until('player C kills a zombie', async () => {
    const s = await state(K);
    if (!s.alive) return false;
    const live = (await pw(K.page, 'pw => pw.zombies()')).filter(z => !z.dead);
    if (live.length === 0) return false;
    let z = live.find(q => q.id === target);
    if (z && targetShots >= 6 && s.zombieHits === targetHits) z = undefined;
    if (!z) {
      const pool = live.filter(q => q.visible && q.id !== target);
      const pick = pool.length ? pool : live;
      pick.sort((a, b) => Math.hypot(a.pos.x - s.pos.x, a.pos.z - s.pos.z) - Math.hypot(b.pos.x - s.pos.x, b.pos.z - s.pos.z));
      z = pick[0];
      target = z.id;
      targetShots = 0;
      targetHits = s.zombieHits;
    }
    if (s.zombieHits !== targetHits) {
      targetHits = s.zombieHits;
      targetShots = 0;
    }
    await pw(K.page, '(pw, a) => pw.aimAtZombie(a.id, a.zone)', { id: z.id, zone: shots % 3 === 2 ? 'head' : 'body' });
    const r = await pw(K.page, 'pw => pw.fire()');
    shots++;
    targetShots++;
    if (r && r.ok) accepted++;
    const p = await playerRow(ids[2]);
    return num(p.zombie_kills ?? p.zombieKills) > zk0;
  }, 120000, 350);
  const kState = await state(K);
  const zHits = kState.zombieHits;
  log(`zombie shots: ${shots} pulls, client-predicted zombie hits ${kState.predictedZombieHits}, server zombie hits ${zHits}`);
  const p = await playerRow(ids[2]);
  step('zombie kill registers on the server', { shots, accepted, zombieHits: zHits, zombieKills: num(p.zombie_kills ?? p.zombieKills), score: num(p.score) });
}

async function killPlayer(A, B, ids) {
  const k0 = num((await playerRow(ids[0])).kills);
  let shots = 0;
  let accepted = 0;
  let lastJoin = 0;
  await until('A kills B', async () => {
    const [sa, sb] = await Promise.all([state(A), state(B)]);
    if (!sa.alive || !sb.alive) return num((await playerRow(ids[0])).kills) > k0;
    if (Date.now() - lastJoin > 15000) {
      lastJoin = Date.now();
      await Promise.all([pw(A.page, '(pw, a) => pw.redeploy(a)', 0), pw(B.page, '(pw, a) => pw.redeploy(a)', 1)]).catch(() => undefined);
      await sleep(600);
    }
    await pw(A.page, '(pw, a) => pw.aimAt(a.id, a.zone)', { id: ids[1], zone: shots % 3 === 2 ? 'head' : 'body' });
    const r = await pw(A.page, 'pw => pw.fire()');
    shots++;
    if (r && r.ok) accepted++;
    return num((await playerRow(ids[0])).kills) > k0;
  }, 150000, 350);
  const a = await playerRow(ids[0]);
  const b = await playerRow(ids[1]);
  step('PvP kill registers on the server', { shots, accepted, aKills: num(a.kills), bDeaths: num(b.deaths) });
}

async function phaseScoreboard(players, ids) {
  const srv = await Promise.all(ids.map(playerRow));
  const want = srv.map(r => ({ name: r.name, kills: num(r.kills), zk: num(r.zombie_kills ?? r.zombieKills) }));
  await until('scoreboards on all clients show PvP and zombie kills', async () => {
    const ss = await Promise.all(players.map(state));
    return ss.every(s => {
      const rowA = s.scoreboardRows.find(r => r.includes(` ${players[0].name} `));
      const rowC = s.scoreboardRows.find(r => r.includes(` ${players[2].name} `));
      if (!rowA || !rowC) return false;
      const a = rowA.split(' ');
      const c = rowC.split(' ');
      return num(a[2]) >= want[0].kills && want[0].kills >= 1 && num(c[4]) >= want[2].zk && want[2].zk >= 1;
    });
  }, 15000);
  for (const p of players) await pw(p.page, 'pw => pw.showScoreboard(true)');
  await sleep(500);
  const ss = await Promise.all(players.map(state));
  step('scoreboard shows the PvP kill and the zombie kill on every client', { rows: Object.fromEntries(players.map((p, i) => [p.name, ss[i].scoreboardRows])) });
  await shot(players[1].page, 'scoreboard-b');
  for (const p of players) await pw(p.page, 'pw => pw.showScoreboard(false)');
}

async function phaseForge(players, ids) {
  const [A, B, C] = players;
  const forged = await pw(A.page, '(pw, a) => pw.forge(a, "kit")', FORGE_PROMPT);
  assert(forged && forged.weaponId && forged.glbUrl, 'A forged a weapon');
  assert(forged.mode === 'mock' || process.env.E2E_LIVE_FORGE === '1', `forge ran mocked (${forged.mode})`);
  const wrow = (await rows('weapon')).find(r => String(r.id) === String(forged.weaponId));
  assert(wrow && (wrow.glb_url ?? wrow.glbUrl) === forged.glbUrl, 'weapon row stored with the content-addressed GLB url');
  await until('B and C render A\'s forged weapon', async () => {
    const ss = await Promise.all([state(B), state(C)]);
    return ss.every(s => {
      const a = s.players.find(p => p.id === ids[0]);
      return a && a.weaponId === forged.weaponId && a.weaponGlb === forged.glbUrl;
    });
  }, 30000);
  const tampered = { ...forged.forgeStats, damage: 95, rpm: 1200 };
  const r1 = await pw(A.page, '(pw, a) => pw.registerRaw(a.n, a.s, a.g, "kit", a.r)', { n: 'Cheat', s: JSON.stringify(tampered), g: forged.glbUrl, r: forged.receipt });
  const r2 = await pw(A.page, '(pw, a) => pw.registerRaw(a.n, a.s, a.g, "kit", "")', { n: 'Cheat', s: JSON.stringify(forged.forgeStats), g: forged.glbUrl });
  const r3 = await pw(B.page, '(pw, a) => pw.registerRaw(a.n, a.s, a.g, "kit", a.r)', { n: 'Stolen', s: JSON.stringify(forged.forgeStats), g: forged.glbUrl, r: forged.receipt });
  assert(/bad_signature/.test(r1) && /malformed/.test(r2) && /bad_signature/.test(r3), `forged stats, missing and stolen receipts are rejected (${r1} | ${r2} | ${r3})`);
  step('server rejects tampered, missing and stolen forge receipts', { tampered: r1.slice(0, 60), missing: r2.slice(0, 60), stolen: r3.slice(0, 60) });
  step('weapon forged by A appears and renders for B and C', { weaponId: forged.weaponId, glbUrl: forged.glbUrl, name: forged.stats?.name, mode: forged.mode });
  for (const [P, tag] of [[B, 'b'], [C, 'c']]) {
    const s = await state(P);
    if (s.alive) {
      await pw(P.page, '(pw, a) => pw.aimAt(a, "body")', ids[0]);
      await sleep(700);
    }
    await shot(P.page, `forged-weapon-seen-by-${tag}`);
  }
  const ch = await pw(C.page, '(pw, a) => pw.forgeCharacter(a)', CHARACTER_PROMPT);
  assert(ch && ch.glbUrl, 'C forged a character');
  await until('A and B render C\'s forged character', async () => {
    const ss = await Promise.all([state(A), state(B)]);
    return ss.every(s => s.players.find(p => p.id === ids[2])?.characterGlb === ch.glbUrl);
  }, 30000);
  step('character forged by C renders for A and B', { glbUrl: ch.glbUrl, generator: ch.generator, mode: ch.mode });
  return { weapon: forged, character: ch };
}

async function phaseLateJoiner(base, ids, forged) {
  const D = await openPlayer(base, MAP, 'Dana', 3, true);
  await ready(D);
  await until('late joiner sees earlier forges', async () => {
    const s = await state(D);
    const a = s.players.find(p => p.id === ids[0]);
    const c = s.players.find(p => p.id === ids[2]);
    return a && c && a.weaponGlb === forged.weapon.glbUrl && c.characterGlb === forged.character.glbUrl;
  }, 45000);
  step('late joiner D sees the forged weapon and character');
  const live = (await pw(D.page, 'pw => pw.zombies()')).filter(z => !z.dead);
  if (live.length) await pw(D.page, '(pw, a) => pw.aimAtZombie(a, "body")', live[0].id);
  await shot(D.page, 'late-joiner');
  const left = VIDEO_MS - (Date.now() - D.openedAt);
  const start = Date.now();
  let shots = 0;
  while (Date.now() - start < Math.max(0, left)) {
    const s = await state(D);
    if (s.alive) {
      const zs = (await pw(D.page, 'pw => pw.zombies()')).filter(z => !z.dead);
      if (zs.length) {
        zs.sort((a, b) => Math.hypot(a.pos.x - s.pos.x, a.pos.z - s.pos.z) - Math.hypot(b.pos.x - s.pos.x, b.pos.z - s.pos.z));
        await pw(D.page, '(pw, a) => pw.aimAtZombie(a, "body")', zs[0].id);
        await pw(D.page, 'pw => pw.fire()');
        shots++;
      }
    }
    await sleep(400);
  }
  const fps = await fpsOf(D);
  const video = D.page.video();
  const openMs = Date.now() - D.openedAt;
  await D.context.close();
  const src = video ? await video.path() : null;
  if (src && existsSync(src)) {
    const dest = join(OUT, 'phase2-video.webm');
    renameSync(src, dest);
    result.video = { path: dest, seconds: +(openMs / 1000).toFixed(1) };
  }
  rmSync(videoTmp, { recursive: true, force: true });
  assert(result.video, 'video recorded');
  assert(result.video.seconds >= 18 && result.video.seconds <= 45, `video length ${result.video.seconds} s`);
  step('video recorded from the late joiner', { ...result.video, shots });
  return fps;
}

async function glossySmoke(base) {
  const A = await openPlayer(base, GLOSSY, 'Gwen', 0);
  const B = await openPlayer(base, GLOSSY, 'Hugo', 1);
  await Promise.all([ready(A), ready(B)]);
  const [sa, sb] = await Promise.all([state(A), state(B)]);
  assert(sa.mapId === GLOSSY && sb.mapId === GLOSSY, 'both on the glossy map');
  await until('glossy: players see each other', async () => {
    const [x, y] = await Promise.all([state(A), state(B)]);
    return x.players.some(p => p.id === sb.id && Number.isFinite(p.pos.x)) && y.players.some(p => p.id === sa.id && Number.isFinite(p.pos.x));
  });
  const seen0 = (await state(A)).players.find(p => p.id === sb.id).pos;
  const d = await walk(B, 'KeyA', 0.9);
  await sleep(900);
  const seen1 = (await state(A)).players.find(p => p.id === sb.id).pos;
  const dSeen = Math.hypot(seen1.x - seen0.x, seen1.z - seen0.z);
  assert(dSeen > 0.4, `glossy: A sees B move (${dSeen.toFixed(2)} m)`);
  await until('glossy: zombies spawn', async () => (await state(A)).zombieCount > 0, 40000, 400);
  await until('glossy: B redeploys', async () => (await pw(B.page, '(pw, a) => pw.redeploy(a)', 1)).ok, 20000, 600);
  const log0 = (await rows('hit_log')).length;
  await until('glossy: A hits B', async () => {
    const [x, y] = await Promise.all([state(A), state(B)]);
    if (!x.alive || !y.alive) return false;
    await pw(A.page, '(pw, a) => pw.aimAt(a, "body")', sb.id);
    await pw(A.page, 'pw => pw.fire()');
    return (await rows('hit_log')).slice(log0).some(r => hex(r.attacker) === hex(sa.id) && hex(r.victim) === hex(sb.id));
  }, 60000, 400);
  await shot(A.page, 'glossy-a');
  await shot(B.page, 'glossy-b');
  const fa = await fpsOf(A);
  const fb = await fpsOf(B);
  result.fps.glossy = { A: fa, B: fb };
  step('glossy map smoke (2 players): join, movement, zombies, hit', { walked: +d.toFixed(2), seen: +dSeen.toFixed(2), fps: result.fps.glossy });
  await A.browser.close();
  await B.browser.close();
}

async function main() {
  log(`e2e phase2 output: ${OUT}`);
  log(`rendering: ${glLabel()}; forge kit live mode: ${forgeLiveMode()}; fps floor ${FPS_FLOOR}`);
  await runProc('sync-maps', process.execPath, ['scripts/sync-maps.mjs'], { logFile: procLog });
  assert(existsSync(join(repoRoot, 'maps', MAP, 'nav.json')), 'horror nav grid present');
  PORT = await freePort();
  dataDir = mkdtempSync(join(tmpdir(), 'oh-e2e2-stdb-'));
  stdbChild = startLocal({ port: PORT, dataDir, logStream: createWriteStream(procLog, { flags: 'a' }) });
  await waitReady(PORT);
  await publishLocal({ port: PORT, db: DB, modulePath: join(repoRoot, 'server'), clear: true });
  const receiptKey = await configureForgeKey({ port: PORT, db: DB });
  step('module published to local SpacetimeDB', { port: PORT });
  const forgePort = await freePort();
  procs.push(startProc('forge', process.execPath, ['forge/src/main.ts'], { env: forgeEnv(forgePort, receiptKey), logFile: procLog }));
  const health = await (await waitHttp(`http://127.0.0.1:${forgePort}/api/forge/health`, 30000)).json();
  assert(health.generators.every(g => g.mode !== 'live') || process.env.E2E_LIVE_FORGE === '1', `forge fully mocked (${health.generators.map(g => `${g.id}:${g.mode}`).join(' ')})`);
  step('forge up, fully mocked', { generators: health.generators.map(g => `${g.id}:${g.mode}`) });
  const viteJs = join(repoRoot, 'client', 'node_modules', 'vite', 'bin', 'vite.js');
  await runProc('vite-build', process.execPath, [viteJs, 'build'], { cwd: join(repoRoot, 'client'), logFile: procLog });
  const clientPort = await freePort();
  procs.push(
    startProc('preview', process.execPath, [viteJs, 'preview', '--port', String(clientPort), '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], {
      cwd: join(repoRoot, 'client'),
      env: { FORGE_URL: `http://127.0.0.1:${forgePort}`, CLIENT_HOST: '127.0.0.1' },
      logFile: procLog,
    }),
  );
  await waitHttp(`http://127.0.0.1:${clientPort}/`, 30000);
  step('client built and served', { port: clientPort });
  const base = `http://127.0.0.1:${clientPort}/harness.html?e2e=1&stdb=ws://127.0.0.1:${PORT}&db=${DB}`;

  const players = [];
  for (const [i, name] of ['Alice', 'Bob', 'Cleo'].entries()) players.push(await openPlayer(base, MAP, name, i));
  await Promise.all(players.map(ready));
  const ss = await Promise.all(players.map(state));
  const ids = ss.map(s => s.id);
  assert(ss.every(s => s.mapId === MAP && s.mode === MODE), `all three on ${MAP} in ${MODE} mode (${ss.map(s => `${s.mapId}/${s.mode}`).join(', ')})`);
  const matches = await rows('match');
  const pls = await Promise.all(ids.map(playerRow));
  assert(new Set(pls.map(p => num(p.match_id ?? p.matchId))).size === 1, 'all three in one match');
  step('three browser contexts joined one match', { match: matches.map(m => `${m.key}#${m.id}`), players: players.map((p, i) => `${p.name}:${ids[i].slice(0, 8)}`) });
  for (const p of players) await pw(p.page, 'pw => pw.resetFrameStats()');

  await phaseMove(players);
  await phaseSprintJump(players[2], players[1]);
  await phaseZombies(players, ids);
  await killZombie(players[2], ids);
  await shot(players[2].page, 'zombie-kill');
  await killPlayer(players[0], players[1], ids);
  await shot(players[0].page, 'pvp-kill');
  await phaseScoreboard(players, ids);
  const forged = await phaseForge(players, ids);
  const dFps = await phaseLateJoiner(base, ids, forged);

  for (const p of players) result.fps[p.name] = await fpsOf(p);
  result.fps.Dana = dFps;
  for (const [k, v] of Object.entries(result.fps)) log(`fps [${glLabel()}] ${MAP} ${k}: avg ${v.fpsAvg} fps, p5 ${v.fpsP5} fps (avg frame ${v.avgMs} ms, p95 frame ${v.p95Ms} ms, ${v.samples} frames)`);
  for (const p of players) assert(result.fps[p.name].fpsAvg >= FPS_FLOOR, `${p.name} fps ${result.fps[p.name].fpsAvg} >= floor ${FPS_FLOOR}`);
  step('fps at or above the floor on every client', { floor: FPS_FLOOR, gl: glLabel() });
  await shot(players[0].page, 'final-a');
  for (const p of players) await p.browser.close();

  await glossySmoke(base);
  assert(result.consoleErrors.length === 0, `no console errors (${result.consoleErrors.length}): ${result.consoleErrors.slice(0, 5).join(' | ')}`);
  step('no console errors on any page', { warnings: [...new Set(result.consoleWarnings)].length });
  result.ok = true;
}

let code = 0;
try {
  await main();
} catch (e) {
  code = 1;
  result.failure = e instanceof Error ? e.stack || e.message : String(e);
  log(`FAILED: ${result.failure}`);
  for (const [i, b] of browsers.entries()) {
    if (!b.isConnected()) continue;
    for (const c of b.contexts()) for (const [j, p] of c.pages().entries()) await shot(p, `failure-${i}-${j}`).catch(() => undefined);
  }
} finally {
  result.durationS = +((Date.now() - t0) / 1000).toFixed(1);
  result.consoleWarnings = [...new Set(result.consoleWarnings)];
  await teardown();
  rmSync(videoTmp, { recursive: true, force: true });
  writeFileSync(join(OUT, 'e2e.json'), JSON.stringify(result, null, 2));
  log(result.ok ? `E2E PHASE2 PASSED in ${result.durationS}s` : `E2E PHASE2 FAILED in ${result.durationS}s`);
}
process.exit(code);
