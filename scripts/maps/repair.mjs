import { capsuleHits, clearance, groundAt, insideSolid } from './physics.mjs';
import { isStreetSpot } from './html-derive.mjs';
import { slug, yawToward } from './merge.mjs';
import { DUEL, PLAYER, freeFloor, lineOfSight, standCheck, yawTo } from './validate.mjs';
import { isReached, walkableRegion } from './walkable.mjs';

const r2 = v => Math.round(v * 100) / 100;
const r4 = v => Math.round(v * 10000) / 10000;
const fmt = p => `[${p.map(v => r2(v)).join(', ')}]`;
const PAD_HALF = 0.5;
const PAD_KEEP = PLAYER.radius + 0.2;

function inBox(p, b, pad = 0) {
  return p[0] >= b.min[0] - pad && p[0] <= b.max[0] + pad && p[1] >= b.min[1] - pad && p[1] <= b.max[1] + pad && p[2] >= b.min[2] - pad && p[2] <= b.max[2] + pad;
}

function padBox(c, g) {
  return { min: [r2(c[0] - PAD_HALF), r2(g), r2(c[2] - PAD_HALF)], max: [r2(c[0] + PAD_HALF), r2(g + 2), r2(c[2] + PAD_HALF)] };
}

function padCentre(t) {
  const f = t.from;
  return [(f.min[0] + f.max[0]) / 2, f.min[1], (f.min[2] + f.max[2]) / 2];
}

export function* spiral(center, maxR, step = 0.25) {
  yield center;
  for (let i = 1; i * step <= maxR + 1e-9; i++) {
    const r = i * step;
    const n = Math.max(8, Math.round((2 * Math.PI * r) / step));
    for (let k = 0; k < n; k++) {
      const a = (k * 2 * Math.PI) / n;
      yield [center[0] + Math.cos(a) * r, center[1], center[2] + Math.sin(a) * r];
    }
  }
}

export function snapToFloor(bvh, p, tol = 0.5) {
  const g = groundAt(bvh, p[0], p[1] + 0.3, p[2], 0.4);
  if (g === null || Math.abs(g - p[1]) > tol) return null;
  return [r2(p[0]), r2(g), r2(p[2])];
}

function standOk(bvh, p, ctx) {
  if (!standCheck(bvh, p).ok) return false;
  if (!inBox(p, ctx.manifest.bounds)) return false;
  if (p[1] - 2 < ctx.manifest.killZ) return false;
  for (const t of ctx.manifest.teleports) if (inBox(p, t.from, PAD_KEEP)) return false;
  return true;
}

function nudge(bvh, p, accept, maxR = 3) {
  const roomy = q => clearance(bvh, q[0], q[1], q[2], 1.2, PLAYER.step, PLAYER.height) >= PLAYER.radius + 0.6;
  for (const strict of [true, false]) {
    for (const c of spiral(p, maxR)) {
      const s = snapToFloor(bvh, c);
      if (s && accept(s) && (!strict || roomy(s))) return s;
    }
  }
  return null;
}

function inFront(a, c, reach = 4) {
  if (a.yaw === undefined) return false;
  const vx = c[0] - a.pos[0];
  const vz = c[2] - a.pos[2];
  const d = Math.hypot(vx, vz);
  if (d > reach || Math.abs(c[1] - a.pos[1]) > 1.5) return false;
  if (d < 1e-6) return true;
  return (vx * -Math.sin(a.yaw) + vz * -Math.cos(a.yaw)) / d > 0.25;
}

