import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { type AssetKind, CHARACTER_HITBOX, sanitizeName } from '@oh/shared';
import { classifyPrompt, deriveStats } from '../src/classify.ts';
import { traitsFromAssembly } from '../src/kit/index.ts';
import { checkAsset, checkMetadata, inspectGlb, issueLines } from '../src/bpy/checks.ts';
import { postprocessGlb } from '../src/bpy/post.ts';
import { STARTER_DIR, STARTER_SLUG_RE } from '../src/bpy/starter.ts';

export interface ImportSpec {
  kind: AssetKind;
  slug: string;
  src: string;
  prompt: string;
  name?: string;
  credit: string;
  keywords: string[];
  stats?: Record<string, unknown>;
  sockets?: Record<string, number[]>;
  generator?: string;
  model?: string;
}

function atomic(file: string, data: Uint8Array | string): void {
  writeFileSync(`${file}.tmp`, data);
  renameSync(`${file}.tmp`, file);
}

export async function importStarter(spec: ImportSpec, root = STARTER_DIR): Promise<{ file: string; tris: number; bytes: number; issues: string[] }> {
  if (!STARTER_SLUG_RE.test(spec.slug)) throw new Error(`bad slug ${spec.slug}`);
  const raw = new Uint8Array(readFileSync(spec.src));
  const overrides = spec.stats ?? {};
  const traits = traitsFromAssembly(classifyPrompt(spec.prompt), overrides);
  const stats = spec.kind === 'weapon' ? deriveStats(spec.prompt, traits, overrides, spec.name ?? null) : null;
  const name = sanitizeName(spec.name ?? stats?.name, spec.kind === 'character' ? 'Survivor' : 'Starter Weapon');
  const post = await postprocessGlb(raw, { kind: spec.kind, name, ...(stats ? { weaponClass: stats.weaponClass } : {}), sockets: spec.sockets ?? {} });
  const ins = await inspectGlb(post.glb);
  const issues = [...checkAsset(ins, spec.kind, spec.kind === 'weapon' ? post.attach : null), ...checkMetadata(post.glb)];
  if (issues.some(i => i.fatal)) throw new Error(`${spec.slug}: ${issueLines(issues).join('; ')}`);
  const dir = join(root, spec.kind === 'character' ? 'characters' : 'weapons');
  mkdirSync(dir, { recursive: true });
  const meta: Record<string, unknown> = {
    slug: spec.slug,
    kind: spec.kind,
    name,
    prompt: spec.prompt,
    generator: spec.generator ?? 'bpy',
    model: spec.model ?? '',
    credit: spec.credit,
    keywords: spec.keywords,
    tris: post.tris,
    bytes: post.glb.length,
    size: post.size,
    attach: post.attach,
  };
  if (stats) meta.stats = stats;
  else {
    meta.height = post.height;
    meta.hitbox = CHARACTER_HITBOX;
    meta.sockets = post.sockets;
  }
  atomic(join(dir, `${spec.slug}.glb`), post.glb);
  atomic(join(dir, `${spec.slug}.json`), `${JSON.stringify(meta, null, 2)}\n`);
  return { file: join(dir, `${spec.slug}.glb`), tris: post.tris, bytes: post.glb.length, issues: issueLines(issues) };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { spec: { type: 'string' } } });
  if (!values.spec) {
    console.error('usage: node scripts/starter-import.ts --spec specs.json');
    process.exit(2);
  }
  const specs = JSON.parse(readFileSync(values.spec, 'utf8')) as ImportSpec[];
  for (const s of specs) {
    const r = await importStarter(s);
    console.log(`${s.slug}: ${r.tris} tris, ${(r.bytes / 1024).toFixed(0)} KB${r.issues.length ? `, notes: ${r.issues.join('; ')}` : ''}`);
  }
}
