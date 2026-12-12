const SLASH = 47;
const STAR = 42;

export function stripJsComments(src) {
  let out = '';
  let i = 0;
  let quote = 0;
  while (i < src.length) {
    const c = src.charCodeAt(i);
    const n = src.charCodeAt(i + 1);
    if (quote) {
      out += src[i];
      if (c === 92) {
        out += src[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (c === quote) quote = 0;
      i++;
      continue;
    }
    if (c === 39 || c === 34 || c === 96) {
      quote = c;
      out += src[i++];
      continue;
    }
    if (c === SLASH && n === SLASH) {
      while (i < src.length && src.charCodeAt(i) !== 10) i++;
      continue;
    }
    if (c === SLASH && n === STAR) {
      const end = src.indexOf(String.fromCharCode(STAR, SLASH), i + 2);
      i = end < 0 ? src.length : end + 2;
      out += ' ';
      continue;
    }
    out += src[i++];
  }
  return out;
}

export function extractBlock(src, startRe) {
  const m = startRe.exec(src);
  if (!m) return null;
  let i = m.index + m[0].length - 1;
  const open = src[i];
  const close = open === '{' ? '}' : open === '[' ? ']' : ')';
  let depth = 0;
  let quote = '';
  for (; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return src.slice(m.index + m[0].length - 1, i + 1);
    }
  }
  return null;
}

export function jsLiteralToJson(lit) {
  const s = stripJsComments(lit)
    .replace(/'((?:[^'\\]|\\.)*)'/g, (_, inner) => JSON.stringify(inner.replace(/\\'/g, "'")))
    .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
    .replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(s);
}

export function evalNumExpr(expr) {
  const toks = String(expr).match(/\d*\.?\d+(?:e[-+]?\d+)?|[-+*/()]/gi) ?? [];
  let p = 0;
  const peek = () => toks[p];
  const factor = () => {
    const t = toks[p++];
    if (t === '-') return -factor();
    if (t === '+') return factor();
    if (t === '(') {
      const v = sum();
      p++;
      return v;
    }
    const v = Number(t);
    if (!Number.isFinite(v)) throw new Error(`bad number expression "${expr}"`);
    return v;
  };
  const product = () => {
    let v = factor();
    while (peek() === '*' || peek() === '/') v = toks[p++] === '*' ? v * factor() : v / factor();
    return v;
  };
  const sum = () => {
    let v = product();
    while (peek() === '+' || peek() === '-') v = toks[p++] === '+' ? v + product() : v - product();
    return v;
  };
  return sum();
}

