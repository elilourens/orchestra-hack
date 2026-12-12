#!/usr/bin/env node
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ARCHETYPES,
  BALANCE_TABLE,
  EYE_STAND,
  MAX_HP,
  SIM_RANGES,
  STARTER_RAW,
  STARTER_WEAPONS,
  TTK_FLOOR,
  WEAPON_CLASSES,
  ZOMBIE_TIERS,
  aimDirection,
  clampWeapon,
  envelopeIssues,
  hitDamage,
  hitPlayer,
  presetWeapon,
  reachOf,
  spreadDirectionAt,
  timeForShots,
  travelTime,
  ttkAt,
  weaponHandling,
  weaponMetrics,
} from '../shared/src/index.ts';
import { classifyPrompt, deriveStats } from '../forge/src/classify.ts';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const argVal = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
};
const SEED = Number(argVal('--seed', process.env.BALANCE_SEED ?? '1337')) >>> 0;
const RANDOM_COUNT = Number(argVal('--count', process.env.BALANCE_COUNT ?? '3000'));
const NAMED_TRIALS = 200;
const RANDOM_TRIALS = 24;
const MAX_SHOTS = 400;
const OUT = process.env.BALANCE_OUT || join(process.env.E2E_OUT || join(homedir(), 'orchestra-hack-e2e'), 'balance');
const ACCURACY = [
  { id: 'perfect', hit: 1 },
  { id: 'acc60', hit: 0.6 },
  { id: 'acc35', hit: 0.35 },
];
const MEDIAN_FACTOR = 2.5;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const origin = { x: 0, y: EYE_STAND, z: 0 };
const base = { x: 0, y: 0, z: 0 };
const dir = { x: 0, y: 0, z: 0 };

function shotDamage(w, dist, rand, aimed, reach) {
  if (!aimed || dist > reach) return 0;
  aimDirection(dist, 'body', base);
  let sum = 0;
  for (let p = 0; p < w.pellets; p++) {
    if (w.spreadDeg > 0) spreadDirectionAt(base, w.spreadDeg, rand(), rand(), dir);
    else Object.assign(dir, base);
    const h = hitPlayer(origin, dir, reach, 0, 0, -dist, false);
    if (h) sum += hitDamage(w, dist, h.zone);
  }
  return sum;
}

function trialTtk(w, dist, hp, acc, rand) {
  const reach = reachOf(w);
  let dealt = 0;
  for (let n = 1; n <= MAX_SHOTS; n++) {
    dealt += shotDamage(w, dist, rand, rand() < acc, reach);
    if (dealt >= hp - 1e-9) return timeForShots(w, n) + travelTime(w, dist);
  }
  return Infinity;
}

function quantile(sorted, q) {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))];
}

function simulate(w, trials, rand) {
  const out = {};
  for (const m of ACCURACY) {
    out[m.id] = {};
    for (const dist of SIM_RANGES) {
      const xs = [];
      for (let i = 0; i < trials; i++) xs.push(trialTtk(w, dist, MAX_HP, m.hit, rand));
      xs.sort((a, b) => a - b);
      out[m.id][dist] = { p10: quantile(xs, 0.1), p50: quantile(xs, 0.5), p90: quantile(xs, 0.9) };
    }
  }
  return out;
}

const PROMPT_PARTS = {
  adj: ['rusty', 'haunted', 'frost', 'brass', 'plasma', 'bone', 'golden', 'toxic', 'scrap', 'steampunk', 'cursed', 'neon', 'gothic', 'blood-soaked', 'clockwork', 'corgi'],
  noun: ['revolver', 'pistol', 'smg', 'uzi', 'rifle', 'carbine', 'minigun', 'gatling', 'shotgun', 'blunderbuss', 'sniper', 'railgun', 'crossbow', 'bow', 'harpoon gun', 'launcher', 'mortar', 'staff', 'wand', 'cannon', 'blaster', 'nailgun', 'flare gun'],
  extra: ['', 'with a skull grip', 'that fires bolts', 'with a drum magazine', 'covered in ice', 'with glowing runes', 'made of bones', 'rapid fire', 'single shot'],
};

function randomPrompt(rand) {
  const pick = a => a[Math.floor(rand() * a.length)];
  return `${pick(PROMPT_PARTS.adj)} ${pick(PROMPT_PARTS.noun)} ${pick(PROMPT_PARTS.extra)}`.trim();
}

const NAMES = ['Rusty Thing', 'Night Howler', 'Plasma Minigun', 'Bone Crossbow', 'Ice Staff', 'Gatling Pea', 'Harpoon Gun', 'Ray Orb', 'Hand Cannon', 'Laser Rifle', 'Spear Thrower', 'Grave Digger', 'Biscuit Blaster'];

