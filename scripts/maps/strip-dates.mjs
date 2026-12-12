const Y = '(?:19|20)\\d{2}';
const M = '(?:0[1-9]|1[0-2])';
const D = '(?:0[1-9]|[12]\\d|3[01])';
const MONTHS = ['Jan(?:uary)?', 'Feb(?:ruary)?', 'Mar(?:ch)?', 'Apr(?:il)?', 'May', 'June?', 'July?', 'Aug(?:ust)?', 'Sep(?:t(?:ember)?)?', 'Oct(?:ober)?', 'Nov(?:ember)?', 'Dec(?:ember)?'].join('|');
const TIME = '(?:[T_ -]?(?:[01]\\d|2[0-3]):?[0-5]\\d(?::?[0-5]\\d(?:\\.\\d+)?)?(?:Z|[+-][01]\\d:?[0-5]\\d)?)?';
const AS_OF = ['\\b', 'as', '\\s+', 'of', '\\b'].join('');

export const DATE_PATTERNS = [
  ['iso date', new RegExp(`(?<![\\d.])${Y}[-/_.]${M}[-/_.]${D}(?!\\d)`, 'g')],
  ['compact date', new RegExp(`(?<![\\d.])${Y}${M}${D}(?![\\d])`, 'g')],
  ['day month year', new RegExp(`(?<![\\d.])\\d{1,2}[-/.]\\d{1,2}[-/.]${Y}(?!\\d)`, 'g')],
  ['month name year', new RegExp(`\\b(?:${MONTHS})\\.?\\s+(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?${Y}\\b`, 'gi')],
  ['day month name year', new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\.?,?\\s+${Y}\\b`, 'gi')],
  ['as-of phrase', new RegExp(AS_OF, 'gi')],
];

const DATETIME_PATTERNS = [
  new RegExp(`(?<![\\d.])${Y}[-/_.]${M}[-/_.]${D}${TIME}(?!\\d)`, 'g'),
  new RegExp(`(?<![\\d.])${Y}${M}${D}(?:[T_-]\\d{4,6}(?:Z)?)?(?![\\d])`, 'g'),
  new RegExp(`(?<![\\d.])\\d{1,2}[-/.]\\d{1,2}[-/.]${Y}${TIME}(?!\\d)`, 'g'),
  new RegExp(`\\b(?:${MONTHS})\\.?\\s+(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?${Y}\\b`, 'gi'),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\.?,?\\s+${Y}\\b`, 'gi'),
];

export const DATE_KEY_RE = /(^|[_-])(date|time|timestamp|datetime|created|modified|mtime|ctime|birthtime)($|[_-])/i;

export function findDates(text) {
  const out = [];
  for (const [name, re] of DATE_PATTERNS) {
    const g = new RegExp(re.source, re.flags);
    let m;
    while ((m = g.exec(text)) !== null) {
      out.push({ name, match: m[0], index: m.index });
      if (m[0].length === 0) g.lastIndex++;
    }
  }
  return out;
}

export function jsonStringsText(jsonText) {
  let root;
  try {
    root = JSON.parse(jsonText);
  } catch {
    return jsonText;
  }
  const parts = [];
  const walk = (v, key) => {
    if (typeof v === 'string') parts.push(v);
    else if (typeof v === 'number' && key !== null && DATE_KEY_RE.test(key)) parts.push(`${key}=${v}`);
    else if (Array.isArray(v)) for (const x of v) walk(x, key);
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        parts.push(k);
        walk(x, k);
      }
    }
  };
  walk(root, null);
  return parts.join('\n');
}

export function findDatesInJson(jsonText) {
  return findDates(jsonStringsText(jsonText));
}

export function hasDates(text) {
  return findDates(text).length > 0;
}

function tidy(s) {
  return s
    .replace(/(?<!:)\/{2,}/g, '/')
    .replace(/([_-])[_-]+/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/[\s/_,;:-]+$/g, '')
    .replace(/^[\s,;:-]+/g, '');
}