export function linearToSrgbHex(rgb) {
  const ch = c => {
    const v = Math.min(1, Math.max(0, c));
    const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    return Math.round(s * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${rgb.map(ch).join('')}`;
}

const round = (v, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

export function parseLook(script) {
  const block = extractBlock(script, /const\s+LOOK\s*=\s*\{/);
  const look = {};
  if (!block) return look;
  const body = stripJsComments(block);
  for (const m of body.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*num\(\s*'[^']*'\s*,\s*(-?[\d.]+(?:e[-+]?\d+)?)\s*\)/g)) look[m[1]] = Number(m[2]);
  for (const m of body.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*\[([-\d.,\s]+)\]/g)) look[m[1]] = m[2].split(',').map(v => Number(v.trim()));
  for (const m of body.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*(-?\d*\.?\d+)\s*[,}]/g)) if (!(m[1] in look)) look[m[1]] = Number(m[2]);
  return look;
}

export function parseRooms(script) {
  const block = extractBlock(script, /const\s+ROOMS\s*=\s*\[/);
  if (!block) return [];
  return jsLiteralToJson(block).map(r => {
    const out = { name: String(r.name), pos: r.pos.map(Number), look: r.look.map(Number) };
    if (r.key !== undefined) out.key = String(r.key);
    if (r.ext) out.ext = true;
    return out;
  });
}

export function applySceneMeta(rooms, sceneExtras) {
  const out = rooms.map(r => ({ ...r }));
  let meta = {};
  const raw = sceneExtras?.horror;
  if (typeof raw === 'string') {
    try {
      meta = JSON.parse(raw);
    } catch {
      meta = {};
    }
  } else if (raw && typeof raw === 'object') meta = raw;
  if (Array.isArray(meta.rooms)) meta.rooms.forEach((r, i) => (out[i] ? Object.assign(out[i], r) : out.push({ ...r })));
  if (Array.isArray(meta.street?.spots)) {
    meta.street.spots.forEach((r, i) => {
      if (out[8 + i]) Object.assign(out[8 + i], r, { ext: true });
      else out.push({ ...r, ext: true });
    });
  }
  return { rooms: out, meta };
}

export function isStreetSpot(r) {
  return !!r.ext || r.key !== undefined || /^street\b/i.test(r.name);
}

export function parseCollisionRules(script) {
  const rules = { rooms: [], mkExact: [], mkPrefix: [], nocolFlag: null, found: false };
  const at = script.search(/collision\s*\(BVH/i);
  const bvhAt = script.indexOf('new MeshBVH(', at < 0 ? 0 : at);
  if (bvhAt < 0) return rules;
  const seg = stripJsComments(script.slice(Math.max(0, bvhAt - 2500), bvhAt));
  const line = seg
    .split('\n')
    .filter(l => /\bif\s*\(/.test(l) && /\bcontinue\s*;/.test(l) && /\b(room|mk)\b/.test(l))
    .pop();
  if (!line) return rules;
  rules.found = true;
  const strs = s => [...s.matchAll(/'([^']+)'/g)].map(m => m[1]);
  for (const m of line.matchAll(/\[([^\]]*)\]\.includes\(\s*room\s*\)/g)) rules.rooms.push(...strs(m[1]));
  for (const m of line.matchAll(/(\w+)\.has\(\s*room\s*\)/g)) {
    const def = new RegExp(`const\\s+${m[1]}\\s*=\\s*new Set\\(\\s*\\[([^\\]]*)\\]`).exec(seg);
    if (def) rules.rooms.push(...strs(def[1]));
  }
  for (const m of line.matchAll(/\bmk\s*===\s*'([^']+)'/g)) rules.mkExact.push(m[1]);
  for (const m of line.matchAll(/\bmk\.startsWith\(\s*'([^']+)'\s*\)/g)) rules.mkPrefix.push(m[1]);
  for (const m of line.matchAll(/\/\^\(([^)]*)\)(\$?)\/\.test\(\s*mk\s*\)/g)) {
    const alts = m[1].split('|').filter(Boolean);
    if (m[2]) rules.mkExact.push(...alts);
    else rules.mkPrefix.push(...alts);
  }
  const flag = /userData\.(\w+)/.exec(line);
  if (flag) rules.nocolFlag = flag[1];
  rules.rooms = [...new Set(rules.rooms)];
  rules.mkExact = [...new Set(rules.mkExact)];
  rules.mkPrefix = [...new Set(rules.mkPrefix)];
  return rules;
}

export function parseHiddenRules(script) {
  const body = stripJsComments(script);
  const rooms = [];
  for (const m of body.matchAll(/roomOf\(\s*o\.name\s*\)\s*===\s*'([^']+)'\s*\)\s*o\.visible\s*=\s*false/g)) rooms.push(m[1]);
  const flag = /if\s*\(\s*ud\.(\w+)\s*\)\s*\{\s*o\.visible\s*=\s*false/.exec(body);
  return { rooms: [...new Set(rooms)], colliderFlag: flag ? flag[1] : null };
}

function parseSetRgb(s) {
  const m = /setRGB\(([^)]*)\)/.exec(s);
  if (!m) return null;
  const parts = m[1].split(',').slice(0, 3);
  if (parts.length < 3) return null;
  try {
    return parts.map(p => evalNumExpr(p.trim()));
  } catch {
    return null;
  }
}

export function deriveFromHtml(html, { sceneExtras = {}, nodeNames = [] } = {}) {
  const scripts = [...html.matchAll(/<script\b[^>]*type=["']module["'][^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
  const script = scripts.length ? scripts.join('\n') : html;
  const titleM = /<title>([^<]*)<\/title>/i.exec(html);
  const name = titleM ? titleM[1].replace(/\s*\([^)]*\)\s*$/, '').trim() : null;
  const look = parseLook(script);
  const { rooms, meta } = applySceneMeta(parseRooms(script), sceneExtras);
  const collision = parseCollisionRules(script);
  const hidden = parseHiddenRules(script);
  const has = n => nodeNames.some(x => x.startsWith(n));
  const holderPrefixes = ['LMHOLD_', 'FLHOLD_'].filter(has);
  if (nodeNames.includes('SkyDome') && script.includes("'SkyDome'")) collision.rooms.push('SkyDome');
  collision.rooms.push(...holderPrefixes);
  collision.rooms = [...new Set(collision.rooms)];

  const derived = { name, lighting: {}, fog: {}, post: {}, camera: {} };
  const L = derived.lighting;
  if (look.exposure !== undefined) L.exposure = look.exposure;
  if (/AgXToneMapping/.test(script)) L.toneMapping = 'agx';
  else if (/ACESFilmicToneMapping/.test(script)) L.toneMapping = 'aces';
  else if (/NeutralToneMapping/.test(script)) L.toneMapping = 'neutral';
  const hemi = /new THREE\.HemisphereLight\(([^;]*)\);/.exec(script);
  if (hemi) {
    const cols = [...hemi[1].matchAll(/setRGB\(([^)]*)\)/g)].map(m => parseSetRgb(m[0]));
    const k = /\)\s*,\s*([\d.]+)\s*\*\s*LOOK\.(\w+)\s*\)?\s*$/.exec(hemi[1]);
    if (cols.length >= 2 && cols[0] && cols[1]) {
      L.ambient = { sky: linearToSrgbHex(cols[0]), ground: linearToSrgbHex(cols[1]) };
      if (k && look[k[2]] !== undefined) L.ambient.intensity = round(Number(k[1]) * look[k[2]]);
    }
  }
  if (/envMapIntensity\s*=\s*0\s*;/.test(script)) L.envIntensity = 0;
  else if (look.env !== undefined) L.envIntensity = look.env;
  const lmK = /const\s+K_LM\s*=\s*([\d.]+)/.exec(script);
  if (script.includes('LMHOLD_') && has('LMHOLD_')) {
    const lm = { holderPrefix: 'LMHOLD_' };
    if (lmK) lm.decodeK = Number(lmK[1]);
    if (look.lmGain !== undefined) lm.intensity = look.lmGain;
    const udKey = /const\s+lmKey\s*=\s*ud\.(\w+)/.exec(script);
    if (udKey) Object.assign(lm, { keyFrom: 'userData', userDataKey: udKey[1], defaultKey: 'NONE', roomKeys: {} });
    else {
      const roomKeys = {};
      const extRoom = /const\s+ext\s*=\s*room\s*===\s*'([^']+)'/.exec(script);
      if (extRoom) roomKeys[extRoom[1]] = 'EXT';
      Object.assign(lm, { keyFrom: 'room', defaultKey: 'INT', roomKeys });
    }
    L.lightmap = lm;
  }
  const spot = /new THREE\.SpotLight\(\s*0x([0-9a-fA-F]{6})\s*,\s*LOOK\.(\w+)\s*,\s*([\d.]+)\s*,\s*LOOK\.(\w+)/.exec(script);
  if (spot && look[spot[2]] !== undefined && look[spot[4]] !== undefined) {
    L.flashlight = { color: `#${spot[1].toLowerCase()}`, intensity: look[spot[2]], angle: look[spot[4]], distance: Number(spot[3]) };
  }
  const cam = /new THREE\.PerspectiveCamera\(\s*([\d.]+)\s*,[^,]+,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/.exec(script);
  if (cam) derived.camera = { near: Number(cam[2]), far: Number(cam[3]), fov: Number(cam[1]) };

  let fogColor = null;
  if (Array.isArray(look.fogCol)) fogColor = linearToSrgbHex(look.fogCol);
  else {
    const fl = /scene\.fog\.color\.setRGB\([^)]*\)/.exec(script);
    const rgb = fl ? parseSetRgb(fl[0]) : null;
    if (rgb) fogColor = linearToSrgbHex(rgb);
  }
  if (/new THREE\.FogExp2\(/.test(script)) {
    derived.fog.type = 'exp2';
    if (look.fog !== undefined) derived.fog.density = look.fog;
    if (fogColor) derived.fog.color = fogColor;
    derived.fog.near = 1;
    if (derived.camera.far) derived.fog.far = derived.camera.far;
  }
  const bg = /scene\.background\s*=\s*new THREE\.Color\(\s*0x([0-9a-fA-F]{6})\s*\)/.exec(script);
  if (bg) L.background = `#${bg[1].toLowerCase()}`;
  else if (/scene\.background\s*=\s*FOGC/.test(script) && fogColor) L.background = fogColor;

  const P = derived.post;
  if (/UnrealBloomPass\(/.test(script)) {
    P.bloom = true;
    if (look.bloom !== undefined) P.bloomStrength = look.bloom;
    if (look.bloomR !== undefined) P.bloomRadius = look.bloomR;
    if (look.bloomT !== undefined) P.bloomThreshold = look.bloomT;
  }
  P.grade = /horror grade/i.test(script) ? 'horror' : 'warm';
  if (look.vig !== undefined) P.vignette = look.vig;
  P.grain = look.grain ?? 0;
  if (look.sat !== undefined) P.saturation = look.sat;
  const con = look.con ?? look.contrast;
  if (con !== undefined) P.contrast = con;

  const hide = [...hidden.rooms.map(r => `${r}__`), ...holderPrefixes.filter(p => p !== 'LMHOLD_')];
  return {
    name,
    look,
    rooms,
    meta: { keys: Object.keys(meta).sort(), flicker: Array.isArray(meta.flicker) ? meta.flicker.length : 0 },
    collision: { rooms: collision.rooms, mkExact: collision.mkExact, mkPrefix: collision.mkPrefix, nocolFlag: collision.nocolFlag, colliderFlag: hidden.colliderFlag },
    hidePrefixes: [...new Set(hide)],
    fields: { lighting: derived.lighting, fog: derived.fog, post: derived.post, camera: derived.camera },
  };
}
