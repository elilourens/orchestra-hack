export const MAX_SCRIPT_BYTES = 120_000;

export function extractPython(text: string): string | null {
  const fenced = [...text.matchAll(/```(?:python|py)[ \t]*\r?\n([\s\S]*?)```/g)].map(m => m[1] ?? '');
  const any = fenced.length ? fenced : [...text.matchAll(/```[ \t]*\r?\n([\s\S]*?)```/g)].map(m => m[1] ?? '');
  if (!any.length) return null;
  const best = any.reduce((a, b) => (b.length > a.length ? b : a));
  return best.trim().length ? best : null;
}

export function extractJsonBlock(text: string): Record<string, unknown> | null {
  for (const m of text.matchAll(/```json[ \t]*\r?\n([\s\S]*?)```/g)) {
    try {
      const v = JSON.parse(m[1] ?? '') as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      continue;
    }
  }
  return null;
}

const ALLOWED_IMPORTS = new Set(['bpy', 'bmesh', 'math', 'random', 'mathutils', 'itertools', 'functools', 'collections', 'colorsys', 'numpy']);

const BLOCKED: { re: RegExp; why: string }[] = [
  { re: /__\w+__/, why: 'dunder attribute access' },
  { re: /\b(open|exec|eval|compile|globals|locals|vars|breakpoint|input)\s*\(/, why: 'file, eval or introspection builtins' },
  { re: /\bbpy\s*\.\s*ops\s*\.\s*(wm|script|preferences|text|file|export_\w+|import_\w+|render|sound|image\s*\.\s*(save|open|reload))\b/, why: 'blocked bpy operator' },
  { re: /\bbpy\s*\.\s*(utils|app|msgbus)\b/, why: 'blocked bpy module' },
  { re: /\bbpy\s*\.\s*data\s*\.\s*(texts|libraries|scripts)\b/, why: 'blocked bpy data block' },
  { re: /\.\s*(filepath|filepath_raw|save_render|save)\b\s*[=(]/, why: 'file writes' },
  { re: /\b(os|sys|subprocess|socket|shutil|pathlib|importlib|ctypes|urllib|http|requests|pickle|marshal)\s*\./, why: 'system module access' },
];

export interface ScreenResult {
  ok: boolean;
  problems: string[];
}

export function screenScript(code: string): ScreenResult {
  const problems: string[] = [];
  if (Buffer.byteLength(code, 'utf8') > MAX_SCRIPT_BYTES) problems.push(`script is larger than ${MAX_SCRIPT_BYTES} bytes`);
  const lines = code.split(/\r?\n/);
  lines.forEach((line, i) => {
    const imp = /^\s*import\s+(.+)$/.exec(line);
    if (imp) {
      for (const part of imp[1]!.split(',')) {
        const mod = part.trim().split(/\s+/)[0]!.split('.')[0]!;
        if (mod && !ALLOWED_IMPORTS.has(mod)) problems.push(`line ${i + 1}: import of ${mod} is not allowed`);
      }
    }
    const from = /^\s*from\s+([\w.]+)\s+import\b/.exec(line);
    if (from) {
      const mod = from[1]!.split('.')[0]!;
      if (!ALLOWED_IMPORTS.has(mod)) problems.push(`line ${i + 1}: import from ${mod} is not allowed`);
    }
  });
  for (const b of BLOCKED) {
    const m = b.re.exec(code);
    if (m) problems.push(`${b.why}: "${m[0].slice(0, 40)}"`);
  }
  return { ok: problems.length === 0, problems };
}
