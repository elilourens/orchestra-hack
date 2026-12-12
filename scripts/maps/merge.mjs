import { isStreetSpot } from './html-derive.mjs';

export const SPOT_MATCH_RADIUS = 2;

const r2 = v => Math.round(v * 100) / 100;
const r4 = v => Math.round(v * 10000) / 10000;

export function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function yawToward(pos, look) {
  return r4(Math.atan2(-(look[0] - pos[0]), -(look[2] - pos[2])));
}

export function slug(s) {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function mergeSet(existing, derived, baseline) {
  const ex = existing ?? [];
  const d = derived ?? [];
  const b = baseline ?? [];
  const removed = new Set(b.filter(x => !d.includes(x)));
  const added = d.filter(x => !b.includes(x));
  const out = ex.filter(x => !removed.has(x));
  for (const x of added) if (!out.includes(x)) out.push(x);
  return out;
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const unescapeRe = s => s.replace(/\\(.)/g, '$1');

export function parseExcludePattern(pattern) {
  if (pattern === undefined || pattern === '') return { exact: [], prefix: [], canonical: true };
  const exact = [];
  const prefix = [];
  const parts = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      cur += ch + (pattern[i + 1] ?? '');
      i++;
      continue;
    }
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === '|' && depth === 0) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  parts.push(cur);
  for (const p of parts) {
    const m = /^\^\(((?:[^()\\]|\\.)*)\)(\$?)$/.exec(p) ?? /^\^((?:[^()|\\$]|\\.)+)(\$?)$/.exec(p);
    if (!m) return { exact: [], prefix: [], canonical: false };
    const raw = splitAlts(m[1]);
    if (raw.some(a => /[\\^$.*+?()[\]{}|]/.test(a.replace(/\\./g, '')))) return { exact: [], prefix: [], canonical: false };
    (m[2] ? exact : prefix).push(...raw.map(unescapeRe));
  }
  return { exact, prefix, canonical: true };
}

function splitAlts(s) {
  const out = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\') {
      cur += s[i] + (s[i + 1] ?? '');
      i++;
    } else if (s[i] === '|') {
      out.push(cur);
      cur = '';
    } else cur += s[i];
  }
  out.push(cur);
  return out.filter(Boolean);
}

export function buildExcludePattern(exact, prefix) {
  const parts = [];
  if (exact.length) parts.push(`^(${exact.map(escapeRe).join('|')})$`);
  if (prefix.length) parts.push(`^(${prefix.map(escapeRe).join('|')})`);
  return parts.join('|') || undefined;
}

function flattenLeaves(obj, prefix = '') {
  const out = [];
  for (const [k, v] of Object.entries(obj ?? {})) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0 && k !== 'roomKeys') out.push(...flattenLeaves(v, path));
    else out.push([path, v]);
  }
  return out;
}

function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) {
    if (!o[k] || typeof o[k] !== 'object') o[k] = {};
    o = o[k];
  }
  o[keys[keys.length - 1]] = value;
}

export function unionBox(a, b) {
  if (!a) return b && { min: [...b.min], max: [...b.max] };
  if (!b) return { min: [...a.min], max: [...a.max] };
  return { min: a.min.map((v, i) => Math.min(v, b.min[i])), max: a.max.map((v, i) => Math.max(v, b.max[i])) };
}

export function spotSpawn(spot) {
  return { pos: spot.pos.map(r2), yaw: yawToward(spot.pos, spot.look), team: 'ffa' };
}

function near(a, b, radius = SPOT_MATCH_RADIUS) {
  return Math.hypot(a[0] - b[0], a[2] - b[2]) <= radius && Math.abs(a[1] - b[1]) <= 0.6;
}

export const FALLBACK = {
  lighting: {
    exposure: 1,
    toneMapping: 'agx',
    ambient: { sky: '#ffffff', ground: '#444444', intensity: 1 },
    envIntensity: 1,
    background: '#101010',
  },
  fog: { type: 'none', color: '#000000', density: 0, near: 1, far: 100 },
  post: { bloom: false, bloomStrength: 0.4, bloomRadius: 0.5, bloomThreshold: 0.9, grade: 'none', vignette: 0, grain: 0, saturation: 1, contrast: 1 },
  camera: { near: 0.05, far: 400, fov: 75 },
  killZ: -4,
};