function padOk(bvh, c, ctx, avoid, skip) {
  const g = groundAt(bvh, c[0], c[1] + 0.3, c[2], 0.2);
  if (g === null || Math.abs(g - c[1]) > 0.3) return null;
  for (const [dx, dz] of [
    [-PAD_HALF, -PAD_HALF],
    [PAD_HALF, -PAD_HALF],
    [-PAD_HALF, PAD_HALF],
    [PAD_HALF, PAD_HALF],
  ]) {
    const gc = groundAt(bvh, c[0] + dx, g + 0.2, c[2] + dz, 0.2);
    if (gc === null || Math.abs(gc - g) > 0.15) return null;
  }
  if (capsuleHits(bvh, c[0], g, c[2], PLAYER.radius, PLAYER.height, PLAYER.step).hits > 0) return null;
  if (insideSolid(bvh, c[0], g + 1, c[2])) return null;
  if (clearance(bvh, c[0], g, c[2], 1.2, PLAYER.step, PLAYER.height) < PAD_HALF + PLAYER.radius + 0.1) return null;
  const box = padBox(c, g);
  if (!inBox(box.min, ctx.manifest.bounds) || !inBox(box.max, ctx.manifest.bounds)) return null;
  for (const a of avoid) if (inBox(a.pos, box, PAD_KEEP + 0.25) || inFront(a, c)) return null;
  for (const t of ctx.manifest.teleports) {
    if (t === skip) continue;
    const o = padCentre(t);
    if (Math.hypot(o[0] - c[0], o[2] - c[2]) < 2.5 && Math.abs(o[1] - g) < 1) return null;
  }
  return box;
}

function placePad(bvh, center, ctx, avoid, maxR = 4, skip = null) {
  const lim = maxR + 1;
  const local = walkableRegion(bvh, [center], { min: [center[0] - lim, 0, center[2] - lim], max: [center[0] + lim, 0, center[2] + lim] });
  for (const c of spiral(center, maxR)) {
    const cc = [Math.round(c[0] * 20) / 20, c[1], Math.round(c[2] * 20) / 20];
    if (!isReached(local, cc[0], cc[2])) continue;
    const box = padOk(bvh, cc, ctx, avoid, skip);
    if (box) return box;
  }
  return null;
}

export function duelProblems(bvh, occ, a, b) {
  const errs = [];
  const d = Math.hypot(a[0] - b[0], a[2] - b[2]);
  if (d < DUEL.minDist || d > DUEL.maxDist) errs.push(`${d.toFixed(2)} m apart`);
  if (Math.abs(a[1] - b[1]) > 0.3) errs.push('not on the same floor');
  for (const [i, p] of [
    [0, a],
    [1, b],
  ]) {
    const s = standCheck(bvh, p);
    if (!s.ok) errs.push(`spawn${i}: ${s.errs.join('; ')}`);
    const f = freeFloor(bvh, p, DUEL.freeRadius);
    if (!f.ok) errs.push(`spawn${i}: ${f.errs.join('; ')}`);
  }
  if (errs.length) return errs;
  for (const l of lineOfSight(bvh, occ, a, b)) {
    if (l.mesh) errs.push(`${l.label} blocked by collision at ${l.mesh}`);
    if (l.occluder) errs.push(`${l.label} blocked by an occluder`);
  }
  return errs;
}

function duelCandidates(bvh, ctx, center, radius, y0, others) {
  const out = [];
  const step = 0.5;
  const x0 = Math.ceil((center[0] - radius) / step) * step;
  const z0 = Math.ceil((center[2] - radius) / step) * step;
  for (let x = x0; x <= center[0] + radius + 1e-9; x += step) {
    for (let z = z0; z <= center[2] + radius + 1e-9; z += step) {
      if (Math.hypot(x - center[0], z - center[2]) > radius) continue;
      const p = snapToFloor(bvh, [r2(x), y0, r2(z)], 0.3);
      if (!p) continue;
      if (others.some(o => Math.hypot(o[0] - p[0], o[2] - p[2]) < 1 && Math.abs(o[1] - p[1]) < 1)) continue;
      if (!standOk(bvh, p, ctx)) continue;
      if (!freeFloor(bvh, p, DUEL.freeRadius).ok) continue;
      out.push(p);
    }
  }
  return out;
}