function randomRaw(rand) {
  const r = rand;
  return {
    name: NAMES[Math.floor(r() * NAMES.length)],
    weaponClass: WEAPON_CLASSES[Math.floor(r() * WEAPON_CLASSES.length)],
    fireMode: r() < 0.5 ? 'hitscan' : 'projectile',
    auto: r() < 0.5,
    damage: r() * 160 - 5,
    pellets: r() < 0.7 ? 1 : r() * 14,
    headMult: r() * 3,
    rpm: r() * 1500,
    magSize: r() * 150,
    reloadMs: r() * 5000,
    range: r() * 260,
    falloffStart: r() * 220,
    falloffMin: r() * 1.2,
    spreadDeg: r() * 14,
    projectileSpeed: r() * 160,
    splashRadius: r() * 6,
    moveMult: 0.6 + r() * 0.7,
  };
}

function forgeLibrary() {
  const dir = join(root, 'forge', 'starter', 'weapons');
  const out = [];
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith('.json')) continue;
    const meta = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    out.push({ key: `forge:${meta.slug}`, source: 'forge-starter', raw: meta.stats ?? {} });
  }
  return out;
}

function namedWeapons() {
  const out = [];
  for (const cls of WEAPON_CLASSES) out.push({ key: `preset:${cls}`, source: 'preset', raw: presetWeapon(cls), stats: presetWeapon(cls) });
  for (const s of STARTER_WEAPONS) out.push({ key: `starter:${s.key}`, source: 'starter', raw: STARTER_RAW.find(r => r.key === s.key)?.raw ?? s.stats, stats: s.stats });
  for (const f of forgeLibrary()) out.push({ ...f, stats: clampWeapon(f.raw) });
  return out;
}

function deltas(raw, stats) {
  const d = {};
  for (const [k, v] of Object.entries(raw ?? {})) {
    const o = stats[k];
    if (typeof v === 'number' && typeof o === 'number' && Math.abs(v - o) > 1e-9) d[k] = [Math.round(v * 1000) / 1000, o];
  }
  return d;
}

function fmtT(t) {
  if (!Number.isFinite(t)) return '  inf';
  return t.toFixed(2).padStart(5);
}

function pad(s, n) {
  s = String(s);
  return s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length);
}

function floorsFor(w, metrics) {
  const out = [];
  if (w.damage * w.pellets >= MAX_HP) out.push('one-shot body');
  for (const r of metrics.ranges) if (r.ttk < TTK_FLOOR) out.push(`ttk ${r.ttk.toFixed(3)} s at ${r.dist} m`);
  return out;
}

