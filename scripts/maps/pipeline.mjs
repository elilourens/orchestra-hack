import { createHash } from 'node:crypto';
import { ImageUtils } from '@gltf-transform/core';
import { compressTexture, listTextureSlots } from '@gltf-transform/functions';
import { hasDates, stripDatesFromString } from './strip-dates.mjs';

export function imageHash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function cleanCredits(text, srcGlb, outGlb = 'map.glb') {
  const open = String.fromCharCode(60, 33, 45, 45);
  const close = String.fromCharCode(45, 45, 62);
  let s = text.replace(/\r\n?/g, '\n');
  for (let i = s.indexOf(open); i >= 0; i = s.indexOf(open)) {
    const end = s.indexOf(close, i + 4);
    s = s.slice(0, i) + (end < 0 ? '' : s.slice(end + 3));
  }
  const lines = s.split('\n').map(l => (hasDates(l) ? stripDatesFromString(l) : l));
  s = lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const tick = '`';
  const ref = `${tick}${srcGlb}${tick}`;
  if (srcGlb && s.includes(ref)) s = s.replace(ref, `${tick}${outGlb}${tick} (built from ${ref})`);
  return s + '\n';
}

export function formatManifest(m) {
  return (
    JSON.stringify(m, null, 2)
      .replace(/\[\s+(-?[\d.e+-]+(?:,\s+-?[\d.e+-]+)*)\s+\]/g, (_, inner) => `[${inner.split(/,\s+/).join(', ')}]`)
      .replace(/\{\s+"min": (\[[^\]]*\]),\s+"max": (\[[^\]]*\])\s+\}/g, '{ "min": $1, "max": $2 }') + '\n'
  );
}

export function soupBounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return { min, max };
}

export function occluderVolume(positions, bounds) {
  const sb = soupBounds(positions);
  return { min: sb.min.map((v, i) => Math.max(v, bounds.min[i])), max: sb.max.map((v, i) => Math.min(v, bounds.max[i])) };
}

export function protectedTextures(doc, holderPrefixes = ['LMHOLD_', 'FLHOLD_']) {
  const keep = new Set();
  const root = doc.getRoot();
  for (const node of root.listNodes()) {
    const name = node.getName();
    const mesh = node.getMesh();
    if (!mesh) continue;
    const isHolder = holderPrefixes.some(p => name.startsWith(p)) || name === 'SkyDome';
    if (!isHolder) continue;
    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial();
      if (!mat) continue;
      for (const t of [mat.getBaseColorTexture(), mat.getEmissiveTexture()]) if (t) keep.add(t);
    }
  }
  for (const t of root.listTextures()) if (/^(lm|fl)[_-]/i.test(t.getName())) keep.add(t);
  return keep;
}

export function colourTextureCandidates(doc, keep) {
  const out = [];
  for (const t of doc.getRoot().listTextures()) {
    if (keep.has(t)) continue;
    const slots = listTextureSlots(t);
    if (slots.length === 0 || !slots.every(s => s === 'baseColorTexture' || s === 'emissiveTexture')) continue;
    const size = ImageUtils.getSize(t.getImage(), t.getMimeType());
    if (!size || Math.max(size[0], size[1]) <= 256) continue;
    out.push({ texture: t, bytes: t.getImage().byteLength, size });
  }
  return out.sort((a, b) => b.bytes - a.bytes || a.texture.getName().localeCompare(b.texture.getName()));
}

export async function downscaleColourTextures(doc, excessBytes, keep) {
  const changes = [];
  let saved = 0;
  for (const c of colourTextureCandidates(doc, keep)) {
    if (saved >= excessBytes * 1.15) break;
    const original = c.texture.getImage();
    const mime = c.texture.getMimeType();
    const before = original.byteLength;
    const target = [Math.max(1, Math.floor(c.size[0] / 2)), Math.max(1, Math.floor(c.size[1] / 2))];
    await compressTexture(c.texture, { resize: target });
    const after = c.texture.getImage().byteLength;
    if (after >= before || c.texture.getMimeType() !== mime) {
      c.texture.setImage(original).setMimeType(mime);
      continue;
    }
    saved += before - after;
    changes.push({ texture: c.texture, name: c.texture.getName() || '(unnamed)', from: c.size, to: target, before, after });
  }
  return changes;
}
