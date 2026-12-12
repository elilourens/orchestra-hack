#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const css = readFileSync(fileURLToPath(new URL('../client/src/ui/styles/tokens.css', import.meta.url)), 'utf8');
const vars = new Map();
for (const m of css.matchAll(/--([\w-]+):\s*([^;]+);/g)) vars.set(m[1], m[2].trim());

function hex(h) {
  const s = h.replace('#', '');
  return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16));
}

function mix(a, b, t) {
  return a.map((v, i) => Math.round(v * t + b[i] * (1 - t)));
}

function color(value, under) {
  const v = value.trim();
  if (v.startsWith('#')) return hex(v);
  const ref = v.match(/^var\(--([\w-]+)\)$/);
  if (ref) return color(vars.get(ref[1]), under);
  const cm = v.match(/^color-mix\(in srgb,\s*(.+?)\s+(\d+)%,\s*(.+)\)$/);
  if (cm) {
    const top = color(cm[1], under);
    const bottom = cm[3].trim() === 'transparent' ? under : color(cm[3], under);
    return mix(top, bottom, Number(cm[2]) / 100);
  }
  throw new Error(`cannot resolve ${v}`);
}

function lum(rgb) {
  const [r, g, b] = rgb.map(c => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const SURFACES = ['bg-0', 'bg-1', 'bg-2', 'bg-3'];
const TEXT_ON_SURFACES = ['fg', 'fg-dim', 'fg-mute', 'violet-text', 'violet-200', 'accent-text', 'danger', 'success', 'warn', 'info'];
const pairs = [];
for (const s of SURFACES) for (const t of TEXT_ON_SURFACES) pairs.push([t, s, 4.5]);
for (const s of SURFACES) for (const t of ['fg', 'fg-dim', 'accent-text', 'violet-text', 'success', 'danger', 'warn']) pairs.push([t, `region@${s}`, 4.5]);
const TINTS = { 'violet-tint': 'violet-200', 'accent-tint': 'accent-text', 'success-tint': 'success', 'warn-tint': 'warn', 'danger-tint': 'danger' };
for (const s of SURFACES) for (const [tint, tone] of Object.entries(TINTS)) {
  pairs.push(['fg', `${tint}@${s}`, 4.5]);
  pairs.push([tone, `${tint}@${s}`, 4.5]);
}
pairs.push(['fg', 'violet', 4.5], ['fg', 'violet-hover', 4.5], ['fg', 'violet-press', 4.5]);
pairs.push(['ink', 'accent', 4.5], ['ink', 'accent-hover', 4.5], ['ink', 'accent-press', 4.5]);
pairs.push(['fg', 'danger-fill', 4.5], ['ink', 'success', 4.5], ['ink', 'warn', 4.5], ['bg-0', 'fg', 4.5]);
pairs.push(['focus', 'bg-0', 3], ['focus', 'bg-1', 3], ['focus', 'bg-3', 3], ['focus', 'violet', 3]);
pairs.push(['violet-text', 'violet', 0]);
pairs.push(['accent-text', 'violet', 0]);

let fails = 0;
for (const [fgName, bgSpec, need] of pairs) {
  const [bgName, under] = bgSpec.split('@');
  const base = under ? color(`var(--${under})`) : undefined;
  const bg = color(`var(--${bgName})`, base);
  const fgc = color(`var(--${fgName})`, bg);
  const r = ratio(fgc, bg);
  const ok = need === 0 ? true : r >= need;
  if (!ok) fails++;
  const tag = need === 0 ? 'info' : ok ? 'pass' : 'FAIL';
  console.log(`${tag.padEnd(4)} ${r.toFixed(2).padStart(5)}  ${fgName.padEnd(12)} on ${bgSpec}${need ? `  (needs ${need})` : '  (not used for text)'}`);
}
const LITERAL = [
  ['#1c1416', 'stone-50', 'done card text on cream'],
  ['#b23a22', 'stone-50', 'done card accent action on cream'],
  ['fg-dim', '#0c0910', 'hint text on the pause and HUD plates'],
  ['fg', '#0c0910', 'titles on the pause and HUD plates'],
  ['fg-dim', '#110d17', 'hint text on the forge plate'],
  ['ink', 'accent', 'ink on the coral CTA'],
  ['fg', 'danger-fill', 'Leave tile on hover'],
];
function lit(v, under) {
  return v.startsWith('#') ? hex(v) : color(`var(--${v})`, under);
}
for (const [f, b, what] of LITERAL) {
  const bg = lit(b);
  const r = ratio(lit(f, bg), bg);
  const ok = r >= 4.5;
  if (!ok) fails++;
  console.log(`${(ok ? 'pass' : 'FAIL').padEnd(4)} ${r.toFixed(2).padStart(5)}  ${f.padEnd(12)} on ${b}  (${what}, needs 4.5)`);
}
console.log(fails ? `\n${fails} pair(s) fail WCAG AA` : '\nall text pairs pass WCAG AA');
process.exit(fails ? 1 : 0);
