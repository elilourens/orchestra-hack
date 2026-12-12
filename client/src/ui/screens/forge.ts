import '../styles/forge.css';
import type { ForgeEvent, GenerateResult, GeneratorId } from '@oh/shared';
import { DEFAULT_GENERATOR, normalizePrompt } from '@oh/shared';
import { h } from '../core/h.ts';
import type { NavParams, Screen, UiContext } from '../context.ts';
import type { OwnedWeapon } from '../bridge/types.ts';
import { alertBox, button, chip, region, statBar, steps, type StepState } from '../components/kit.ts';
import { screenShell } from './shell.ts';
import { CLASS_LABELS, statRows } from './forgeStats.ts';
import { buildPlaceholderWeapon, Preview } from '../three/preview.ts';

export const FORGE_SUGGESTIONS = [
  'haunted espresso machine gun',
  'rusty bone saw shotgun',
  'candle-lit revolver that whispers',
  'frostbitten butcher sniper',
  'pumpkin mortar launcher',
  'teething-ring SMG',
];

export const STAGES = [
  { id: 'accepted', label: 'Accepted' },
  { id: 'concept', label: 'Concept' },
  { id: 'generating', label: 'Generating' },
  { id: 'fitting', label: 'Fitting' },
  { id: 'done', label: 'Done' },
] as const;

export type StageId = (typeof STAGES)[number]['id'];

export function stageOf(message: string): StageId | null {
  const m = message.toLowerCase();
  if (/^done\b/.test(m)) return 'fitting';
  if (/\bfit|snap|optimi|normali|re-?cent/.test(m)) return 'fitting';
  if (/^(kit|bpy|img3d|fal|primitives)\b|generating|asking|replied|assembl|mesh|sketch|stitch/.test(m)) return 'generating';
  if (/concept|paint/.test(m)) return 'concept';
  if (/accepted|queued|start/.test(m)) return 'accepted';
  return null;
}

export function stepStates(current: StageId, outcome: 'running' | 'done' | 'error'): Record<string, StepState> {
  const idx = STAGES.findIndex(s => s.id === current);
  const out: Record<string, StepState> = {};
  STAGES.forEach((s, i) => {
    if (outcome === 'done') out[s.id] = 'done';
    else if (i < idx) out[s.id] = 'done';
    else if (i === idx) out[s.id] = outcome === 'error' ? 'error' : 'active';
    else out[s.id] = 'todo';
  });
  return out;
}

export function prettyStatus(message: string): string {
  const t = message.trim().replace(/\s+/g, ' ');
  return t ? t[0]!.toUpperCase() + t.slice(1) : '';
}

type Phase = 'idle' | 'forging' | 'result' | 'error' | 'cancelled';

function isAbort(e: unknown): boolean {
  return e instanceof Error && (e.name === 'AbortError' || /abort|cancel/i.test(e.message));
}

