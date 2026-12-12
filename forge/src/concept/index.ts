import { createHash } from 'node:crypto';
import { type ForgeEnv, envInt, envStr, scrubSecrets, stripControl } from '../env.ts';
import { Canvas, encodePng, imageMimeOf, type RGB8 } from '../geometry/png.ts';
import type { ConceptImage, CostLog } from '../types.ts';

export type ConceptProvider = 'openai' | 'fal' | 'mock' | 'off';

export interface ConceptStatus {
  provider: ConceptProvider;
  available: boolean;
  reason: string;
}

export const DEFAULT_OPENAI_IMAGE_MODEL = 'gpt-image-2.6-flare';
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_FAL_IMAGE_MODEL = 'fal-ai/flux/schnell';
export const DEFAULT_FAL_RUN_URL = 'https://fal.run';

export function conceptStatus(env: ForgeEnv, mock: boolean): ConceptStatus {
  const raw = envStr(env, 'FORGE_CONCEPT_PROVIDER', '').toLowerCase();
  if (raw === 'off' || raw === '0' || raw === 'none') return { provider: 'off', available: false, reason: 'FORGE_CONCEPT_PROVIDER=off' };
  if (mock || raw === 'mock') return { provider: 'mock', available: true, reason: 'mock concept image (generated PNG)' };
  const wantFal = raw === 'fal' || (raw === '' && !env.keys.openai && Boolean(env.keys.fal));
  if (wantFal) {
    if (!env.keys.fal) return { provider: 'fal', available: false, reason: 'no FAL_KEY in forge.env' };
    return { provider: 'fal', available: true, reason: `${envStr(env, 'FORGE_CONCEPT_FAL_MODEL', DEFAULT_FAL_IMAGE_MODEL)} (${envStr(env, 'FORGE_CONCEPT_MODE', 'hero')})` };
  }
  if (!env.keys.openai) return { provider: 'openai', available: false, reason: 'no OPENAI_API_KEY in forge.env' };
  return { provider: 'openai', available: true, reason: `${envStr(env, 'FORGE_CONCEPT_MODEL', DEFAULT_OPENAI_IMAGE_MODEL)} (${envStr(env, 'FORGE_CONCEPT_MODE', 'hero')})` };
}

const PS2_STYLE =
  'Style: a 3D model rendered from a PlayStation 2 era game: low polygon count, chunky exaggerated proportions, faceted hard-edged shapes made of simple boxes, wedges and cylinders, ' +
  'flat colour blocking with only 4 to 6 colours, simple soft shading. Clean sharp edges, not pixelated. Evenly lit, no cast shadows, no reflections, no glow haze.';

const NO_JUNK =
  'Absolutely no text, letters, numbers, logos, brand names, watermarks, signatures or UI. No hands, no people holding it, no scenery, no extra props. Original design, not based on any existing franchise or product.';