function stripPlain(s) {
  let out = s;
  for (const re of DATETIME_PATTERNS) out = out.replace(new RegExp(re.source, re.flags), '');
  out = out.replace(new RegExp(AS_OF, 'gi'), 'at');
  for (const [, re] of DATE_PATTERNS) out = out.replace(new RegExp(re.source, re.flags), '');
  return out === s ? s : tidy(out);
}

export function stripDatesFromString(s) {
  if (typeof s !== 'string' || !hasDates(s)) return s;
  const t = s.trim();
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
    try {
      const parsed = JSON.parse(t);
      return JSON.stringify(stripDatesDeep(parsed));
    } catch {
      return stripPlain(s);
    }
  }
  let out = stripPlain(s);
  let guard = 0;
  while (hasDates(out) && guard++ < 4) out = stripPlain(out);
  return out;
}

export function stripDatesDeep(value) {
  if (typeof value === 'string') return stripDatesFromString(value);
  if (typeof value === 'number') return hasDates(String(value)) ? null : value;
  if (Array.isArray(value)) return value.map(v => stripDatesDeep(v));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (DATE_KEY_RE.test(k) || hasDates(k)) continue;
      out[k] = stripDatesDeep(v);
    }
    return out;
  }
  return value;
}

function listAllProperties(document) {
  const root = document.getRoot();
  const set = new Set([root]);
  for (const edge of document.getGraph().listEdges()) {
    set.add(edge.getParent());
    set.add(edge.getChild());
  }
  return [...set];
}

function label(p) {
  const type = p.propertyType ?? 'Property';
  const name = typeof p.getName === 'function' ? p.getName() : '';
  return name ? `${type} "${name}"` : type;
}

export function stripDocumentDates(document, { generator } = {}) {
  const changes = [];
  const root = document.getRoot();
  const asset = root.getAsset();
  const before = JSON.stringify(asset);
  if (generator) asset.generator = generator;
  else if (asset.generator) asset.generator = stripDatesFromString(asset.generator);
  if (asset.copyright !== undefined) {
    const c = stripDatesFromString(asset.copyright);
    if (c) asset.copyright = c;
    else delete asset.copyright;
  }
  if (asset.extras !== undefined) asset.extras = stripDatesDeep(asset.extras);
  const after = JSON.stringify(asset);
  if (before !== after && hasDates(before)) changes.push({ where: 'asset', before, after });
  for (const p of listAllProperties(document)) {
    if (typeof p.getExtras === 'function') {
      const ex = p.getExtras();
      if (ex && Object.keys(ex).length > 0) {
        const raw = JSON.stringify(ex);
        if (hasDates(raw) || Object.keys(ex).some(k => DATE_KEY_RE.test(k))) {
          const next = stripDatesDeep(ex);
          p.setExtras(next);
          changes.push({ where: `${label(p)} extras`, before: raw, after: JSON.stringify(next) });
        }
      }
    }
    if (typeof p.getName === 'function') {
      const n = p.getName();
      if (n && hasDates(n)) {
        const next = stripDatesFromString(n);
        p.setName(next);
        changes.push({ where: `${p.propertyType} name`, before: n, after: next });
      }
    }
    if (typeof p.getURI === 'function') {
      const u = p.getURI();
      if (u && hasDates(u)) {
        const next = stripDatesFromString(u);
        p.setURI(next);
        changes.push({ where: `${label(p)} uri`, before: u, after: next });
      }
    }
  }
  return changes;
}

export function glbJsonChunk(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (b.length < 20 || b.readUInt32LE(0) !== 0x46546c67) return null;
  const len = b.readUInt32LE(12);
  if (b.readUInt32LE(16) !== 0x4e4f534a) return null;
  return b.subarray(20, 20 + len).toString('utf8');
}
