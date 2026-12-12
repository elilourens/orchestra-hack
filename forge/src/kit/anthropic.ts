import Anthropic from '@anthropic-ai/sdk';
import type { ConceptImage } from '../types.ts';
import { kitConceptInstruction, kitSystemPrompt, kitUserPrompt } from './prompt.ts';

export interface KitUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface KitCallResult {
  assembly: unknown;
  raw: string;
  usage: KitUsage;
  ms: number;
  stopReason: string | null;
  model: string;
  costUsd: number;
}

export interface KitCallOptions {
  apiKey: string;
  baseURL: string;
  model: string;
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | null;
  maxTokens: number;
  timeoutMs: number;
  signal: AbortSignal;
  fetch?: typeof fetch;
}

const M = 1e6;
const PRICES: { match: string; in: number; out: number; cr: number; cw: number }[] = [
  { match: 'haiku-4', in: 1 / M, out: 5 / M, cr: 0.1 / M, cw: 1.25 / M },
  { match: 'haiku', in: 0.1 / M, out: 0.5 / M, cr: 0.01 / M, cw: 0.125 / M },
  { match: 'sonnet', in: 2 / M, out: 10 / M, cr: 0.1 / M, cw: 2.5 / M },
  { match: 'opus', in: 4 / M, out: 20 / M, cr: 0.2 / M, cw: 5 / M },
  { match: 'fable', in: 8 / M, out: 40 / M, cr: 0.2 / M, cw: 10 / M },
];

export function kitCallCost(model: string, u: KitUsage): number {
  const p = PRICES.find(x => model.includes(x.match)) ?? PRICES[3]!;
  return u.inputTokens * p.in + u.outputTokens * p.out + u.cacheReadTokens * p.cr + u.cacheWriteTokens * p.cw;
}

type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

function imageMime(m: string): ImageMime {
  return m === 'image/jpeg' || m === 'image/webp' || m === 'image/gif' ? m : 'image/png';
}

export function kitUserContent(prompt: string, concept: ConceptImage | null): Anthropic.ContentBlockParam[] {
  const text = kitUserPrompt(prompt);
  if (!concept) return [{ type: 'text', text }];
  return [
    { type: 'text', text: 'Reference view 1/1: three-quarter view' },
    { type: 'image', source: { type: 'base64', media_type: imageMime(concept.mime), data: Buffer.from(concept.data).toString('base64') } },
    { type: 'text', text: `${kitConceptInstruction()}\n\n${text}` },
  ];
}

export function buildKitRequest(model: string, effort: KitCallOptions['effort'], maxTokens: number, catalogue: string, prompt: string, concept: ConceptImage | null): Anthropic.MessageStreamParams {
  const params: Anthropic.MessageStreamParams = {
    model,
    max_tokens: maxTokens,
    system: [{ type: 'text', text: kitSystemPrompt(catalogue), cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: kitUserContent(prompt, concept) }],
  };
  if (effort) params.output_config = { effort };
  return params;
}

function jsonObjects(text: string): unknown[] {
  const out: unknown[] = [];
  let depth = 0;
  let inStr = false;
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = depth > 0;
    else if (c === '{') {
      if (depth++ === 0) start = i;
    } else if (c === '}' && depth > 0 && --depth === 0) {
      try {
        out.push(JSON.parse(text.slice(start, i + 1)));
      } catch {
        continue;
      }
    }
  }
  return out;
}

export function extractAssembly(text: string): unknown {
  const objs = jsonObjects(text);
  const isAsm = (o: unknown): boolean => !!o && typeof o === 'object' && Array.isArray((o as { parts?: unknown }).parts) && (o as { parts: unknown[] }).parts.some(x => !!x && typeof x === 'object');
  const hit = objs.find(isAsm);
  if (hit) return hit;
  throw new Error(objs.length ? 'reply JSON has no parts array' : 'no JSON object in the reply');
}

export async function callKitModel(opts: KitCallOptions, params: Anthropic.MessageStreamParams): Promise<KitCallResult> {
  const client = new Anthropic({
    apiKey: opts.apiKey,
    authToken: null,
    baseURL: opts.baseURL,
    maxRetries: 1,
    timeout: opts.timeoutMs,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
  const t0 = Date.now();
  const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(opts.timeoutMs)]);
  const stream = client.messages.stream(params, { signal });
  const final = await stream.finalMessage();
  const raw = final.content.map(b => (b.type === 'text' ? b.text : '')).join('');
  const u = final.usage;
  const usage: KitUsage = {
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
  };
  const ms = Date.now() - t0;
  const costUsd = kitCallCost(opts.model, usage);
  if (final.stop_reason === 'refusal') {
    const err = new KitCallError('the model declined the request', usage, ms, costUsd);
    throw err;
  }
  let assembly: unknown;
  try {
    assembly = extractAssembly(raw);
  } catch (e) {
    throw new KitCallError(`${(e as Error).message}${final.stop_reason === 'max_tokens' ? ' (hit max_tokens)' : ''}`, usage, ms, costUsd);
  }
  return { assembly, raw, usage, ms, stopReason: final.stop_reason, model: final.model || opts.model, costUsd };
}

export class KitCallError extends Error {
  readonly usage: KitUsage;
  readonly ms: number;
  readonly costUsd: number;
  constructor(message: string, usage: KitUsage, ms: number, costUsd: number) {
    super(message);
    this.name = 'KitCallError';
    this.usage = usage;
    this.ms = ms;
    this.costUsd = costUsd;
  }
}