function clean(subject: string): string {
  return stripControl(subject)
    .replace(/["`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
}

export function buildHeroPrompt(subject: string): string {
  return [
    `Game asset concept render of a first-person-shooter weapon: ${clean(subject)}.`,
    'The weapon alone, centred, in a three-quarter view from slightly above, muzzle pointing to the left and slightly toward the viewer, the whole weapon visible with a margin around it.',
    'Background: one flat seamless mid-grey, nothing else. Silhouette clarity first: body, barrel, grip, stock, magazine, sights and ornaments as clearly separated chunky shapes with strong value contrast.',
    PS2_STYLE,
    NO_JUNK,
  ].join('\n');
}

export function buildSheetPrompt(subject: string): string {
  return [
    `Weapon concept and model reference sheet for a game: ${clean(subject)}.`,
    'Layout: ONE weapon shown twice on a single wide canvas: on the left a strict orthographic SIDE profile (muzzle pointing left, perfectly horizontal), on the right a three-quarter view of the same weapon, same scale.',
    'Background: one flat seamless mid-grey, nothing else. Separate every major part as a clearly distinct chunky shape with strong value contrast.',
    PS2_STYLE,
    NO_JUNK,
  ].join('\n');
}

function palette(prompt: string): RGB8[] {
  const h = createHash('sha256').update(prompt).digest();
  const hue = (h[0]! / 255) * 360;
  const hsl = (hh: number, s: number, l: number): RGB8 => {
    const k = (n: number) => (n + hh / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
    return [f(0), f(8), f(4)];
  };
  return [hsl(hue, 0.15, 0.22), hsl(hue, 0.2, 0.42), hsl(hue, 0.35, 0.62), hsl((hue + 150) % 360, 0.75, 0.55)];
}

export function mockConceptPng(prompt: string, size = 96): Uint8Array {
  const [dark, mid, light, accent] = palette(prompt);
  const rnd = createHash('sha256').update(`shape|${prompt}`).digest();
  const c = new Canvas(size, size, [128, 128, 128]);
  const s = size / 96;
  const bw = (34 + (rnd[1]! % 12)) * s;
  c.rect(26 * s, 38 * s, bw, 12 * s, mid!);
  c.rect(26 * s - 22 * s, 41 * s, 22 * s, 5 * s, dark!);
  c.rect(26 * s + bw * 0.55, 50 * s, 8 * s, 22 * s, dark!);
  c.rect(26 * s + bw, 40 * s, 16 * s, 14 * s, light!);
  c.ellipse(26 * s + bw * 0.3, 36 * s, 6 * s, 3 * s, accent!);
  return encodePng(size, size, c.data);
}

function openaiCostFromUsage(usage: unknown): number | undefined {
  const u = usage as { input_tokens_details?: { text_tokens?: number; image_tokens?: number }; output_tokens?: number } | undefined;
  if (!u || typeof u.output_tokens !== 'number') return undefined;
  const textIn = u.input_tokens_details?.text_tokens ?? 0;
  const imgIn = u.input_tokens_details?.image_tokens ?? 0;
  return (textIn * 5 + imgIn * 8 + u.output_tokens * 30) / 1_000_000;
}

const PRICE_BY_QUALITY: Record<string, number> = { low: 0.02, medium: 0.034, high: 0.041, auto: 0.034 };

function apiMessage(body: unknown): string {
  const e = (body as { error?: { message?: unknown; code?: unknown } } | undefined)?.error;
  const msg = typeof e?.message === 'string' ? e.message : '';
  const code = typeof e?.code === 'string' ? `${e.code}: ` : '';
  return (code + msg).slice(0, 200);
}

export interface OpenAiImageOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  size: string;
  quality: string;
  format: 'png' | 'jpeg' | 'webp';
  signal: AbortSignal;
  fetch?: typeof fetch;
}

export async function openaiImage(prompt: string, o: OpenAiImageOptions): Promise<{ bytes: Uint8Array; mime: string; model: string; costUsd: number }> {
  const f = o.fetch ?? fetch;
  const body: Record<string, unknown> = { model: o.model, prompt, n: 1, size: o.size, quality: o.quality, output_format: o.format, background: 'opaque' };
  if (o.format !== 'png') body.output_compression = 85;
  const res = await f(`${o.baseUrl}/images/generations`, {
    method: 'POST',
    headers: { authorization: `Bearer ${o.apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: o.signal,
  });
  const text = await res.text();
  let json: Record<string, unknown> | undefined;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = undefined;
  }
  if (!res.ok) throw new Error(`openai images ${res.status}: ${apiMessage(json) || text.slice(0, 120).replace(/\s+/g, ' ')}`);
  const item = (json?.data as { b64_json?: string; url?: string }[] | undefined)?.[0];
  let bytes: Uint8Array;
  if (item?.b64_json) bytes = new Uint8Array(Buffer.from(item.b64_json, 'base64'));
  else if (item?.url && item.url.startsWith('https://')) {
    const img = await f(item.url, { signal: o.signal });
    if (!img.ok) throw new Error(`openai image download ${img.status}`);
    bytes = new Uint8Array(await img.arrayBuffer());
  } else throw new Error('openai images: response had no image');
  const mime = imageMimeOf(bytes) ?? `image/${o.format}`;
  return { bytes, mime, model: typeof json?.model === 'string' && json.model ? json.model : o.model, costUsd: openaiCostFromUsage(json?.usage) ?? PRICE_BY_QUALITY[o.quality] ?? 0.034 };
}

export interface FalImageOptions {
  key: string;
  runUrl: string;
  model: string;
  imageSize: string;
  signal: AbortSignal;
  fetch?: typeof fetch;
}

const FAL_PRICE_BY_MODEL: Record<string, number> = { 'fal-ai/flux/schnell': 0.003, 'fal-ai/flux/dev': 0.025, 'fal-ai/flux-pro/v1.1': 0.04 };

export async function falImage(prompt: string, o: FalImageOptions): Promise<{ bytes: Uint8Array; mime: string; model: string; costUsd: number }> {
  const f = o.fetch ?? fetch;
  const res = await f(`${o.runUrl.replace(/\/+$/, '')}/${o.model}`, {
    method: 'POST',
    headers: { authorization: `Key ${o.key}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ prompt, image_size: o.imageSize, num_images: 1, output_format: 'jpeg', enable_safety_checker: true }),
    signal: o.signal,
  });
  const text = await res.text();
  let json: Record<string, unknown> | undefined;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = undefined;
  }
  if (!res.ok) throw new Error(`fal image ${res.status}: ${JSON.stringify(json?.detail ?? json?.error ?? text.slice(0, 120)).slice(0, 200)}`);
  const url = (json?.images as { url?: string }[] | undefined)?.[0]?.url;
  if (!url || !(url.startsWith('https://') || url.startsWith('data:'))) throw new Error('fal image: response had no image');
  let bytes: Uint8Array;
  if (url.startsWith('data:')) bytes = new Uint8Array(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  else {
    const img = await f(url, { signal: o.signal });
    if (!img.ok) throw new Error(`fal image download ${img.status}`);
    bytes = new Uint8Array(await img.arrayBuffer());
  }
  return { bytes, mime: imageMimeOf(bytes) ?? 'image/jpeg', model: o.model, costUsd: FAL_PRICE_BY_MODEL[o.model] ?? 0.03 };
}

export interface ConceptRequest {
  env: ForgeEnv;
  mock: boolean;
  signal: AbortSignal;
  costs: CostLog;
  log: (msg: string) => void;
  fetch?: typeof fetch;
}

export async function generateConcept(prompt: string, req: ConceptRequest): Promise<ConceptImage | null> {
  const st = conceptStatus(req.env, req.mock);
  if (!st.available) return null;
  const t0 = Date.now();
  if (st.provider === 'mock') {
    const data = mockConceptPng(prompt, envInt(req.env, 'FORGE_CONCEPT_MOCK_SIZE', 96, 32, 1024));
    req.costs.record({ generator: 'concept', model: 'mock-concept', mode: 'mock', usd: 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
    return { mime: 'image/png', data, provider: 'mock', model: 'mock-concept', costUsd: 0 };
  }
  const env = req.env;
  const mode = envStr(env, 'FORGE_CONCEPT_MODE', 'hero');
  if (st.provider === 'fal') {
    const falModel = envStr(env, 'FORGE_CONCEPT_FAL_MODEL', DEFAULT_FAL_IMAGE_MODEL);
    const signalFal = AbortSignal.any([req.signal, AbortSignal.timeout(envInt(env, 'FORGE_CONCEPT_TIMEOUT_MS', 60000, 1000, 600000))]);
    try {
      req.log(`concept: ${falModel} (${mode})`);
      const r = await falImage(mode === 'single' ? buildSheetPrompt(prompt) : buildHeroPrompt(prompt), {
        key: env.keys.fal!,
        runUrl: envStr(env, 'FORGE_FAL_RUN_URL', DEFAULT_FAL_RUN_URL),
        model: falModel,
        imageSize: envStr(env, 'FORGE_CONCEPT_FAL_SIZE', mode === 'single' ? 'landscape_16_9' : 'square_hd'),
        signal: signalFal,
        ...(req.fetch ? { fetch: req.fetch } : {}),
      });
      req.costs.record({ generator: 'concept', model: r.model, mode: 'live', usd: r.costUsd, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
      return { mime: r.mime, data: r.bytes, provider: 'fal', model: r.model, costUsd: r.costUsd };
    } catch (e) {
      const msg = scrubSecrets((e as Error).message ?? String(e), env).slice(0, 200);
      req.costs.record({ generator: 'concept', model: falModel, mode: 'live', usd: 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: false, ok: false, note: msg });
      req.log(`concept: skipped (${msg})`);
      return null;
    }
  }
  const model = envStr(env, 'FORGE_CONCEPT_MODEL', DEFAULT_OPENAI_IMAGE_MODEL);
  const fmt = envStr(env, 'FORGE_CONCEPT_FORMAT', 'jpeg');
  const format: 'png' | 'jpeg' | 'webp' = fmt === 'png' || fmt === 'webp' ? fmt : 'jpeg';
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(envInt(env, 'FORGE_CONCEPT_TIMEOUT_MS', 60000, 1000, 600000))]);
  try {
    req.log(`concept: ${model} (${mode})`);
    const r = await openaiImage(mode === 'single' ? buildSheetPrompt(prompt) : buildHeroPrompt(prompt), {
      apiKey: env.keys.openai!,
      baseUrl: envStr(env, 'FORGE_OPENAI_BASE_URL', DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, ''),
      model,
      size: envStr(env, 'FORGE_CONCEPT_SIZE', mode === 'single' ? '1536x1024' : '1024x1024'),
      quality: envStr(env, 'FORGE_CONCEPT_QUALITY', 'low'),
      format,
      signal,
      ...(req.fetch ? { fetch: req.fetch } : {}),
    });
    req.costs.record({ generator: 'concept', model: r.model, mode: 'live', usd: r.costUsd, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
    return { mime: r.mime, data: r.bytes, provider: 'openai', model: r.model, costUsd: r.costUsd };
  } catch (e) {
    const msg = scrubSecrets((e as Error).message ?? String(e), env).slice(0, 200);
    req.costs.record({ generator: 'concept', model, mode: 'live', usd: 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: false, ok: false, note: msg });
    req.log(`concept: skipped (${msg})`);
    return null;
  }
}
