#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, basename, resolve } from 'node:path';
import ts from 'typescript';
import { jsonStringsText } from './maps/strip-dates.mjs';

const root = resolve(import.meta.dirname, '..');
const SL = ['/', '/'].join('');
const BS = ['/', '*'].join('');
const HTML_OPEN = ['<', '!', '-', '-'].join('');
const BANNED_TOKENS = [
  ['eslint', 'disable'].join('-'),
  ['eslint', 'enable'].join('-'),
  ['@ts', 'ignore'].join('-'),
  ['@ts', 'expect', 'error'].join('-'),
  ['@ts', 'nocheck'].join('-'),
  [SL + '/', '<reference'].join(' '),
  ['tslint', 'disable'].join(':'),
  ['prettier', 'ignore'].join('-'),
];
const SECRET_PATTERNS = [
  new RegExp(['sk', 'ant', '[A-Za-z0-9_-]{8,}'].join('-')),
  new RegExp(['sk', 'proj', '[A-Za-z0-9_-]{8,}'].join('-')),
  new RegExp(['AKIA', '[0-9A-Z]{16}'].join('')),
  new RegExp('(ANTHROPIC_API_KEY|FAL_KEY|BLENDKIT_API_KEY|OPENAI_API_KEY)\\s*=\\s*[\'"]?[A-Za-z0-9_-]{12,}'),
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{32}/,
];

function configuredSecrets() {
  const dir = process.env.PW_ENV_DIR || join(process.env.HOME || '', '.config', 'prompt-wars');
  const out = [];
  for (const f of ['forge.env', 'blendkit.env']) {
    const p = join(dir, f);
    if (!existsSync(p)) continue;
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      const m = /^\s*(?:export\s+)?[A-Z0-9_]+\s*=\s*['"]?([^'"\s]+)/.exec(line);
      if (m && m[1].length >= 12) out.push(Buffer.from(m[1]));
    }
  }
  return out;
}

const KNOWN_SECRETS = configuredSecrets();

