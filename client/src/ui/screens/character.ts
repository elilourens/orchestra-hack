import '../styles/forge.css';
import { h } from '../core/h.ts';
import type { NavParams, Screen, UiContext } from '../context.ts';
import type { CharacterEvent, CharacterLook, CharacterResult, OwnedCharacter } from '../bridge/types.ts';
import { alertBox, button, chip, icon, region, steps, type StepState } from '../components/kit.ts';
import { screenShell } from './shell.ts';
import { buildCorgi, buildHitbox, Preview } from '../three/preview.ts';
import { prettyStatus } from './forge.ts';

export const CHARACTER_SUGGESTIONS = [
  'hooded monk corgi with a lantern',
  'vampire corgi in a velvet cape',
  'zombie barista with a rotting apron',
  'winter survivor with a scarf and pack',
  'demon chef with horns',
  'tiny king of the pantry',
];

const CHAR_STAGES = [
  { id: 'accepted', label: 'Accepted' },
  { id: 'sketch', label: 'Sketch' },
  { id: 'outfit', label: 'Outfit' },
  { id: 'fit', label: 'Hitbox fit' },
  { id: 'done', label: 'Done' },
] as const;

type CharStage = (typeof CHAR_STAGES)[number]['id'];

function charStage(message: string): CharStage | null {
  const m = message.toLowerCase();
  if (/hitbox|fit/.test(m)) return 'fit';
  if (/outfit|stitch|tailor|cloth/.test(m)) return 'outfit';
  if (/sketch|silhouette|shape/.test(m)) return 'sketch';
  if (/accepted/.test(m)) return 'accepted';
  return null;
}

function charStates(current: CharStage, outcome: 'running' | 'done' | 'error' | 'stopped'): Record<string, StepState> {
  const idx = CHAR_STAGES.findIndex(s => s.id === current);
  const out: Record<string, StepState> = {};
  CHAR_STAGES.forEach((s, i) => {
    if (outcome === 'done') out[s.id] = 'done';
    else if (i < idx) out[s.id] = 'done';
    else if (i === idx) out[s.id] = outcome === 'error' ? 'error' : outcome === 'stopped' ? 'todo' : 'active';
    else out[s.id] = 'todo';
  });
  return out;
}

type Phase = 'idle' | 'forging' | 'result' | 'error' | 'cancelled';

const IDLE_LOOK: CharacterLook = { fur: '#2a2220', outfit: '#1c1716', accent: '#2a2220', eyes: '#ec6a5f', hat: 'none', extra: 'none' };