export function pickDuel(bvh, occ, ctx, a0, b0, centers, others) {
  const tried = [];
  for (const center of centers) {
    const cands = duelCandidates(bvh, ctx, center, 10, center[1], others);
    tried.push(`${cands.length} free spots around ${fmt(center)}`);
    const pairs = [];
    const lo = DUEL.minDist + 0.5;
    const hi = DUEL.maxDist - 0.5;
    for (let i = 0; i < cands.length; i++) {
      for (let j = i + 1; j < cands.length; j++) {
        const p = cands[i];
        const q = cands[j];
        const d = Math.hypot(p[0] - q[0], p[2] - q[2]);
        if (d < lo || d > hi || Math.abs(p[1] - q[1]) > 0.3) continue;
        const dist = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]);
        const c1 = dist(p, a0) + dist(q, b0);
        const c2 = dist(q, a0) + dist(p, b0);
        pairs.push(c1 <= c2 ? { a: p, b: q, cost: c1 } : { a: q, b: p, cost: c2 });
      }
    }
    pairs.sort((u, v) => u.cost - v.cost || u.a[0] - v.a[0] || u.a[2] - v.a[2] || u.b[0] - v.b[0] || u.b[2] - v.b[2]);
    for (const pr of pairs) if (duelProblems(bvh, occ, pr.a, pr.b).length === 0) return { a: pr.a, b: pr.b, tried };
  }
  return { a: null, b: null, tried };
}