export function mergeManifest(existing, derived, baseline, { id } = {}) {
  const changes = [];
  const notes = [];
  const isNew = !existing;
  const ex = existing ? structuredClone(existing) : {};
  const base = baseline ?? null;
  const out = {};
  out.id = ex.id ?? id;
  out.name = ex.name ?? derived.name ?? id;
  out.glb = ex.glb ?? 'map.glb';

  const spawns = (ex.spawns ?? []).map(s => ({ pos: [...s.pos], yaw: s.yaw, team: s.team ?? 'ffa' }));
  const added = [];
  const spots = derived.rooms ?? [];
  const baseSpots = base?.rooms ?? null;
  for (const spot of spots) {
    if (baseSpots) {
      const prev = baseSpots.find(b => b.name === spot.name);
      if (prev && deepEqual(prev.pos, spot.pos) && deepEqual(prev.look, spot.look)) continue;
      if (prev) {
        const idx = spawns.findIndex(s => near(s.pos, prev.pos, 0.75));
        if (idx >= 2) {
          const next = spotSpawn(spot);
          changes.push(`spawns[${idx}]: followed moved spot "${spot.name}" [${spawns[idx].pos.join(', ')}] -> [${next.pos.join(', ')}]`);
          spawns[idx] = next;
          continue;
        }
      }
    } else if (!isNew && !isStreetSpot(spot)) continue;
    if (spawns.some(s => near(s.pos, spot.pos))) continue;
    const s = spotSpawn(spot);
    spawns.push(s);
    added.push(spawns.length - 1);
    if (!isNew) changes.push(`spawns[${spawns.length - 1}]: added from ${isStreetSpot(spot) ? 'street ' : ''}spot "${spot.name}" at [${s.pos.join(', ')}]`);
  }
  if (baseSpots) {
    for (const prev of baseSpots) {
      if (spots.some(s => s.name === prev.name)) continue;
      const idx = spawns.findIndex((s, i) => i >= 2 && near(s.pos, prev.pos, 0.3));
      if (idx >= 0 && spawns.length > 8) {
        changes.push(`spawns[${idx}]: removed with spot "${prev.name}" that left the publish`);
        spawns.splice(idx, 1);
      }
    }
  }
  out.spawns = spawns;

  const exC = ex.collision ?? { source: 'render', excludePrefixes: [], hideColliders: true };
  const dC = derived.collision ?? {};
  const bC = base?.collision ?? null;
  const collision = { ...exC };
  collision.source = exC.source ?? 'render';
  const prefixes = mergeSet(exC.excludePrefixes ?? [], dC.rooms ?? [], bC?.rooms ?? []);
  if (!deepEqual(prefixes, exC.excludePrefixes ?? [])) changes.push(`collision.excludePrefixes: [${(exC.excludePrefixes ?? []).join(', ')}] -> [${prefixes.join(', ')}]`);
  collision.excludePrefixes = prefixes;
  const parsed = parseExcludePattern(exC.excludePattern);
  if (parsed.canonical) {
    const exact = mergeSet(parsed.exact, dC.mkExact ?? [], bC?.mkExact ?? []);
    const prefix = mergeSet(parsed.prefix, dC.mkPrefix ?? [], bC?.mkPrefix ?? []);
    const next = buildExcludePattern(exact, prefix);
    if (next !== exC.excludePattern) changes.push(`collision.excludePattern: ${exC.excludePattern ?? '(none)'} -> ${next ?? '(none)'}`);
    if (next === undefined) delete collision.excludePattern;
    else collision.excludePattern = next;
  } else {
    const addExact = (dC.mkExact ?? []).filter(x => !(bC?.mkExact ?? []).includes(x));
    const addPrefix = (dC.mkPrefix ?? []).filter(x => !(bC?.mkPrefix ?? []).includes(x));
    const extra = buildExcludePattern(addExact, addPrefix);
    const probe = new RegExp(exC.excludePattern);
    const missing = [...addExact.filter(x => !probe.test(x)), ...addPrefix.filter(x => !probe.test(x))];
    if (extra && missing.length) {
      collision.excludePattern = `${exC.excludePattern}|${extra}`;
      changes.push(`collision.excludePattern: appended ${extra}`);
    }
  }
  if (collision.colliderFlag === undefined && dC.colliderFlag) {
    collision.colliderFlag = dC.colliderFlag;
    changes.push(`collision.colliderFlag: ${dC.colliderFlag}`);
  }
  if (collision.hideColliders === undefined) collision.hideColliders = true;
  out.collision = collision;

  out.teleports = (ex.teleports ?? []).map(t => structuredClone(t));

  for (const section of ['lighting', 'fog', 'post']) {
    const target = structuredClone(ex[section] ?? FALLBACK[section]);
    const dSec = derived.fields?.[section] ?? {};
    const bSec = base?.fields?.[section] ?? null;
    for (const [path, value] of flattenLeaves(dSec)) {
      const cur = getPath(target, path);
      const prev = bSec ? getPath(bSec, path) : undefined;
      const full = `${section}.${path}`;
      if (isNew || cur === undefined) {
        if (!deepEqual(cur, value)) {
          setPath(target, path, structuredClone(value));
          if (!isNew) changes.push(`${full}: added ${JSON.stringify(value)} from the publish`);
        }
      } else if (bSec && !deepEqual(prev, value)) {
        if (!deepEqual(cur, value)) changes.push(`${full}: ported publish change ${JSON.stringify(prev)} -> ${JSON.stringify(value)} (was ${JSON.stringify(cur)})`);
        setPath(target, path, structuredClone(value));
      } else if (!deepEqual(cur, value)) notes.push(`${full}: kept ${JSON.stringify(cur)} (publish has ${JSON.stringify(value)})`);
    }
    out[section] = target;
  }

  const bounds = derived.bounds ? { min: [...derived.bounds.min], max: [...derived.bounds.max] } : null;
  let nextBounds;
  if (!ex.bounds) nextBounds = bounds;
  else if (base?.bounds && bounds && deepEqual(base.bounds, bounds)) nextBounds = structuredClone(ex.bounds);
  else nextBounds = unionBox(ex.bounds, bounds);
  for (const s of out.spawns) nextBounds = unionBox(nextBounds, { min: s.pos.map((v, i) => v - (i === 1 ? 1 : 0.5)), max: s.pos.map((v, i) => v + (i === 1 ? 2 : 0.5)) });
  nextBounds = { min: nextBounds.min.map(v => Math.floor(v * 2) / 2), max: nextBounds.max.map(v => Math.ceil(v * 2) / 2) };
  if (ex.bounds && !deepEqual(nextBounds, ex.bounds)) changes.push(`bounds: [${ex.bounds.min.join(', ')}]..[${ex.bounds.max.join(', ')}] -> [${nextBounds.min.join(', ')}]..[${nextBounds.max.join(', ')}]`);
  out.bounds = nextBounds;
  out.killZ = ex.killZ ?? FALLBACK.killZ;
  out.occluders = ex.occluders ?? [];
  out.dressing = ex.dressing ?? [];
  const hide = mergeSet(ex.hidePrefixes ?? [], derived.hidePrefixes ?? [], base?.hidePrefixes ?? []);
  if (!deepEqual(hide, ex.hidePrefixes ?? []) && !isNew) changes.push(`hidePrefixes: [${(ex.hidePrefixes ?? []).join(', ')}] -> [${hide.join(', ')}]`);
  out.hidePrefixes = hide;

  const camTarget = structuredClone(ex.camera ?? FALLBACK.camera);
  const dCam = derived.fields?.camera ?? {};
  const bCam = base?.fields?.camera ?? null;
  for (const [k, v] of Object.entries(dCam)) {
    if (isNew || camTarget[k] === undefined) camTarget[k] = v;
    else if (bCam && bCam[k] !== v) {
      if (camTarget[k] !== v) changes.push(`camera.${k}: ported publish change ${bCam[k]} -> ${v} (was ${camTarget[k]})`);
      camTarget[k] = v;
    } else if (camTarget[k] !== v) notes.push(`camera.${k}: kept ${camTarget[k]} (publish has ${v})`);
  }
  out.camera = camTarget;

  for (const k of Object.keys(ex)) if (!(k in out)) out[k] = ex[k];
  const ordered = {};
  const order = existing ? Object.keys(existing) : [];
  for (const k of order) if (k in out) ordered[k] = out[k];
  for (const k of Object.keys(out)) if (!(k in ordered)) ordered[k] = out[k];

  const wantTeleports = [];
  const baseKeyed = new Set((base?.rooms ?? []).filter(r => r.key !== undefined).map(r => r.name));
  for (const spot of spots) {
    if (spot.key === undefined || !isStreetSpot(spot)) continue;
    if (base && baseKeyed.has(spot.name)) continue;
    const landed = ordered.teleports.some(t => near(t.to.pos, spot.pos, 1.5));
    if (!landed) wantTeleports.push(spot);
  }
  return { manifest: ordered, changes, notes, addedSpawns: added, wantTeleports };
}