export function characterScreen(ctx: UiContext): Screen {
  let phase: Phase = 'idle';
  let controller: AbortController | null = null;
  let token = 0;
  let stage: CharStage = 'accepted';
  let result: CharacterResult | null = null;
  let kept: OwnedCharacter | null = null;
  let lastPrompt = '';
  let errorMsg = '';
  let showHitbox = false;
  let previewing: string | null = null;
  let hitbox: { visible: boolean } | null = null;

  const preview = new Preview({ label: 'Character preview', testid: 'char-preview', defaultYaw: 0.55, defaultPitch: 0.12, turntable: true });
  const caption = h('p', { class: 'ui-hint ui-forge-caption', testid: 'char-preview-caption' }, 'Your corgi appears here.');

  const prompt = h('textarea', { class: 'ui-textarea', id: 'char-prompt', testid: 'char-prompt', rows: '3', maxlength: '400', placeholder: 'A night-shift barista in a blood-stained apron and paper hat', 'data-autofocus': '' });
  const submit = button({ label: 'Forge character', icon: 'user', testid: 'char-submit', variant: 'primary', size: 'lg', kbd: 'Ctrl ⏎', onClick: () => start(prompt.value) });
  const suggestions = h(
    'div',
    { class: 'ui-row ui-forge-suggestions', role: 'group', 'aria-label': 'Suggestions' },
    CHARACTER_SUGGESTIONS.map((s, i) =>
      h(
        'button',
        {
          type: 'button',
          class: 'ui-chip',
          testid: `char-suggestion-${i + 1}`,
          onclick: () => {
            prompt.value = s;
            syncSubmit();
            prompt.focus();
          },
        },
        s,
      ),
    ),
  );

  const stepper = steps(CHAR_STAGES, 'char-steps');
  const status = h('p', { class: 'ui-forge-status', testid: 'char-status', 'aria-live': 'polite' }, 'Waiting for a prompt.');
  const progressBody = h('div', { class: 'ui-stack', 'data-gap': '3' });
  const progress = region('Progress', stepper.el, status, progressBody);
  progress.dataset.testid = 'char-progress';

  const actions = h('div', { class: 'ui-stack', 'data-gap': '3', testid: 'char-actions' });
  const actionsRegion = region('Result', actions);

  const turntableBtn = button({ label: 'Turntable', icon: 'rotate', testid: 'char-turntable', size: 'sm', onClick: () => setTurntable(!preview.turntable()) });
  const hitboxBtn = button({ label: 'Hitbox', icon: 'target', testid: 'char-hitbox', size: 'sm', onClick: () => setHitbox(!showHitbox) });
  const resetBtn = button({ label: 'Reset view', icon: 'refresh', testid: 'char-reset-view', size: 'sm', onClick: () => preview.resetView() });

  const ownedList = h('div', { class: 'ui-char-owned', testid: 'char-owned' });
  const ownedRegion = region(
    'Your characters',
    ownedList,
    h('div', { class: 'ui-row' }, button({ label: 'Go to loadout', icon: 'grid', testid: 'char-goto-loadout', onClick: () => ctx.go('loadout', { tab: 'characters' }) })),
  );

  const setTurntable = (on: boolean) => {
    preview.setTurntable(on);
    turntableBtn.setAttribute('aria-pressed', String(on));
  };

  const showLook = (look: CharacterLook, idle = false) => {
    const g = buildCorgi(look);
    const hb = buildHitbox();
    hb.visible = showHitbox;
    hitbox = hb;
    g.add(hb);
    if (idle) {
      g.traverse(o => {
        const m = (o as { material?: { transparent?: boolean; opacity?: number } }).material;
        if (m && o.name !== 'hitbox') {
          m.transparent = true;
          m.opacity = 0.6;
        }
      });
    }
    preview.setObject(g);
  };

  const setHitbox = (on: boolean) => {
    showHitbox = on;
    hitboxBtn.setAttribute('aria-pressed', String(on));
    if (hitbox) hitbox.visible = on;
    preview.requestRender();
    syncCaption();
  };

  const currentLook = (): { look: CharacterLook; label: string; idle: boolean } => {
    if (result && phase === 'result') return { look: result.look, label: result.name, idle: false };
    const owned = ctx.bridge.inventory.get().characters.find(c => c.id === previewing);
    if (owned) return { look: owned.look, label: owned.name, idle: false };
    return { look: IDLE_LOOK, label: '', idle: true };
  };

  const syncCaption = () => {
    const c = currentLook();
    caption.textContent = c.idle ? 'Your corgi appears here.' : `${c.label}${showHitbox ? ' · hitbox shown' : ''}`;
  };

  const renderPreview = () => {
    const c = currentLook();
    showLook(c.look, c.idle);
    syncCaption();
  };

  const syncSubmit = () => {
    submit.disabled = phase === 'forging' || prompt.value.trim().length < 3;
  };
  prompt.addEventListener('input', syncSubmit);
  prompt.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (!submit.disabled) start(prompt.value);
    }
  });

  const renderOwned = () => {
    const inv = ctx.bridge.inventory.get();
    const equipped = ctx.bridge.loadout.get().character;
    ownedList.replaceChildren(
      ...inv.characters.map(c =>
        h(
          'button',
          {
            type: 'button',
            class: 'ui-char-card',
            testid: `char-owned-${c.id}`,
            'aria-pressed': String(previewing === c.id && phase !== 'result'),
            onclick: () => {
              previewing = c.id;
              if (phase === 'result' || phase === 'error' || phase === 'cancelled') {
                phase = 'idle';
                result = null;
                kept = null;
                render();
              }
              renderOwned();
              renderPreview();
            },
          },
          h('span', { class: 'ui-char-swatch', 'aria-hidden': 'true' }, h('span', { style: `background: ${c.look.fur}` }), h('span', { style: `background: ${c.look.outfit}` }), h('span', { style: `background: ${c.look.accent}` })),
          h('span', { class: 'ui-char-card-text' }, h('span', { class: 'ui-char-card-name' }, c.name), h('span', { class: 'ui-char-card-meta' }, c.id === equipped ? 'Equipped' : c.source === 'starter' ? 'Starter' : 'Forged')),
        ),
      ),
    );
  };

  const keep = async (btn: HTMLButtonElement) => {
    if (!result) return;
    btn.disabled = true;
    btn.lastChild!.textContent = 'Keeping…';
    try {
      kept = await ctx.bridge.keepCharacter(result);
      ctx.toast(`Kept ${kept.name}.`, 'ok');
      renderActions();
      actionsRegion.classList.remove('ui-pulse');
      void actionsRegion.offsetWidth;
      actionsRegion.classList.add('ui-pulse');
    } catch (e) {
      ctx.toast((e as Error).message || 'Could not keep that character.', 'error');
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
      const c = kept;
      actions.replaceChildren(
        h('p', { class: 'ui-dim', testid: 'char-kept' }, `${c.name} joined your wardrobe.`),
        h(
          'div',
          { class: 'ui-row' },
          button({
            label: 'Equip',
            icon: 'check',
            testid: 'char-equip',
            variant: 'primary',
            onClick: async e => {
              const b = e.currentTarget as HTMLButtonElement;
              b.disabled = true;
              try {
                await ctx.bridge.equip('character', c.id);
                ctx.toast(`${c.name} equipped.`, 'ok');
              } catch (err) {
                ctx.toast((err as Error).message, 'error');
              } finally {
                b.disabled = false;
              }
            },
          }),
          button({ label: 'Forge another', icon: 'plus', testid: 'char-new', variant: 'ghost', onClick: () => discard() }),
        ),
      );
      return;
    }
    actions.replaceChildren(
      h('div', { class: 'ui-row', 'data-gap': '1' }, h('h2', { class: 'ui-forge-weaponname ui-display', testid: 'char-name' }, result.name), result.cached ? chip('Cached', 'amber') : null),
      h(
        'div',
        { class: 'ui-row' },
        button({ label: 'Keep', icon: 'check', testid: 'char-keep', variant: 'primary', onClick: e => keep(e.currentTarget as HTMLButtonElement) }),
        button({
          label: 'Reprompt',
          icon: 'refresh',
          testid: 'char-reprompt',
          onClick: () => {
            prompt.focus();
            prompt.setSelectionRange(prompt.value.length, prompt.value.length);
          },
        }),
        button({ label: 'Discard', icon: 'trash', testid: 'char-discard', variant: 'danger', onClick: () => discard() }),
      ),
    );
  };

  const renderProgress = () => {
    progress.hidden = phase === 'idle';
    if (phase === 'forging') {
      stepper.set(charStates(stage, 'running'));
      progressBody.replaceChildren(h('div', { class: 'ui-row' }, h('span', { class: 'ui-spinner', 'aria-hidden': 'true' }), h('span', { class: 'ui-dim ui-forge-working' }, 'Tailoring. You can cancel at any time.'), button({ label: 'Cancel', icon: 'stop', testid: 'char-cancel', onClick: () => controller?.abort() })));
    } else if (phase === 'result') {
      stepper.set(charStates('done', 'done'));
      progressBody.replaceChildren();
    } else if (phase === 'error') {
      stepper.set(charStates(stage, 'error'));
      progressBody.replaceChildren(alertBox(errorMsg || 'The character forge failed.', { label: 'Retry', testid: 'char-retry', onClick: () => start(lastPrompt) }, 'char-error'));
    } else if (phase === 'cancelled') {
      stepper.set(charStates(stage, 'stopped'));
      progressBody.replaceChildren(h('div', { class: 'ui-row', testid: 'char-cancelled' }, h('p', { class: 'ui-dim ui-forge-working' }, 'Stopped. Your prompt is still here.'), button({ label: 'Forge again', icon: 'user', testid: 'char-again', variant: 'primary', onClick: () => start(lastPrompt) })));
    } else {
      progressBody.replaceChildren();
    }
  };

  const render = () => {
    syncSubmit();
    renderProgress();
    renderActions();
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
    status.textContent = 'Sending the prompt…';
    render();
    const onEvent = (ev: CharacterEvent) => {
      if (my !== token) return;
      if (ev.type === 'status') {
        const s = charStage(ev.message);
        if (s && CHAR_STAGES.findIndex(x => x.id === s) > CHAR_STAGES.findIndex(x => x.id === stage)) stage = s;
        status.textContent = prettyStatus(ev.message);
        stepper.set(charStates(stage, 'running'));
      } else if (ev.type === 'error') status.textContent = prettyStatus(ev.message);
    };
    try {
      const r = await ctx.bridge.forgeCharacter(p, onEvent, controller.signal);
      if (my !== token) return;
      result = r;
      kept = null;
      previewing = null;
      phase = 'result';
      status.textContent = 'Done.';
      render();
      renderOwned();
      renderPreview();
    } catch (e) {
      if (my !== token) return;
      const aborted = controller?.signal.aborted || (e instanceof Error && e.name === 'AbortError');
      phase = aborted ? 'cancelled' : 'error';
      errorMsg = (e as Error).message || 'The character forge failed.';
      status.textContent = aborted ? 'Cancelled.' : 'Failed.';
      render();
    } finally {
      if (my === token) controller = null;
    }
  };

  const discard = () => {
    token += 1;
    result = null;
    kept = null;
    phase = 'idle';
    status.textContent = 'Waiting for a prompt.';
    render();
    renderPreview();
    prompt.focus();
  };

  ctx.bridge.inventory.subscribe(() => renderOwned(), false);
  ctx.bridge.loadout.subscribe(() => renderOwned(), false);

  const body = h(
    'div',
    { class: 'ui-forge-grid' },
    h(
      'div',
      { class: 'ui-forge-col' },
      region(
        'Describe your corgi',
        h('div', { class: 'ui-field' }, h('label', { class: 'ui-label', for: 'char-prompt' }, 'Prompt'), prompt, h('span', { class: 'ui-hint' }, 'Outfits, hats, colours and mood. The forge picks the rest.')),
        suggestions,
        h('div', { class: 'ui-forge-submit' }, submit),
      ),
      progress,
      actionsRegion,
      ownedRegion,
    ),
    h(
      'div',
      { class: 'ui-forge-col' },
      region(
        'Preview',
        h('div', { class: 'ui-preview-frame' }, preview.el),
        h('div', { class: 'ui-row ui-preview-tools' }, turntableBtn, hitboxBtn, resetBtn, h('span', { class: 'ui-spacer' }), caption),
        h('p', { class: 'ui-char-note', testid: 'char-hitbox-note' }, icon('alert'), h('span', null, 'Cosmetic only. Every character uses the same hitbox.')),
      ),
    ),
  );

  const el = screenShell(ctx, { title: 'Character forge', testid: 'character', body, wide: true });
  hitboxBtn.setAttribute('aria-pressed', 'false');
  setTurntable(true);
  render();
  renderOwned();
  renderPreview();

  return {
    el,
    enter(params: NavParams) {
      if (params.prompt) prompt.value = params.prompt;
      syncSubmit();
      renderOwned();
      setTurntable(ctx.reducedMotion() ? false : preview.turntable());
      preview.start();
    },
    leave() {
      preview.stop();
    },
  };
}
