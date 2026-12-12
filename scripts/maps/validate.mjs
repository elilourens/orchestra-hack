import { groundAt, capsuleHits, clearance, insideSolid, rayBlocked, occludersBlock } from './physics.mjs';

export const PLAYER = { radius: 0.3, height: 1.8, eye: 1.62, chest: 1.1, head: 1.6, step: 0.42 };
export const DUEL = { minDist: 7, maxDist: 12, freeRadius: 1.5, yawTolerance: 0.02, occluderShrink: 0.12 };

export function yawTo(from, to) {
  return Math.atan2(-(to[0] - from[0]), -(to[2] - from[2]));
}

function angleDiff(a, b) {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
}

const fmt = p => `[${p.map(v => v.toFixed(2)).join(', ')}]`;

function insideBox(p, b, pad = 0) {
  return p[0] >= b.min[0] - pad && p[0] <= b.max[0] + pad && p[1] >= b.min[1] - pad && p[1] <= b.max[1] + pad && p[2] >= b.min[2] - pad && p[2] <= b.max[2] + pad;
}

export function standCheck(bvh, pos) {
  const errs = [];
  const g = groundAt(bvh, pos[0], pos[1], pos[2], 0.4);
  if (g === null || g < pos[1] - 0.5) errs.push(`no ground within 0.5 m below ${fmt(pos)}`);
  else if (g > pos[1] + 0.05) errs.push(`feet ${fmt(pos)} are ${(g - pos[1]).toFixed(2)} m below a surface (inside geometry)`);
  const y = g ?? pos[1];
  const c = capsuleHits(bvh, pos[0], y, pos[2], PLAYER.radius, PLAYER.height, PLAYER.step);
  if (c.hits > 0) errs.push(`capsule r=${PLAYER.radius} h=${PLAYER.height} at ${fmt(pos)} intersects ${c.hits} triangle(s)`);
  const solid = insideSolid(bvh, pos[0], y + 1, pos[2]);
  if (solid) errs.push(`${fmt(pos)} is inside the closed collider "${solid}"`);
  return { ok: errs.length === 0, errs, ground: g };
}

export function freeFloor(bvh, pos, radius) {
  const errs = [];
  const clr = clearance(bvh, pos[0], pos[1], pos[2], radius + PLAYER.radius + 0.2, PLAYER.step, PLAYER.height);
  if (clr < radius + PLAYER.radius - 1e-3) errs.push(`only ${(clr - PLAYER.radius).toFixed(2)} m of free floor around ${fmt(pos)} (need ${radius})`);
  for (let a = 0; a < 16; a++) {
    for (const r of [0.5, 1.0, radius]) {
      const x = pos[0] + Math.cos((a * Math.PI) / 8) * r;
      const z = pos[2] + Math.sin((a * Math.PI) / 8) * r;
      const g = groundAt(bvh, x, pos[1] + 0.2, z, 0.2);
      if (g === null || Math.abs(g - pos[1]) > 0.1) {
        errs.push(`floor is not level ${r} m from ${fmt(pos)} (${g === null ? 'no ground' : g.toFixed(2)})`);
        return { ok: false, errs, clearance: clr };
      }
    }
  }
  return { ok: errs.length === 0, errs, clearance: clr };
}

export function lineOfSight(bvh, occluders, a, b) {
  const lines = [];
  for (const [from, to, label] of [
    [a, b, 'A->B'],
    [b, a, 'B->A'],
  ]) {
    for (const [h, part] of [
      [PLAYER.chest, 'chest'],
      [PLAYER.head, 'head'],
    ]) {
      const s = [from[0], from[1] + PLAYER.eye, from[2]];
      const t = [to[0], to[1] + h, to[2]];
      const hit = rayBlocked(bvh, s, t);
      const occ = occludersBlock(occluders, s, t, 0);
      lines.push({ label: `${label} eye->${part}`, mesh: hit ? fmt([hit.point.x, hit.point.y, hit.point.z]) : null, occluder: occ ? JSON.stringify(occ) : null });
    }
  }
  return lines;
}

