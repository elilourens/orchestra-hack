import type Anthropic from '@anthropic-ai/sdk';
import type { AssetKind } from '@oh/shared';
import type { LlmClient } from './llm.ts';
import { RENDER_LABEL, imageBlock, requestText } from './prompt.ts';

export interface JudgeVerdict {
  score: number;
  notes: string[];
  reason: string;
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  ms: number;
}

export interface RenderImage {
  view: string;
  mime: string;
  data: Uint8Array;
}

export function parseVerdict(text: string): { score: number; notes: string[]; reason: string } | null {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]) as Record<string, unknown>;
    const score = Number(o.score);
    if (!Number.isFinite(score)) return null;
    const notes = Array.isArray(o.differences) ? o.differences.filter((x): x is string => typeof x === 'string').map(s => s.slice(0, 200)).slice(0, 6) : [];
    return { score: Math.max(1, Math.min(10, score)), notes, reason: typeof o.reason === 'string' ? o.reason.slice(0, 300) : '' };
  } catch {
    return null;
  }
}

export const JUDGE_SYSTEM =
  'You judge low-poly 3D game assets for a stylised horror shooter. Models are PS2-era style game assets, so judge the design, not polish. Reply with JSON only.';

export function judgeContent(kind: AssetKind, prompt: string, renders: readonly RenderImage[]): Anthropic.ContentBlockParam[] {
  const out: Anthropic.ContentBlockParam[] = [{ type: 'text', text: `${requestText(kind, prompt)}\n\nRenders of the generated model (same lighting, orthographic):` }];
  for (const r of renders) {
    out.push({ type: 'text', text: `Render, ${RENDER_LABEL[r.view] ?? r.view}:` });
    out.push(imageBlock(r.mime, r.data));
  }
  const what = kind === 'character' ? 'a horror survivor or zombie-hunter character' : 'the requested weapon';
  out.push({
    type: 'text',
    text: `Give a fidelity score from 1 to 10: how recognisable it is as ${what}, how many of the requested features are visibly present, whether the parts look coherent and well proportioned, and whether the silhouette reads well. Use the whole scale. Reply with ONLY JSON: {"score": <1-10>, "reason": "<one short line>", "differences": ["<most important fix>", "... up to 5, most important first"]}`,
  });
  return out;
}

export async function judgeRenders(client: LlmClient, model: string, kind: AssetKind, prompt: string, renders: readonly RenderImage[], signal: AbortSignal): Promise<JudgeVerdict> {
  const reply = await client.call({ model, system: JUDGE_SYSTEM, messages: [{ role: 'user', content: judgeContent(kind, prompt, renders) }], maxTokens: 800, effort: null, cacheSystem: false }, signal);
  const v = parseVerdict(reply.text);
  const base = { costUsd: reply.costUsd, tokensIn: reply.usage.inputTokens, tokensOut: reply.usage.outputTokens, ms: reply.ms };
  if (!v) return { score: 0, notes: [], reason: 'judge reply had no JSON', ...base };
  return { ...v, ...base };
}