function main() {
  const t0 = Date.now();
  const rand = mulberry32(SEED);
  const named = namedWeapons();
  const randoms = [];
  for (let i = 0; i < RANDOM_COUNT; i++) {
    if (i % 2 === 0) {
      const raw = randomRaw(rand);
      randoms.push({ key: `fuzz:${i}`, source: 'fuzz', raw, stats: clampWeapon(raw) });
    } else {
      const prompt = randomPrompt(rand);
      const traits = classifyPrompt(prompt);
      const over = {};
      if (rand() < 0.6) {
        over.damage = rand() * 140;
        over.rpm = rand() * 1400;
        over.magSize = rand() * 120;
        over.spreadDeg = rand() * 10;
      }
      const stats = deriveStats(prompt, traits, over);
      randoms.push({ key: `forge:${i}`, source: 'forge-derive', prompt, raw: over, stats });
    }
  }
  const all = [...named, ...randoms];
  const records = [];
  for (const e of all) {
    const w = e.stats;
    const isNamed = e.source !== 'fuzz' && e.source !== 'forge-derive';
    const metrics = weaponMetrics(w);
    const issues = envelopeIssues(w);
    const sim = simulate(w, isNamed ? NAMED_TRIALS : RANDOM_TRIALS, rand);
    const idempotent = JSON.stringify(clampWeapon(w)) === JSON.stringify(w);
    records.push({
      key: e.key,
      source: e.source,
      prompt: e.prompt,
      name: w.name,
      weaponClass: w.weaponClass,
      archetype: metrics.archetype,
      stats: w,
      handling: weaponHandling(w),
      deltas: isNamed ? deltas(e.raw, w) : undefined,
      metrics,
      sim,
      issues,
      floors: floorsFor(w, metrics),
      idempotent,
      refTtk: ttkAt(w, BALANCE_TABLE[metrics.archetype].envelope.refRange),
    });
  }
  const byArch = {};
  for (const a of ARCHETYPES) {
    const xs = records.filter(r => r.archetype === a).map(r => r.refTtk).filter(Number.isFinite).sort((x, y) => x - y);
    const env = BALANCE_TABLE[a].envelope;
    byArch[a] = { count: xs.length, refRange: env.refRange, envelope: [env.ttkMin, env.ttkMax], median: quantile(xs, 0.5), min: xs[0] ?? NaN, max: xs[xs.length - 1] ?? NaN, outliers: 0 };
  }
  const outliers = [];
  for (const r of records) {
    const s = byArch[r.archetype];
    const reasons = [];
    for (const i of r.issues) reasons.push(`${i.code} ${Number.isFinite(i.value) ? i.value.toFixed(2) : 'inf'} vs ${i.limit} at ${i.dist} m`);
    for (const f of r.floors) reasons.push(`floor: ${f}`);
    if (!r.idempotent) reasons.push('clamp not idempotent');
    if (Number.isFinite(s.median) && (r.refTtk > s.median * MEDIAN_FACTOR || r.refTtk < s.median / MEDIAN_FACTOR)) reasons.push(`ttk ${r.refTtk.toFixed(2)} outside median ${s.median.toFixed(2)} x/÷ ${MEDIAN_FACTOR}`);
    if (reasons.length) {
      s.outliers++;
      outliers.push({ key: r.key, name: r.name, archetype: r.archetype, reasons });
    }
  }

  const lines = [];
  lines.push(`balance sim: seed ${SEED}, ${named.length} named weapons, ${randoms.length} randomized forged weapons, ranges ${SIM_RANGES.join('/')} m, accuracy perfect/60%/35%`);
  lines.push('');
  lines.push(`${pad('weapon', 26)} ${pad('arch', 8)} ${pad('dmg', 8)} ${pad('rpm', 5)} ${pad('stk10', 5)} ${'ttk10 p/60/35'.padEnd(19)} ${'ttk25 p/60/35'.padEnd(19)} ${'ttk50 p/60/35'.padEnd(19)} ${pad('dps', 5)} ${pad('w20', 5)}`);
  for (const r of records.filter(x => x.source !== 'fuzz' && x.source !== 'forge-derive')) {
    const w = r.stats;
    const at = d => `${fmtT(r.sim.perfect[d].p50)} ${fmtT(r.sim.acc60[d].p50)} ${fmtT(r.sim.acc35[d].p50)}`;
    const m10 = r.metrics.ranges.find(x => x.dist === 10);
    const dmg = w.pellets > 1 ? `${w.damage}x${w.pellets}` : `${w.damage}`;
    lines.push(`${pad(r.key.replace(/^(starter|preset|forge):/, ''), 26)} ${pad(r.archetype, 8)} ${pad(dmg, 8)} ${pad(w.rpm, 5)} ${pad(m10.shotsToKill, 5)} ${at(10)} ${at(25)} ${at(50)} ${pad(r.metrics.sustainedDps.toFixed(0), 5)} ${fmtT(m10.zombies.wave20)}`);
  }
  lines.push('');
  lines.push(`${pad('archetype', 10)} ${pad('n', 5)} ${pad('ref m', 5)} ${pad('envelope s', 12)} ${pad('median', 7)} ${pad('min', 6)} ${pad('max', 6)} outliers`);
  for (const [a, s] of Object.entries(byArch)) {
    lines.push(`${pad(a, 10)} ${pad(s.count, 5)} ${pad(s.refRange, 5)} ${pad(`${s.envelope[0]}-${s.envelope[1]}`, 12)} ${pad(fmtT(s.median), 7)} ${pad(fmtT(s.min), 6)} ${pad(fmtT(s.max), 6)} ${s.outliers}`);
  }
  lines.push('');
  lines.push(`zombie tiers from waveSpec (hp): ${ZOMBIE_TIERS.map(z => `${z.id} ${z.hp}`).join(', ')}`);
  const changedNamed = records.filter(r => r.deltas && Object.keys(r.deltas).length && r.source === 'starter');
  for (const r of changedNamed) lines.push(`starter delta ${r.key}: ${Object.entries(r.deltas).map(([k, [a, b]]) => `${k} ${a}->${b}`).join(', ')}`);
  lines.push('');
  if (outliers.length) {
    lines.push(`FAIL: ${outliers.length} outlier(s)`);
    for (const o of outliers.slice(0, 25)) lines.push(`  ${o.key} ${o.name} [${o.archetype}]: ${o.reasons.join('; ')}`);
  } else {
    lines.push(`PASS: no outliers across ${records.length} weapons (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  }
  const text = lines.join('\n');
  console.log(text);

  mkdirSync(OUT, { recursive: true });
  const summary = { ok: outliers.length === 0, seed: SEED, ranges: SIM_RANGES, accuracy: ACCURACY, zombieTiers: ZOMBIE_TIERS, named: named.length, randomized: randoms.length, archetypes: byArch, outliers, table: Object.fromEntries(ARCHETYPES.map(a => [a, BALANCE_TABLE[a]])) };
  const write = (name, data) => {
    const p = join(OUT, name);
    writeFileSync(`${p}.tmp`, data);
    renameSync(`${p}.tmp`, p);
  };
  write('balance-sim.json', JSON.stringify({ ...summary, weapons: records }, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v), 1));
  write('summary.json', JSON.stringify(summary, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v), 2));
  write('table.txt', text + '\n');
  console.log(`wrote ${join(OUT, 'balance-sim.json')}`);
  process.exitCode = outliers.length ? 1 : 0;
}

main();