export function forgeScreen(ctx: UiContext): Screen {
  let phase: Phase = 'idle';
  let controller: AbortController | null = null;
  let token = 0;
  let stage: StageId = 'accepted';
  let result: GenerateResult | null = null;
  let kept: OwnedWeapon | null = null;
  let lastPrompt = '';
  let errorMsg = '';
  let healthLoaded = false;
  let cacheTimer: ReturnType<typeof setTimeout> | null = null;
  let cacheToken = 0;

  const preview = new Preview({ label: 'Weapon preview', testid: 'forge-preview', defaultYaw: Math.PI / 2 - 0.35, defaultPitch: 0.2, turntable: true });
  const previewCaption = h('p', { class: 'ui-hint ui-forge-caption', testid: 'forge-preview-caption' }, 'Your weapon appears here.');

  const prompt = h('textarea', { class: 'ui-textarea', id: 'forge-prompt', testid: 'forge-prompt', rows: '3', maxlength: '400', placeholder: 'A shotgun carved from a church pew, loaded with rusted nails', spellcheck: 'true', 'data-autofocus': '' });
  const cacheSlot = h('div', { class: 'ui-forge-cache', 'aria-live': 'polite' });
  const generator = h('select', { class: 'ui-select', id: 'forge-generator', testid: 'forge-generator' }, h('option', { value: DEFAULT_GENERATOR }, `${DEFAULT_GENERATOR} (default)`));
  const generatorHint = h('span', { class: 'ui-hint', testid: 'forge-generator-hint' }, 'Checking the forge service…');
  const advancedBody = h('div', { class: 'ui-field ui-disclosure-body', hidden: true }, h('label', { class: 'ui-label', for: 'forge-generator' }, 'Generator'), generator, generatorHint);
  const advanced = h('details', { class: 'ui-disclosure', testid: 'forge-advanced' }, h('summary', { class: 'ui-disclosure-summary', testid: 'forge-advanced-toggle' }, 'Advanced'), advancedBody);
  advanced.addEventListener('toggle', () => {
    advancedBody.hidden = !advanced.open;
  });

  const submit = button({ label: 'Forge', icon: 'anvil', testid: 'forge-submit', variant: 'primary', size: 'lg', kbd: 'Ctrl ⏎', onClick: () => start(prompt.value) });
  const suggestions = h(
    'div',
    { class: 'ui-row ui-forge-suggestions', role: 'group', 'aria-label': 'Suggestions' },
    FORGE_SUGGESTIONS.map((s, i) =>
      h(
        'button',
        {
          type: 'button',
          class: 'ui-chip',
          testid: `forge-suggestion-${i + 1}`,
          onclick: () => {
            prompt.value = s;
            syncSubmit();
            checkCache();
            prompt.focus();
          },
        },
        s,
      ),
    ),
  );

  const stepper = steps(STAGES, 'forge-steps');
  const status = h('p', { class: 'ui-forge-status', testid: 'forge-status', 'aria-live': 'polite' }, 'Waiting for a prompt.');
  const progressBody = h('div', { class: 'ui-stack', 'data-gap': '3' });
  const progress = region('Progress', stepper.el, status, progressBody);
  progress.dataset.testid = 'forge-progress';

  const actions = h('div', { class: 'ui-stack', 'data-gap': '3', testid: 'forge-actions' });
  const actionsRegion = region('Result', actions);

  const statsBody = h('div', { class: 'ui-stack', 'data-gap': '3' });
  const statsRegion = region('Stats', statsBody);
  statsRegion.dataset.testid = 'forge-stats';

  const turntableBtn = button({ label: 'Turntable', icon: 'rotate', testid: 'forge-turntable', size: 'sm', onClick: () => setTurntable(!preview.turntable()) });
  const resetBtn = button({ label: 'Reset view', icon: 'target', testid: 'forge-reset-view', size: 'sm', onClick: () => preview.resetView() });
  const previewRegion = region('Preview', h('div', { class: 'ui-preview-frame' }, preview.el), h('div', { class: 'ui-row ui-preview-tools' }, turntableBtn, resetBtn, h('span', { class: 'ui-spacer' }), previewCaption));

  const setTurntable = (on: boolean) => {
    preview.setTurntable(on);
    turntableBtn.setAttribute('aria-pressed', String(on));
  };

  const syncSubmit = () => {
    const empty = prompt.value.trim().length < 3;
    submit.disabled = phase === 'forging' || empty;
  };

  prompt.addEventListener('input', () => {
    syncSubmit();
    checkCache();
  });
  prompt.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (!submit.disabled) start(prompt.value);
    }
  });

  const checkCache = () => {
    if (cacheTimer) clearTimeout(cacheTimer);
    cacheToken += 1;
    const my = cacheToken;
    const text = prompt.value;
    cacheTimer = setTimeout(async () => {
      if (!normalizePrompt(text)) {
        cacheSlot.replaceChildren();
        return;
      }
      const hit = await ctx.bridge.promptCache(text).catch(() => null);
      if (my !== cacheToken) return;
      cacheSlot.replaceChildren(
        hit
          ? h(
              'p',
              { class: 'ui-forge-cachehit', testid: 'forge-cache-hit' },
              chip(`Forged before by ${hit.by} · ${hit.uses} ${hit.uses === 1 ? 'use' : 'uses'}`, 'amber'),
              h('span', { class: 'ui-hint' }, 'Forging it again replays the cached weapon at once.'),
            )
          : '',
      );
    }, 250);
  };

  const loadHealth = async () => {
    if (healthLoaded) return;
    healthLoaded = true;
    const health = await ctx.bridge.forgeHealth().catch(() => null);
    if (!health) {
      generator.replaceChildren(h('option', { value: DEFAULT_GENERATOR }, 'Built-in mock'));
      generatorHint.textContent = 'Forge service offline. The built-in mock forge is used.';
      return;
    }
    const avail = health.generators.filter(g => g.available);
    generator.replaceChildren(...avail.map(g => h('option', { value: g.id, selected: g.id === DEFAULT_GENERATOR }, `${g.id} (${g.mode})`)));
    if (!avail.length) generator.append(h('option', { value: DEFAULT_GENERATOR }, DEFAULT_GENERATOR));
    generatorHint.textContent = health.mock ? 'Mock mode: free, instant, deterministic.' : 'Live mode: each forge costs real money.';
  };

  const showWeapon = async (r: GenerateResult | null, my: number) => {
    if (!r) {
      preview.setObject(buildPlaceholderWeapon('rifle', true));
      previewCaption.textContent = 'Your weapon appears here.';
      return;
    }
    if (!r.glbUrl) {
      preview.setObject(buildPlaceholderWeapon(r.stats.weaponClass));
      previewCaption.textContent = 'Stand-in model (no mesh from the mock forge).';
      return;
    }
    previewCaption.textContent = 'Loading model…';
    try {
      const obj = await preview.loadGlb(ctx.bridge.assetUrl(r.glbUrl));
      if (my !== token) return;
      preview.setObject(obj);
      previewCaption.textContent = `${r.tris.toLocaleString()} triangles · ${r.generator} (${r.mode})`;
    } catch {
      if (my !== token) return;
      preview.setObject(buildPlaceholderWeapon(r.stats.weaponClass));
      previewCaption.textContent = 'The model did not load, showing a stand-in.';
    }
  };

  const renderStats = () => {
    if (!result) {
      statsBody.replaceChildren(
        h(
          'div',
          { class: 'ui-forge-empty', testid: 'forge-stats-empty' },
          h('p', { class: 'ui-dim' }, 'Stats appear when the forge is done. Bars show where the weapon sits in its class (shaded) and the class default (tick).'),
          button({ label: 'Write a prompt', icon: 'anvil', testid: 'forge-stats-empty-cta', onClick: () => prompt.focus() }),
        ),
      );
      return;
    }
    const s = result.stats;
    statsBody.replaceChildren(
      h(
        'div',
        { class: 'ui-forge-statshead' },
        h('h2', { class: 'ui-forge-weaponname ui-display', testid: 'forge-weapon-name' }, s.name),
        h('div', { class: 'ui-row', 'data-gap': '1' }, chip(CLASS_LABELS[s.weaponClass], 'blood', 'forge-weapon-class'), chip(s.fireMode === 'projectile' ? 'Projectile' : 'Hitscan'), chip(s.auto ? 'Automatic' : 'Semi-auto'), result.cached ? chip('Cached', 'amber', 'forge-result-cached') : null),
      ),
      h(
        'div',
        { class: 'ui-stack', 'data-gap': '1' },
        statRows(s).map(r => statBar({ label: r.label, value: r.value, display: r.display, lo: r.lo, hi: r.hi, bandLo: r.bandLo, bandHi: r.bandHi, avg: r.avg, tone: r.tone, testid: `forge-stat-${r.key}` })),
      ),
      h('p', { class: 'ui-hint' }, 'Green beats the class default, red falls short. The server re-balances every weapon, so these are final.'),
    );
  };

  const keep = async (btn: HTMLButtonElement) => {
    if (!result) return;
    btn.disabled = true;
    btn.lastChild!.textContent = 'Keeping…';
    try {
      kept = await ctx.bridge.keepWeapon(result);
      ctx.toast(`Kept ${kept.name}. It is in your inventory.`, 'ok');
      renderActions();
      actionsRegion.classList.remove('ui-pulse');
      void actionsRegion.offsetWidth;
      actionsRegion.classList.add('ui-pulse');
    } catch (e) {
      ctx.toast((e as Error).message || 'Could not keep that weapon.', 'error');
      btn.disabled = false;
      btn.lastChild!.textContent = 'Keep';
    }
  };

  const renderActions = () => {
    actionsRegion.hidden = phase !== 'result';
    if (phase !== 'result' || !result) {
      actions.replaceChildren();
      return;
    }
    if (kept) {
      const w = kept;
      actions.replaceChildren(
        h('p', { class: 'ui-dim', testid: 'forge-kept' }, `${w.name} is yours. Equip it now or forge another.`),
        h(
          'div',
          { class: 'ui-row' },
          button({
            label: 'Equip as primary',
            icon: 'check',
            testid: 'forge-equip',
            variant: 'primary',
            onClick: async e => {
              const b = e.currentTarget as HTMLButtonElement;
              b.disabled = true;
              try {
                await ctx.bridge.equip('primary', w.id);
                ctx.toast(`${w.name} equipped as primary.`, 'ok');
              } catch (err) {
                ctx.toast((err as Error).message, 'error');
              } finally {
                b.disabled = false;
              }
            },
          }),
          button({ label: 'Go to loadout', icon: 'grid', testid: 'forge-goto-loadout', onClick: () => ctx.go('loadout', { tab: 'weapons' }) }),
          button({ label: 'Forge another', icon: 'plus', testid: 'forge-new', variant: 'ghost', onClick: () => discard() }),
        ),
      );
      return;
    }
    const keepBtn = button({ label: 'Keep', icon: 'check', testid: 'forge-keep', variant: 'primary', onClick: e => keep(e.currentTarget as HTMLButtonElement) });
    actions.replaceChildren(
      h('p', { class: 'ui-dim' }, 'Keep it to add it to your inventory, change the prompt and forge again, or throw it away.'),
      h(
        'div',
        { class: 'ui-row' },
        keepBtn,
        button({ label: 'Reprompt', icon: 'refresh', testid: 'forge-reprompt', onClick: () => reprompt() }),
        button({ label: 'Discard', icon: 'trash', testid: 'forge-discard', variant: 'danger', onClick: () => discard() }),
      ),
    );
  };

  const renderProgress = () => {
    progress.hidden = phase === 'idle';
    if (phase === 'forging') {
      stepper.set(stepStates(stage, 'running'));
      progressBody.replaceChildren(h('div', { class: 'ui-row' }, h('span', { class: 'ui-spinner', 'aria-hidden': 'true' }), h('span', { class: 'ui-dim ui-forge-working' }, 'The forge is working. You can cancel at any time.'), button({ label: 'Cancel', icon: 'stop', testid: 'forge-cancel', variant: 'secondary', onClick: () => cancel() })));
    } else if (phase === 'result') {
      stepper.set(stepStates('done', 'done'));
      progressBody.replaceChildren();
    } else if (phase === 'error') {
      stepper.set(stepStates(stage, 'error'));
      progressBody.replaceChildren(alertBox(errorMsg || 'The forge failed.', { label: 'Retry', testid: 'forge-retry', onClick: () => start(lastPrompt) }, 'forge-error'));
    } else if (phase === 'cancelled') {
      stepper.set(stepStates(stage, 'running'));
      stepper.el.querySelectorAll<HTMLElement>('[data-state="active"]').forEach(li => (li.dataset.state = 'todo'));
      progressBody.replaceChildren(
        h('div', { class: 'ui-row', testid: 'forge-cancelled' }, h('p', { class: 'ui-dim ui-forge-working' }, 'Forging stopped. Your prompt is still here.'), button({ label: 'Forge again', icon: 'anvil', testid: 'forge-again', variant: 'primary', onClick: () => start(lastPrompt) })),
      );
    } else {
      progressBody.replaceChildren();
    }
  };

  const render = () => {
    syncSubmit();
    renderProgress();
    renderActions();
    renderStats();
  };

  const start = async (text: string) => {
    const p = text.trim();
    if (p.length < 3 || phase === 'forging') return;
    controller?.abort();
    controller = new AbortController();
    token += 1;
    const my = token;
    lastPrompt = p;
    prompt.value = p;
    phase = 'forging';
    stage = 'accepted';
    errorMsg = '';
    status.textContent = 'Sending the prompt…';
    render();
    const onEvent = (ev: ForgeEvent) => {
      if (my !== token) return;
      if (ev.type === 'status') {
        const s = stageOf(ev.message);
        if (s && STAGES.findIndex(x => x.id === s) > STAGES.findIndex(x => x.id === stage)) stage = s;
        status.textContent = prettyStatus(ev.message);
        stepper.set(stepStates(stage, 'running'));
      } else if (ev.type === 'error') {
        status.textContent = prettyStatus(ev.message);
      }
    };
    const gen = generator.value as GeneratorId;
    try {
      const r = await ctx.bridge.forgeWeapon({ prompt: p, generator: gen }, { onEvent }, controller.signal);
      if (my !== token) return;
      result = r;
      kept = null;
      phase = 'result';
      status.textContent = r.cached ? `Done: replayed from the cache in ${r.ms} ms.` : `Done in ${(r.ms / 1000).toFixed(1)} s.`;
      render();
      void showWeapon(r, my);
      checkCache();
    } catch (e) {
      if (my !== token) return;
      if (isAbort(e) || controller?.signal.aborted) {
        phase = 'cancelled';
        status.textContent = 'Cancelled.';
      } else {
        phase = 'error';
        errorMsg = (e as Error).message || 'The forge failed.';
        status.textContent = 'Failed.';
      }
      render();
    } finally {
      if (my === token) controller = null;
    }
  };

  const cancel = () => {
    controller?.abort();
  };

  const reprompt = () => {
    if (result) prompt.value = result.prompt;
    prompt.focus();
    prompt.setSelectionRange(prompt.value.length, prompt.value.length);
    status.textContent = 'Edit the prompt and forge again. This weapon stays until you keep or discard it.';
  };

  const discard = () => {
    token += 1;
    result = null;
    kept = null;
    phase = 'idle';
    status.textContent = 'Waiting for a prompt.';
    render();
    void showWeapon(null, token);
    prompt.focus();
  };

  const body = h(
    'div',
    { class: 'ui-forge-grid' },
    h(
      'div',
      { class: 'ui-forge-col' },
      region(
        'Describe your weapon',
        h('div', { class: 'ui-field' }, h('label', { class: 'ui-label', for: 'forge-prompt' }, 'Prompt'), prompt, h('span', { class: 'ui-hint' }, 'Name a class (pistol, SMG, rifle, shotgun, sniper, launcher) to steer it. Balance is automatic.')),
        cacheSlot,
        suggestions,
        advanced,
        h('div', { class: 'ui-forge-submit' }, submit),
      ),
      progress,
      actionsRegion,
    ),
    h('div', { class: 'ui-forge-col' }, previewRegion, statsRegion),
  );

  const el = screenShell(ctx, { title: 'Weapon forge', testid: 'forge', body, wide: true });
  void showWeapon(null, token);
  render();
  setTurntable(true);

  return {
    el,
    enter(params: NavParams) {
      if (params.prompt) {
        prompt.value = params.prompt;
        checkCache();
      }
      syncSubmit();
      setTurntable(ctx.reducedMotion() ? false : preview.turntable());
      preview.start();
      void loadHealth();
    },
    leave() {
      preview.stop();
    },
  };
}
