import type Anthropic from '@anthropic-ai/sdk';
import { type AssetKind, type ForgeStage, type WeaponAttach, type WeaponStats, sanitizeName } from '@oh/shared';
import { classifyPrompt, deriveStats } from '../classify.ts';
import { type ForgeEnv, envBool, envInt, envStr, scrubSecrets } from '../env.ts';
import { traitsFromAssembly } from '../kit/index.ts';
import type { ConceptImage, CostLog } from '../types.ts';
import { type CheckIssue, checkAsset, checkMetadata, inspectGlb, issueLines } from './checks.ts';
import { type JudgeVerdict, type RenderImage, judgeRenders } from './judge.ts';
import { type Effort, type LlmClient, type LlmReply, LlmCallError } from './llm.ts';
import { type PostResult, postprocessGlb } from './post.ts';
import { fixContent, firstRoundContent, revisionContent, systemPrompt } from './prompt.ts';
import type { BlenderRunner } from './runner.ts';
import { extractJsonBlock, extractPython, screenScript } from './script.ts';

export const DEFAULT_BPY_MODEL = 'claude-opus-5-5';
export const DEFAULT_JUDGE_MODEL = 'claude-haiku-4-5';
export const RENDER_VIEWS = ['front', 'side', 'back', '34'] as const;

export interface BpyConfig {
  model: string;
  effort: Effort | null;
  maxTokens: number;
  revisions: number;
  fixes: number;
  judge: boolean;
  judgeModel: string;
  judgeMin: number;
  jobBudgetUsd: number;
  deadline?: number;
}

function effortOf(v: string): Effort | null {
  const e = v.toLowerCase();
  return e === 'low' || e === 'medium' || e === 'high' || e === 'xhigh' || e === 'max' ? e : null;
}

export function bpyConfig(env: ForgeEnv): BpyConfig {
  return {
    model: envStr(env, 'FORGE_BPY_MODEL', DEFAULT_BPY_MODEL),
    effort: effortOf(envStr(env, 'FORGE_BPY_EFFORT', 'high')),
    maxTokens: envInt(env, 'FORGE_BPY_MAX_TOKENS', 32000, 2000, 128000),
    revisions: envInt(env, 'FORGE_BPY_ROUNDS', 2, 0, 4),
    fixes: envInt(env, 'FORGE_BPY_FIXES', 2, 0, 4),
    judge: envBool(env, 'FORGE_BPY_JUDGE', true),
    judgeModel: envStr(env, 'FORGE_BPY_JUDGE_MODEL', DEFAULT_JUDGE_MODEL),
    judgeMin: envInt(env, 'FORGE_BPY_JUDGE_MIN', 7, 1, 10),
    jobBudgetUsd: Number(envStr(env, 'FORGE_BPY_JOB_BUDGET_USD', '3')) || 3,
  };
}

export interface PipelineDeps {
  llm: LlmClient;
  judge: LlmClient | null;
  blender: BlenderRunner;
}

export interface PipelineContext {
  env: ForgeEnv;
  signal: AbortSignal;
  costs: CostLog;
  concept: ConceptImage | null;
  log: (msg: string) => void;
  stage: (stage: ForgeStage, message: string, round?: number) => void;
}

export interface Candidate {
  round: number;
  code: string;
  meta: Record<string, unknown>;
  post: PostResult;
  rawGlb: Uint8Array;
  issues: CheckIssue[];
  driverWarnings: string[];
  verdict: JudgeVerdict | null;
  renders: RenderImage[];
}

export interface PipelineResult {
  best: Candidate;
  rounds: number;
  llmCalls: number;
  costUsd: number;
  stats: WeaponStats | null;
  name: string;
}

function fatalCount(c: Candidate): number {
  return c.issues.filter(i => i.fatal).length;
}

export function candidateScore(c: Candidate): number {
  const fatal = fatalCount(c);
  if (fatal) return -fatal;
  const soft = c.issues.length;
  return (c.verdict && c.verdict.score > 0 ? c.verdict.score : 6) - soft * 0.25;
}

export function needsRevision(c: Candidate, cfg: BpyConfig): boolean {
  if (fatalCount(c) > 0) return true;
  if (cfg.judge && c.verdict && c.verdict.score > 0 && c.verdict.score < cfg.judgeMin) return true;
  return false;
}

