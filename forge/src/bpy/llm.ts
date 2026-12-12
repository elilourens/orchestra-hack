import Anthropic from '@anthropic-ai/sdk';
import { type KitUsage, kitCallCost } from '../kit/anthropic.ts';
import { Semaphore } from './blender.ts';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface LlmRequest {
  model: string;
  system: string;
  messages: Anthropic.MessageParam[];
  maxTokens: number;
  effort: Effort | null;
  cacheSystem: boolean;
}

export interface LlmReply {
  text: string;
  content: Anthropic.ContentBlock[];
  usage: KitUsage;
  costUsd: number;
  ms: number;
  stopReason: string | null;
  model: string;
  attempts: number;
}

export interface LlmClient {
  call(req: LlmRequest, signal: AbortSignal): Promise<LlmReply>;
}

export interface AnthropicClientOptions {
  apiKey: string;
  baseURL: string;
  timeoutMs: number;
  retries: number;
  backoffMs: number;
  concurrency: number;
  fetch?: typeof fetch;
  onRetry?: (attempt: number, error: string) => void;
}

export class LlmCallError extends Error {
  readonly costUsd: number;
  readonly usage: KitUsage | null;
  constructor(message: string, costUsd = 0, usage: KitUsage | null = null) {
    super(message);
    this.name = 'LlmCallError';
    this.costUsd = costUsd;
    this.usage = usage;
  }
}

export function isRetryable(e: unknown): boolean {
  if (e instanceof Anthropic.APIConnectionError) return true;
  if (e instanceof Anthropic.APIError) {
    const s = e.status ?? 0;
    return s === 408 || s === 409 || s === 429 || s >= 500;
  }
  const msg = e instanceof Error ? e.message : String(e);
  return /ECONNRESET|socket hang up|terminated|network|ETIMEDOUT/i.test(msg);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('aborted'));
      return;
    }
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(t);
      reject(new Error('aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function backoffDelay(attempt: number, baseMs: number): number {
  return Math.min(60_000, baseMs * 2 ** attempt) * (0.75 + Math.random() * 0.5);
}

const semaphores = new Map<number, Semaphore>();

function llmSemaphore(n: number): Semaphore {
  let s = semaphores.get(n);
  if (!s) {
    s = new Semaphore(n);
    semaphores.set(n, s);
  }
  return s;
}

export function usageOf(u: Anthropic.Usage | undefined): KitUsage {
  return {
    inputTokens: u?.input_tokens ?? 0,
    outputTokens: u?.output_tokens ?? 0,
    cacheReadTokens: u?.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u?.cache_creation_input_tokens ?? 0,
  };
}

export function anthropicClient(o: AnthropicClientOptions): LlmClient {
  const client = new Anthropic({ apiKey: o.apiKey, authToken: null, baseURL: o.baseURL, maxRetries: 0, timeout: o.timeoutMs, ...(o.fetch ? { fetch: o.fetch } : {}) });
  const sem = llmSemaphore(o.concurrency);
  return {
    async call(req, signal) {
      const params: Anthropic.MessageStreamParams = {
        model: req.model,
        max_tokens: req.maxTokens,
        system: [{ type: 'text', text: req.system, ...(req.cacheSystem ? { cache_control: { type: 'ephemeral' as const } } : {}) }],
        messages: req.messages,
      };
      if (req.effort) params.output_config = { effort: req.effort };
      let lastError = 'no attempt made';
      for (let attempt = 0; attempt <= o.retries; attempt++) {
        if (attempt > 0) await sleep(backoffDelay(attempt - 1, o.backoffMs), signal);
        const t0 = Date.now();
        try {
          const final = await sem.run(async () => {
            const s = client.messages.stream(params, { signal: AbortSignal.any([signal, AbortSignal.timeout(o.timeoutMs)]) });
            return s.finalMessage();
          });
          const usage = usageOf(final.usage);
          const text = final.content.map(b => (b.type === 'text' ? b.text : '')).join('');
          return { text, content: final.content, usage, costUsd: kitCallCost(req.model, usage), ms: Date.now() - t0, stopReason: final.stop_reason, model: final.model || req.model, attempts: attempt + 1 };
        } catch (e) {
          if (signal.aborted) throw e;
          lastError = e instanceof Error ? e.message : String(e);
          if (!isRetryable(e) || attempt === o.retries) throw new LlmCallError(lastError);
          o.onRetry?.(attempt + 1, lastError);
        }
      }
      throw new LlmCallError(lastError);
    },
  };
}