export function repairLayout(input, bvh, occ, { addedSpawns = [], wantTeleports = [], rooms = [] } = {}) {
  const manifest = structuredClone(input);
  const ctx = { manifest };
  const changes = [];
  const errors = [];

  manifest.teleports.forEach((t, i) => {
    const c = padCentre(t);
    const g = groundAt(bvh, c[0], c[1] + 0.3, c[2], 0.2);
    const onFloor = g !== null && Math.abs(g - t.from.min[1]) <= 0.3 && capsuleHits(bvh, c[0], g, c[2], PLAYER.radius, PLAYER.height, PLAYER.step).hits === 0;
    if (onFloor) return;
    const box = placePad(bvh, c, ctx, manifest.spawns, 2.5, t);
    if (box) {
      changes.push(`teleports[${i}] (${t.id}): pad moved ${fmt(c)} -> ${fmt(padCentre({ from: box }))}`);
      t.from = box;
    } else errors.push(`teleports[${i}] (${t.id}): pad at ${fmt(c)} is not on free floor and no spot within 2.5 m works`);
  });
  manifest.teleports.forEach((t, i) => {
    if (standOk(bvh, t.to.pos, ctx)) return;
    const p = nudge(bvh, t.to.pos, q => standOk(bvh, q, ctx));
    if (p) {
      changes.push(`teleports[${i}] (${t.id}): destination nudged ${fmt(t.to.pos)} -> ${fmt(p)}`);
      t.to.pos = p;
    } else errors.push(`teleports[${i}] (${t.id}): destination ${fmt(t.to.pos)} is blocked and no spot within 3 m works`);
  });

  for (const spot of wantTeleports) {
    const interior = rooms.filter(r => !isStreetSpot(r) && Math.abs(r.pos[1] - spot.pos[1]) < 1);
    if (interior.length === 0) continue;
    const room = interior.reduce((best, r) => (Math.hypot(r.pos[0] - spot.pos[0], r.pos[2] - spot.pos[2]) < Math.hypot(best.pos[0] - spot.pos[0], best.pos[2] - spot.pos[2]) ? r : best));
    const accept = q => standOk(bvh, q, ctx);
    const toStreet = nudge(bvh, spot.pos, accept);
    const toRoom = nudge(bvh, room.pos, accept);
    if (!toStreet || !toRoom) {
      errors.push(`street teleport for "${spot.name}": no free landing spot near ${fmt(toStreet ? room.pos : spot.pos)}`);
      continue;
    }
    const landStreet = { pos: toStreet, yaw: yawToward(toStreet, spot.look) };
    const landRoom = { pos: toRoom, yaw: yawToward(toRoom, room.look) };
    const avoid = [...manifest.spawns, ...manifest.teleports.map(t => t.to), landStreet, landRoom];
    const inPad = placePad(bvh, toRoom, ctx, avoid, 6);
    const outPad = inPad && placePad(bvh, toStreet, ctx, avoid, 6);
    if (!inPad || !outPad) {
      errors.push(`street teleport for "${spot.name}": no free floor for a pad near ${fmt(inPad ? spot.pos : room.pos)}`);
      continue;
    }
    const a = slug(room.name);
    const b = slug(spot.name);
    const tIn = { id: `${a}-to-${b}`, from: inPad, to: landStreet };
    const tOut = { id: `${b}-to-${a}`, from: outPad, to: landRoom };
    manifest.teleports.push(tIn, tOut);
    changes.push(`teleports: added ${tIn.id} (pad ${fmt(padCentre(tIn))} -> ${fmt(toStreet)}) and ${tOut.id} (pad ${fmt(padCentre(tOut))} -> ${fmt(toRoom)})`);
  }

  const sp = manifest.spawns;
  if (sp.length >= 2) {
    const a0 = sp[0].pos;
    const b0 = sp[1].pos;
    const padClash = p => manifest.teleports.some(t => inBox(p, t.from, PAD_KEEP));
    const probs = duelProblems(bvh, occ, a0, b0);
    if (padClash(a0) || padClash(b0)) probs.push('inside a teleport pad');
    if (probs.length) {
      const centers = [[(a0[0] + b0[0]) / 2, a0[1], (a0[2] + b0[2]) / 2], ...sp.slice(2).map(s => s.pos)];
      const others = sp.slice(2).map(s => s.pos);
      const pick = pickDuel(bvh, occ, ctx, a0, b0, centers, others);
      if (!pick.a) {
        errors.push(`spawns 0/1 duel pair is invalid (${probs.join('; ')}) and no replacement pair exists (${pick.tried.join(', ')})`);
      } else {
        changes.push(`spawns 0/1: re-picked duel pair ${fmt(a0)} / ${fmt(b0)} -> ${fmt(pick.a)} / ${fmt(pick.b)} (was: ${probs.slice(0, 3).join('; ')})`);
        sp[0] = { ...sp[0], pos: pick.a };
        sp[1] = { ...sp[1], pos: pick.b };
      }
    }
    const ya = r4(yawTo(sp[0].pos, sp[1].pos));
    const yb = r4(yawTo(sp[1].pos, sp[0].pos));
    if (Math.abs(Math.atan2(Math.sin(sp[0].yaw - ya), Math.cos(sp[0].yaw - ya))) > DUEL.yawTolerance) {
      changes.push(`spawns[0]: yaw ${sp[0].yaw} -> ${ya} (face spawn 1)`);
      sp[0] = { ...sp[0], yaw: ya };
    }
    if (Math.abs(Math.atan2(Math.sin(sp[1].yaw - yb), Math.cos(sp[1].yaw - yb))) > DUEL.yawTolerance) {
      changes.push(`spawns[1]: yaw ${sp[1].yaw} -> ${yb} (face spawn 0)`);
      sp[1] = { ...sp[1], yaw: yb };
    }
  }

  const added = new Set(addedSpawns);
  const keep = [];
  for (let i = 0; i < sp.length; i++) {
    const s = sp[i];
    if (i < 2) {
      keep.push(s);
      continue;
    }
    const dup = keep.find(k => Math.hypot(k.pos[0] - s.pos[0], k.pos[2] - s.pos[2]) < 0.6 && Math.abs(k.pos[1] - s.pos[1]) < 1);
    if (!dup && standOk(bvh, s.pos, ctx)) {
      keep.push(s);
      continue;
    }
    const p = dup ? null : nudge(bvh, s.pos, q => standOk(bvh, q, ctx) && !keep.some(k => Math.hypot(k.pos[0] - q[0], k.pos[2] - q[2]) < 0.6));
    if (p) {
      changes.push(`spawns[${i}]: nudged ${fmt(s.pos)} -> ${fmt(p)} (${standCheck(bvh, s.pos).errs[0] ?? 'inside a teleport pad or out of bounds'})`);
      keep.push({ ...s, pos: p });
    } else if (added.has(i) || sp.length - (i - keep.length) > 8) {
      changes.push(`spawns[${i}]: dropped ${fmt(s.pos)} (${dup ? 'duplicate' : 'no free floor within 3 m'})`);
    } else {
      errors.push(`spawns[${i}] at ${fmt(s.pos)} is blocked and no free floor exists within 3 m`);
      keep.push(s);
    }
  }
  manifest.spawns = keep;
  if (keep.length < 8) errors.push(`only ${keep.length} valid spawns (need 8)`);
  return { manifest, changes, errors };
}