function weaponStatsFor(prompt: string, meta: Record<string, unknown>): WeaponStats {
  const base = classifyPrompt(prompt);
  const traits = traitsFromAssembly(base, meta);
  const nameHint = typeof meta.name === 'string' ? meta.name : null;
  return deriveStats(prompt, traits, { name: meta.name, weaponClass: traits.weaponClass, fireMode: traits.fireMode, auto: traits.auto }, nameHint);
}

export async function runBpyPipeline(prompt: string, kind: AssetKind, cfg: BpyConfig, deps: PipelineDeps, ctx: PipelineContext): Promise<PipelineResult> {
  const system = systemPrompt(kind);
  let spent = 0;
  let calls = 0;
  let best: Candidate | null = null;
  let lastError = 'no script produced';
  const record = (reply: LlmReply | null, model: string, ok: boolean, note: string, err?: LlmCallError): void => {
    const usd = reply ? reply.costUsd : (err?.costUsd ?? 0);
    spent += usd;
    ctx.costs.record({
      generator: 'bpy',
      model,
      mode: 'live',
      usd,
      ms: reply?.ms ?? 0,
      tokensIn: reply ? reply.usage.inputTokens + reply.usage.cacheReadTokens + reply.usage.cacheWriteTokens : 0,
      tokensOut: reply?.usage.outputTokens ?? 0,
      cached: false,
      ok,
      note,
    });
  };

  const evaluate = async (round: number, code: string, meta: Record<string, unknown>, rawGlb: Uint8Array, sockets: Record<string, number[]>, warnings: string[]): Promise<Candidate> => {
    ctx.stage('checks', `round ${round}: checking the model`, round);
    const weaponClass = kind === 'weapon' ? weaponStatsFor(prompt, meta).weaponClass : undefined;
    const name = sanitizeName(meta.name, kind === 'character' ? 'Survivor' : 'Forged Weapon');
    const post = await postprocessGlb(rawGlb, { kind, name, sockets, ...(weaponClass ? { weaponClass } : {}) });
    const ins = await inspectGlb(post.glb);
    const attach: WeaponAttach | null = kind === 'weapon' ? post.attach : null;
    const issues = [...checkAsset(ins, kind, attach), ...checkMetadata(post.glb)];
    for (const w of warnings) if (/longest axis|not standing|feet should/.test(w)) issues.push({ code: 'bounds', detail: w, fatal: false });
    return { round, code, meta, post, rawGlb, issues, driverWarnings: warnings, verdict: null, renders: [] };
  };

  const writeRound = async (round: number, first: Anthropic.ContentBlockParam[]): Promise<Candidate | null> => {
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: first }];
    for (let attempt = 0; attempt <= cfg.fixes; attempt++) {
      if (spent >= cfg.jobBudgetUsd) {
        lastError = `job budget of $${cfg.jobBudgetUsd} reached`;
        return null;
      }
      ctx.stage(round === 0 && attempt === 0 ? 'script' : attempt > 0 ? 'script' : 'revise', attempt === 0 ? (round === 0 ? 'writing the Blender script' : `revising (round ${round})`) : `fixing the script (attempt ${attempt})`, round);
      let reply: LlmReply;
      calls++;
      try {
        reply = await deps.llm.call({ model: cfg.model, system, messages, maxTokens: cfg.maxTokens, effort: cfg.effort, cacheSystem: true }, ctx.signal);
      } catch (e) {
        const err = e instanceof LlmCallError ? e : new LlmCallError((e as Error).message ?? String(e));
        record(null, cfg.model, false, `r${round} a${attempt} ${scrubSecrets(err.message, ctx.env).slice(0, 120)}`, err);
        if (ctx.signal.aborted) throw e;
        lastError = `model call failed: ${scrubSecrets(err.message, ctx.env).slice(0, 200)}`;
        return null;
      }
      record(reply, reply.model, true, `r${round} a${attempt} ${attempt ? 'fix' : round ? 'revise' : 'write'}`);
      if (reply.stopReason === 'refusal') {
        lastError = 'the model declined the request';
        return null;
      }
      const code = extractPython(reply.text);
      messages.push({ role: 'assistant', content: reply.content as unknown as Anthropic.ContentBlockParam[] });
      if (!code) {
        lastError = `no python code block (stop reason ${reply.stopReason ?? 'unknown'})`;
        messages.push({ role: 'user', content: 'Your reply had no ```python code block. Output the complete script in ONE ```python block, then the ```json block.' });
        continue;
      }
      const meta = extractJsonBlock(reply.text) ?? {};
      const screen = screenScript(code);
      if (!screen.ok) {
        lastError = `script rejected by the sandbox screen: ${screen.problems.join('; ')}`;
        messages.push({ role: 'user', content: fixContent('The sandbox rejected the script before running it.', screen.problems.join('\n')) });
        continue;
      }
      ctx.stage('blender', attempt ? `running the fixed script in Blender` : `running the script in Blender`, round);
      const build = await deps.blender.build(code, kind, ctx.signal);
      if (!build.ok || !build.glb || !build.result) {
        lastError = `Blender: ${build.error}`.slice(0, 300);
        ctx.log(`bpy: round ${round} attempt ${attempt} failed in Blender: ${build.error.slice(0, 160)}`);
        messages.push({ role: 'user', content: fixContent(build.error, build.traceback) });
        continue;
      }
      try {
        return await evaluate(round, code, meta, build.glb, build.result.sockets, build.result.warnings);
      } catch (e) {
        lastError = `post-processing failed: ${(e as Error).message}`.slice(0, 300);
        messages.push({ role: 'user', content: fixContent(lastError, '') });
        continue;
      }
    }
    return null;
  };

  let roundsRun = 0;
  for (let round = 0; round <= cfg.revisions; round++) {
    if (round > 0) {
      if (!best || !needsRevision(best, cfg)) break;
      if (spent >= cfg.jobBudgetUsd) break;
      if (cfg.deadline !== undefined && Date.now() > cfg.deadline) break;
    }
    roundsRun++;
    const content =
      round === 0 || !best
        ? firstRoundContent(kind, prompt, ctx.concept)
        : revisionContent(kind, prompt, {
            round: best.round,
            code: best.code,
            renders: best.renders,
            issues: issueLines(best.issues),
            judgeScore: best.verdict && best.verdict.score > 0 ? best.verdict.score : null,
            judgeNotes: best.verdict?.notes ?? [],
          });
    const cand = await writeRound(round, content);
    if (!cand) continue;
    const moreRounds = round < cfg.revisions;
    const fatal = fatalCount(cand) > 0;
    if ((cfg.judge && deps.judge && !fatal) || (moreRounds && fatal)) {
      ctx.stage('render', `round ${round}: rendering 4 views`, round);
      try {
        cand.renders = await deps.blender.render(cand.rawGlb, RENDER_VIEWS, ctx.signal);
      } catch (e) {
        if (ctx.signal.aborted) throw e;
        ctx.log(`bpy: render failed: ${(e as Error).message}`);
      }
    }
    if (cfg.judge && deps.judge && !fatal && cand.renders.length) {
      ctx.stage('judge', `round ${round}: judging the renders`, round);
      calls++;
      try {
        cand.verdict = await judgeRenders(deps.judge, cfg.judgeModel, kind, prompt, cand.renders, ctx.signal);
        spent += cand.verdict.costUsd;
        ctx.costs.record({ generator: 'bpy', model: cfg.judgeModel, mode: 'live', usd: cand.verdict.costUsd, ms: cand.verdict.ms, tokensIn: cand.verdict.tokensIn, tokensOut: cand.verdict.tokensOut, cached: false, ok: true, note: `r${round} judge ${cand.verdict.score}` });
      } catch (e) {
        if (ctx.signal.aborted) throw e;
        const err = e instanceof LlmCallError ? e : null;
        ctx.costs.record({ generator: 'bpy', model: cfg.judgeModel, mode: 'live', usd: err?.costUsd ?? 0, ms: 0, tokensIn: 0, tokensOut: 0, cached: false, ok: false, note: `r${round} judge failed` });
        ctx.log(`bpy: judge failed: ${scrubSecrets((e as Error).message, ctx.env).slice(0, 160)}`);
      }
    }
    const score = candidateScore(cand);
    ctx.log(`bpy: round ${round} ${cand.post.tris} tris, ${fatalCount(cand)} fatal / ${cand.issues.length} issues, judge ${cand.verdict?.score ?? '-'}, score ${score.toFixed(2)}`);
    if (!best || score > candidateScore(best)) best = cand;
  }
  if (!best) throw new Error(`bpy: ${lastError}`);
  if (fatalCount(best) > 0) throw new Error(`bpy: no valid model: ${issueLines(best.issues.filter(i => i.fatal)).join('; ').slice(0, 300)}`);
  const stats = kind === 'weapon' ? weaponStatsFor(prompt, best.meta) : null;
  const name = stats ? stats.name : sanitizeName(best.meta.name, 'Survivor');
  return { best, rounds: roundsRun, llmCalls: calls, costUsd: Math.round(spent * 1e6) / 1e6, stats, name };
}