export function validateLayout(manifest, bvh, occluders) {
  const errors = [];
  const notes = [];
  const spawns = manifest.spawns;
  if (spawns.length < 8) errors.push(`need at least 8 spawns, have ${spawns.length}`);
  spawns.forEach((s, i) => {
    const r = standCheck(bvh, s.pos);
    for (const e of r.errs) errors.push(`spawns[${i}]: ${e}`);
    if (!insideBox(s.pos, manifest.bounds)) errors.push(`spawns[${i}]: outside bounds`);
    if (s.pos[1] - 2 < manifest.killZ) errors.push(`spawns[${i}]: less than 2 m above killZ`);
  });
  if (spawns.length >= 2) {
    const [a, b] = spawns;
    const d = Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[2]);
    notes.push(`spawn0 ${fmt(a.pos)} yaw ${a.yaw.toFixed(3)} / spawn1 ${fmt(b.pos)} yaw ${b.yaw.toFixed(3)} / distance ${d.toFixed(2)} m`);
    if (d < DUEL.minDist || d > DUEL.maxDist) errors.push(`spawns 0/1 are ${d.toFixed(2)} m apart (need ${DUEL.minDist}-${DUEL.maxDist})`);
    if (Math.abs(a.pos[1] - b.pos[1]) > 0.3) errors.push('spawns 0/1 are not on the same floor');
    if (angleDiff(a.yaw, yawTo(a.pos, b.pos)) > DUEL.yawTolerance) errors.push(`spawn0 yaw should be ${yawTo(a.pos, b.pos).toFixed(4)}`);
    if (angleDiff(b.yaw, yawTo(b.pos, a.pos)) > DUEL.yawTolerance) errors.push(`spawn1 yaw should be ${yawTo(b.pos, a.pos).toFixed(4)}`);
    for (const [i, s] of [
      [0, a],
      [1, b],
    ]) {
      const f = freeFloor(bvh, s.pos, DUEL.freeRadius);
      for (const e of f.errs) errors.push(`spawns[${i}]: ${e}`);
      notes.push(`spawn${i} free radius ${(f.clearance - PLAYER.radius).toFixed(2)} m`);
    }
    const los = lineOfSight(bvh, occluders, a.pos, b.pos);
    for (const l of los) {
      if (l.mesh) errors.push(`spawn 0/1 ${l.label} blocked by collision mesh at ${l.mesh}`);
      if (l.occluder) errors.push(`spawn 0/1 ${l.label} blocked by occluder ${l.occluder}`);
    }
    if (los.every(l => !l.mesh && !l.occluder)) notes.push(`spawn 0/1 line of sight clear (${los.length} rays vs collision BVH and ${occluders.length} occluders)`);
  }
  const tps = manifest.teleports;
  tps.forEach((t, i) => {
    const f = t.from;
    const size = [f.max[0] - f.min[0], f.max[1] - f.min[1], f.max[2] - f.min[2]];
    if (size[0] < 0.5 || size[2] < 0.5 || size[0] > 3 || size[2] > 3 || size[1] < 1.5 || size[1] > 3) errors.push(`teleports[${i}] (${t.id}): from box size ${fmt(size)} is not pad-like`);
    const c = [(f.min[0] + f.max[0]) / 2, f.min[1], (f.min[2] + f.max[2]) / 2];
    const g = groundAt(bvh, c[0], c[1] + 0.3, c[2], 0.2);
    if (g === null || Math.abs(g - f.min[1]) > 0.3) errors.push(`teleports[${i}] (${t.id}): from box does not sit on walkable floor (ground ${g === null ? 'none' : g.toFixed(2)})`);
    else {
      const cap = capsuleHits(bvh, c[0], g, c[2], PLAYER.radius, PLAYER.height, PLAYER.step);
      if (cap.hits > 0) errors.push(`teleports[${i}] (${t.id}): pad centre is blocked by geometry`);
    }
    const r = standCheck(bvh, t.to.pos);
    for (const e of r.errs) errors.push(`teleports[${i}] (${t.id}) destination: ${e}`);
    tps.forEach((o, j) => {
      if (insideBox(t.to.pos, o.from, PLAYER.radius + 0.2)) errors.push(`teleports[${i}] (${t.id}) destination lands in teleports[${j}] (${o.id}) pad`);
    });
    spawns.forEach((s, j) => {
      if (insideBox(s.pos, f, PLAYER.radius + 0.2)) errors.push(`spawns[${j}] is inside teleports[${i}] (${t.id}) pad`);
    });
    if (!insideBox(c, manifest.bounds) || !insideBox(t.to.pos, manifest.bounds)) errors.push(`teleports[${i}] (${t.id}): outside bounds`);
  });
  return { errors, notes };
}

export function wallSanity(bvh, occluders, origins, reach = 40) {
  let meshBlocked = 0;
  let occBlocked = 0;
  let agree = 0;
  let total = 0;
  for (const o of origins) {
    for (let k = 0; k < 16; k++) {
      const a = (k * Math.PI) / 8;
      const s = [o[0], o[1] + PLAYER.eye, o[2]];
      const t = [o[0] + Math.cos(a) * reach, o[1] + PLAYER.eye, o[2] + Math.sin(a) * reach];
      const m = !!rayBlocked(bvh, s, t);
      const b = !!occludersBlock(occluders, s, t, DUEL.occluderShrink);
      total++;
      if (m) meshBlocked++;
      if (b) occBlocked++;
      if (m && b) agree++;
    }
  }
  return { total, meshBlocked, occBlocked, recall: meshBlocked ? agree / meshBlocked : 1 };
}