const Y = '(?:19|20)\\d{2}';
const M = '(?:0[1-9]|1[0-2])';
const D = '(?:0[1-9]|[12]\\d|3[01])';
const MONTHS = ['Jan(?:uary)?', 'Feb(?:ruary)?', 'Mar(?:ch)?', 'Apr(?:il)?', 'May', 'June?', 'July?', 'Aug(?:ust)?', 'Sep(?:t(?:ember)?)?', 'Oct(?:ober)?', 'Nov(?:ember)?', 'Dec(?:ember)?'].join('|');
const DATE_PATTERNS = [
  ['iso date', new RegExp(`(?<![\\d.])${Y}[-/_.]${M}[-/_.]${D}(?!\\d)`)],
  ['compact date', new RegExp(`(?<![\\d.])${Y}${M}${D}(?![\\d])`)],
  ['day month year', new RegExp(`(?<![\\d.])\\d{1,2}[-/.]\\d{1,2}[-/.]${Y}(?!\\d)`)],
  ['month name year', new RegExp(`\\b(?:${MONTHS})\\.?\\s+(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?${Y}\\b`, 'i')],
  ['day month name year', new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\.?,?\\s+${Y}\\b`, 'i')],
  [['as', 'of'].join('-'), new RegExp(['\\b', 'as', '\\s+', 'of', '\\b'].join(''), 'i')],
];

const TS_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx']);
const HASH_EXT = new Set(['.sh', '.bash', '.zsh', '.yaml', '.yml', '.py', '.toml', '.ini', '.cfg', '.conf', '.env']);
const HASH_NAMES = new Set(['.gitignore', '.npmrc', '.gitattributes', '.dockerignore', '.editorconfig', '.nvmrc', 'Dockerfile', 'Makefile', '.prettierignore', '.eslintignore']);
const BINARY_EXT = new Set(['.glb', '.png', '.jpg', '.jpeg', '.webp', '.ktx2', '.bin', '.gif', '.ico', '.woff', '.woff2', '.mp3', '.ogg', '.wav', '.mp4', '.zip', '.gz', '.tgz', '.hdr', '.exr', '.basis']);

const LICENCE_TEXT = /(^|\/)(OFL|LICEN[CS]E|COPYING)[^/]*\.txt$/i;

const problems = [];
const report = (file, line, msg) => problems.push(`${file}${line ? `:${line}` : ''}: ${msg}`);

function listFiles() {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
  return out.split('\0').filter(f => f.length > 0 && existsSync(join(root, f)) && statSync(join(root, f)).isFile());
}

function lineOf(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

function scanDates(file, text, label) {
  for (const [name, re] of DATE_PATTERNS) {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    let m;
    while ((m = g.exec(text)) !== null) {
      report(file, label ? 0 : lineOf(text, m.index), `${name} pattern "${m[0]}"${label ? ` in ${label}` : ''}`);
      if (m[0].length === 0) g.lastIndex++;
    }
  }
}

function scanTokens(file, text) {
  for (const tok of BANNED_TOKENS) {
    const i = text.indexOf(tok);
    if (i >= 0) report(file, lineOf(text, i), `banned directive "${tok}"`);
  }
  for (const re of SECRET_PATTERNS) {
    const m = re.exec(text);
    if (m) report(file, lineOf(text, m.index), 'looks like a secret');
  }
}

function scriptKindFor(ext) {
  if (ext === '.tsx') return ts.ScriptKind.TSX;
  if (ext === '.jsx') return ts.ScriptKind.JSX;
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

const STRING_COMMENT = new RegExp(`(^|\\s)\\/\\/|\\/\\*(\\s|$)`);

function scanTsLike(file, text, ext) {
  let body = text;
  if (body.startsWith('#!')) {
    const nl = body.indexOf('\n');
    body = ' '.repeat(nl < 0 ? body.length : nl) + (nl < 0 ? '' : body.slice(nl));
  }
  const sf = ts.createSourceFile(file, body, ts.ScriptTarget.Latest, true, scriptKindFor(ext));
  const seen = new Set();
  const flag = ranges => {
    if (!ranges) return;
    for (const r of ranges) {
      if (seen.has(r.pos)) continue;
      seen.add(r.pos);
      report(file, lineOf(body, r.pos), 'code comment');
    }
  };
  const visit = node => {
    flag(ts.getLeadingCommentRanges(body, node.pos));
    flag(ts.getTrailingCommentRanges(body, node.end));
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      const raw = node.getText(sf);
      const inner = raw.slice(1, raw.length - (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) ? 2 : 1));
      const m = STRING_COMMENT.exec(inner);
      if (m) report(file, lineOf(body, node.getStart(sf) + m.index), 'comment inside a string or shader literal');
    }
    if (ts.isTemplateExpression(node)) {
      visit(node.head);
      for (const span of node.templateSpans) {
        visit(span.expression);
        visit(span.literal);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  flag(ts.getLeadingCommentRanges(body, sf.endOfFileToken.pos));
}

function scanHash(file, text) {
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (i === 0 && line.startsWith('#!')) return;
    const stripped = line.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'(?:[^'\\]|\\.)*'/g, "''");
    if (/^\s*#/.test(stripped) || /\s#/.test(stripped)) report(file, i + 1, 'hash comment');
  });
}

function scanHtml(file, text) {
  let i = text.indexOf(HTML_OPEN);
  while (i >= 0) {
    report(file, lineOf(text, i), 'html comment');
    i = text.indexOf(HTML_OPEN, i + 1);
  }
  const scripts = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = scripts.exec(text)) !== null) {
    if (m[1] && m[1].trim()) scanTsLike(file, m[1], '.js');
  }
  const styles = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  while ((m = styles.exec(text)) !== null) {
    if (m[1] && m[1].includes(BS)) report(file, lineOf(text, m.index), 'css comment');
  }
}

function scanCss(file, text) {
  let i = text.indexOf(BS);
  while (i >= 0) {
    report(file, lineOf(text, i), 'css comment');
    i = text.indexOf(BS, i + 1);
  }
  const m = new RegExp(`(^|[\\s;{}])${SL.replace(/\//g, '\\/')}`, 'm').exec(text);
  if (m) report(file, lineOf(text, m.index), 'line comment in css');
}

function scanJson(file, text) {
  try {
    JSON.parse(text);
  } catch (e) {
    report(file, 0, `invalid JSON (comments are not allowed): ${e.message}`);
  }
}

function glbJson(buf) {
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) return null;
  const len = buf.readUInt32LE(12);
  const type = buf.readUInt32LE(16);
  if (type !== 0x4e4f534a) return null;
  return buf.subarray(20, 20 + len).toString('utf8');
}

function printableRuns(buf, min = 8) {
  const out = [];
  let start = -1;
  for (let i = 0; i <= buf.length; i++) {
    const c = i < buf.length ? buf[i] : 0;
    const ok = c >= 0x20 && c < 0x7f;
    if (ok && start < 0) start = i;
    if (!ok && start >= 0) {
      if (i - start >= min) out.push(buf.toString('latin1', start, i));
      start = -1;
    }
  }
  return out.join('\n');
}

function scanSecrets(file, text, label) {
  for (const re of SECRET_PATTERNS) {
    const m = new RegExp(re.source, re.flags).exec(text);
    if (m) report(file, 0, `looks like a secret in ${label}`);
  }
}

function imageMetadata(buf, ext) {
  const parts = [];
  if (ext === '.png' && buf.length > 8) {
    let o = 8;
    while (o + 8 <= buf.length) {
      const len = buf.readUInt32BE(o);
      const type = buf.toString('latin1', o + 4, o + 8);
      if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt' || type === 'eXIf') parts.push(printableRuns(buf.subarray(o + 8, o + 8 + len), 4));
      o += 12 + len;
    }
  } else if ((ext === '.jpg' || ext === '.jpeg') && buf.length > 4) {
    let o = 2;
    while (o + 4 <= buf.length && buf[o] === 0xff) {
      const marker = buf[o + 1];
      if (marker === 0xda || marker === 0xd9) break;
      const len = buf.readUInt16BE(o + 2);
      if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) parts.push(printableRuns(buf.subarray(o + 4, o + 2 + len), 4));
      o += 2 + len;
    }
  }
  return parts.join('\n');
}

function isBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

const files = listFiles();
let scanned = 0;
for (const file of files) {
  const abs = join(root, file);
  const ext = extname(file).toLowerCase();
  const name = basename(file);
  scanDates(file, file, 'file name');
  const buf = readFileSync(abs);
  if (KNOWN_SECRETS.some(k => buf.includes(k))) report(file, 0, 'contains a value from the local key files');
  if (ext === '.glb') {
    const json = glbJson(buf);
    if (json === null) report(file, 0, 'unreadable GLB JSON chunk');
    else {
      scanDates(file, jsonStringsText(json), 'GLB JSON chunk');
      scanSecrets(file, json, 'GLB JSON chunk');
    }
    scanSecrets(file, printableRuns(buf), 'GLB binary chunk');
    scanned++;
    continue;
  }
  if (BINARY_EXT.has(ext) || isBinary(buf)) {
    const meta = imageMetadata(buf, ext);
    if (meta) scanDates(file, meta, 'image metadata');
    scanSecrets(file, printableRuns(buf), 'binary data');
    scanned++;
    continue;
  }
  const text = buf.toString('utf8');
  scanned++;
  if (LICENCE_TEXT.test(file)) {
    scanSecrets(file, text, 'licence text');
    continue;
  }
  scanDates(file, text, '');
  scanTokens(file, text);
  if (TS_EXT.has(ext)) scanTsLike(file, text, ext);
  else if (ext === '.json' || ext === '.gltf') scanJson(file, text);
  else if (ext === '.html' || ext === '.htm' || ext === '.md' || ext === '.svg' || ext === '.xml' || ext === '.vue') scanHtml(file, text);
  else if (ext === '.css' || ext === '.scss') scanCss(file, text);
  else if (HASH_EXT.has(ext) || HASH_NAMES.has(name)) scanHash(file, text);
  else if (text.startsWith('#!')) scanHash(file, text);
}

if (problems.length > 0) {
  for (const p of problems) console.error(`guard: ${p}`);
  console.error(`guard: FAILED with ${problems.length} problem(s) in ${scanned} scanned files`);
  process.exit(1);
}
console.log(`guard: ok (${scanned} files scanned, ${files.length} tracked)`);
