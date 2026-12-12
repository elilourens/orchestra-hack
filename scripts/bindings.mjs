#!/usr/bin/env node
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, dirname } from 'node:path';
import ts from 'typescript';
import { generateBindings } from './lib/spacetime.mjs';

const root = resolve(import.meta.dirname, '..');
const outDir = join(root, 'client', 'src', 'bindings');
const tmp = mkdtempSync(join(tmpdir(), 'oh-bindings-'));

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

function stripComments(fileName, text) {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });
  return printer.printFile(sf);
}

try {
  await generateBindings({ outDir: tmp, modulePath: join(root, 'server') });
  rmSync(outDir, { recursive: true, force: true });
  let count = 0;
  for (const file of walk(tmp)) {
    if (!file.endsWith('.ts')) continue;
    const rel = relative(tmp, file);
    const dest = join(outDir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, stripComments(rel, readFileSync(file, 'utf8')));
    count++;
  }
  console.log(`bindings: wrote ${count} file(s) to ${relative(root, outDir)}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
