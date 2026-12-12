import '../styles/forge.css';
import type { GenerateResult, GeneratorId } from '@oh/shared';
import { DEFAULT_GENERATOR, normalizePrompt } from '@oh/shared';
import { h } from '../core/h.ts';
import type { NavParams, Screen, UiContext } from '../context.ts';
import type { CharacterLook, CharacterResult, OwnedCharacter, OwnedWeapon } from '../bridge/types.ts';
import { alertBox, button, chip, doneCard, icon, promptInput, region, statBar } from '../components/kit.ts';
import { actGroup, ctaButton, kicker, promptChips } from '../components/vault.ts';
import { ForgeProgress, type ForgeKind, forgeStatusText, HoloFrame } from '../components/forge-progress.ts';
import { FORGE_SUGGESTIONS, prettyStatus } from './forgeStages.ts';
import { screenShell } from './shell.ts';
import { CLASS_LABELS, statRows } from './forgeStats.ts';
import { buildCorgi, buildHitbox, buildPlaceholderWeapon, Preview } from '../three/preview.ts';

export { FORGE_SUGGESTIONS, prettyStatus } from './forgeStages.ts';

export const CHARACTER_SUGGESTIONS = [
  'hooded monk corgi with a lantern',
  'vampire corgi in a velvet cape',
  'zombie barista with a rotting apron',
  'winter survivor with a scarf and pack',
  'demon chef with horns',
  'tiny king of the pantry',
];

type Phase = 'idle' | 'forging' | 'result' | 'equipping' | 'equipped' | 'error' | 'cancelled';
type AnyResult = { kind: 'weapon'; r: GenerateResult } | { kind: 'character'; r: CharacterResult };
type Owned = OwnedWeapon | OwnedCharacter;

const IDLE_LOOK: CharacterLook = { fur: '#2a2220', outfit: '#1c1716', accent: '#2a2220', eyes: '#ec6a5f', hat: 'none', extra: 'none' };

const COPY: Record<ForgeKind, { title: string; testid: string; prefix: string; submit: string; placeholder: string; hint: string; empty: string; equip: string }> = {
  weapon: {
    title: 'Weapon forge',
    testid: 'forge',
    prefix: 'forge',
    submit: 'Forge',
    placeholder: 'A shotgun carved from a church pew, loaded with rusted nails',
    hint: 'Name a class to steer it: pistol, SMG, rifle, shotgun, sniper or launcher. Balance is automatic.',
    empty: 'Your weapon appears here.',
    equip: 'Equip as primary',
  },
  character: {
    title: 'Character forge',
    testid: 'character',
    prefix: 'char',
    submit: 'Forge character',
    placeholder: 'A night-shift barista in a blood-stained apron and paper hat',
    hint: 'Outfits, hats, colours and mood. The forge picks the rest.',
    empty: 'Your corgi appears here.',
    equip: 'Equip',
  },
};

function isAbort(e: unknown, signal: AbortSignal | undefined): boolean {
  return !!signal?.aborted || (e instanceof Error && (e.name === 'AbortError' || /abort|cancel/i.test(e.message)));
}

export function forgeScreen(ctx: UiContext, kind: ForgeKind = 'weapon'): Screen {
  const copy = COPY[kind];
  const p = copy.prefix;
  let phase: Phase = 'idle';
  let controller: AbortController | null = null;
  let token = 0;
  let result: AnyResult | null = null;
  let owned: Owned | null = null;
  let lastPrompt = '';
  let errorMsg = '';
  let healthLoaded = false;
  let cacheTimer: ReturnType<typeof setTimeout> | null = null;
  let cacheToken = 0;
  let showHitbox = false;
  let hitbox: { visible: boolean } | null = null;

  const preview =
    kind === 'weapon'
      ? new Preview({ label: 'Weapon preview', testid: 'forge-preview', defaultYaw: Math.PI / 2 - 0.35, defaultPitch: 0.2, turntable: true })
      : new Preview({ label: 'Character preview', testid: 'char-preview', defaultYaw: 0.55, defaultPitch: 0.12, turntable: true });
  const holo = new HoloFrame(preview.el, { testid: `${p}-holo`, conceptTestid: `${p}-concept`, conceptAlt: kind === 'weapon' ? 'Concept sketch of the weapon' : 'Concept sketch of the character', reducedMotion: () => ctx.reducedMotion() });
  const caption = h('p', { class: 'ui-hint ui-forge-caption', testid: `${p}-preview-caption` }, copy.empty);
  const progress = new ForgeProgress({ testid: `${p}-progress`, kind, label: kind === 'weapon' ? 'Weapon forge progress' : 'Character forge progress' });
  const status = h('p', { class: 'ui-forge-status', testid: `${p}-status`, 'aria-live': 'polite' });
  const cancelBtn = button({ label: 'Cancel', icon: 'stop', testid: `${p}-cancel`, variant: 'ghost', size: 'sm', onClick: () => controller?.abort() });
  const progressBlock = h('div', { class: 'ui-forge-progress', hidden: true }, progress.el, h('div', { class: 'ui-row ui-forge-progress-foot' }, status, cancelBtn));

  const kindToggle = actGroup<ForgeKind>({
    label: 'What to forge',
    options: [
      { value: 'weapon', label: 'Weapon', index: '01', side: 'Gun or blade', figure: 'Weapon', cap: 'Describe it, get balanced stats.' },
      { value: 'character', label: 'Character', index: '02', side: 'Your corgi', figure: 'Corgi', cap: 'An outfit, a hat, a mood.' },
    ],
    value: kind,
    testid: 'forge-kind',
    cls: 'ui-forge-kind',
    onChange: v => {
      kindToggle.set(kind);
      const text = prompt.value.trim();
      ctx.go(v === 'weapon' ? 'forge' : 'character', { replace: true, focus: 'kind', ...(text && phase !== 'forging' ? { prompt: text } : {}) });
    },
  });

  const pin = promptInput({ id: `${p}-prompt`, label: kind === 'weapon' ? 'Describe your weapon' : 'Describe your corgi', placeholder: copy.placeholder, testid: `${p}-prompt`, sendTestid: `${p}-submit`, sendLabel: copy.submit, rows: 2, onSubmit: v => void start(v) });
  pin.el.classList.add('ui-forge-prompt');
  const prompt = pin.field;
  prompt.setAttribute('data-autofocus', '');
  const submit = pin.send;
  const cacheSlot = h('div', { class: 'ui-forge-cache', 'aria-live': 'polite' });

  const suggestionList = kind === 'weapon' ? FORGE_SUGGESTIONS : CHARACTER_SUGGESTIONS;
  const suggestions = promptChips({
    items: suggestionList.slice(0, 4),
    label: 'Ideas',
    testid: `${p}-suggestion`,
    onPick: v => {
      pin.set(v);
      syncSubmit();
      checkCache();
      prompt.focus();
    },
  });
  suggestions.classList.add('ui-forge-suggestions');

  const generator = h('select', { class: 'ui-select', id: 'forge-generator', testid: 'forge-generator' }, h('option', { value: DEFAULT_GENERATOR }, `${DEFAULT_GENERATOR} (default)`));
  const generatorHint = h('span', { class: 'ui-hint', testid: 'forge-generator-hint' }, 'Checking the forge service…');
  const advancedBody = h(
    'div',
    { class: 'ui-stack ui-disclosure-body', 'data-gap': '3', hidden: true },
    kind === 'weapon' ? h('div', { class: 'ui-field' }, h('label', { class: 'ui-label', for: 'forge-generator' }, 'Generator'), generator, generatorHint) : null,
  );
  const advanced = h('details', { class: 'ui-disclosure', testid: `${p}-advanced` }, h('summary', { class: 'ui-disclosure-summary', testid: `${p}-advanced-toggle` }, 'More options'), advancedBody);
  advanced.addEventListener('toggle', () => {
    advancedBody.hidden = !advanced.open;
  });

  const turntableBtn = button({ label: 'Turntable', icon: 'rotate', testid: `${p}-turntable`, size: 'sm', onClick: () => setTurntable(!preview.turntable()) });
  const resetBtn = button({ label: 'Reset view', icon: kind === 'weapon' ? 'target' : 'refresh', testid: `${p}-reset-view`, size: 'sm', onClick: () => preview.resetView() });
  const hitboxBtn = kind === 'character' ? button({ label: 'Hitbox', icon: 'target', testid: 'char-hitbox', size: 'sm', onClick: () => setHitbox(!showHitbox) }) : null;

  const resultBody = h('div', { class: 'ui-stack', 'data-gap': '3' });
  const resultRegion = region(null, resultBody);
  resultRegion.classList.add('ui-forge-result');
  resultRegion.dataset.testid = `${p}-result`;

  const setTurntable = (on: boolean) => {
    preview.setTurntable(on);
    turntableBtn.setAttribute('aria-pressed', String(on));
  };

  const setHitbox = (on: boolean) => {
    showHitbox = on;
    hitboxBtn?.setAttribute('aria-pressed', String(on));
    if (hitbox) hitbox.visible = on;
    preview.requestRender();
    if (result?.kind === 'character') caption.textContent = `${result.r.name}${on ? ' · hitbox shown' : ''}`;
  };

  const syncSubmit = () => {
    pin.sync();
    submit.disabled = phase === 'forging' || prompt.value.trim().length < 3;
    pin.el.toggleAttribute('data-busy', phase === 'forging');
  };

  prompt.addEventListener('input', () => {
    syncSubmit();
    checkCache();
  });

  const checkCache = () => {
    if (kind !== 'weapon') return;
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
          ? h('p', { class: 'ui-forge-cachehit', testid: 'forge-cache-hit' }, chip(`Forged before by ${hit.by} · ${hit.uses} ${hit.uses === 1 ? 'use' : 'uses'}`, 'warn'), h('span', { class: 'ui-hint' }, 'Forging it again replays it at once.'))
          : '',
      );
    }, 250);
  };

  const loadHealth = async () => {
    if (kind !== 'weapon' || healthLoaded) return;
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

  const showLook = (look: CharacterLook, idle: boolean) => {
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

  const showIdle = () => {
    if (kind === 'weapon') preview.setObject(buildPlaceholderWeapon('rifle', true));
    else showLook(IDLE_LOOK, true);
    caption.textContent = copy.empty;
  };

  const showResult = async (res: AnyResult, my: number) => {
    if (res.kind === 'character') {
      showLook(res.r.look, false);
      caption.textContent = `${res.r.name}${showHitbox ? ' · hitbox shown' : ''}`;
      return;
    }
    const r = res.r;
    if (!r.glbUrl) {
      preview.setObject(buildPlaceholderWeapon(r.stats.weaponClass));
      caption.textContent = 'Stand-in model (no mesh from the mock forge).';
      return;
    }
    caption.textContent = 'Loading the model…';
    try {
      const obj = await preview.loadGlb(ctx.bridge.assetUrl(r.glbUrl));
      if (my !== token) return;
      preview.setObject(obj);
      caption.textContent = `${r.tris.toLocaleString()} triangles · ${r.generator} (${r.mode})`;
    } catch {
      if (my !== token) return;
      preview.setObject(buildPlaceholderWeapon(r.stats.weaponClass));
      caption.textContent = 'The model did not load, showing a stand-in.';
    }
  };

  const weaponCard = (r: GenerateResult): HTMLElement[] => {
    const s = r.stats;
    const head = h(
      'div',
      { class: 'ui-forge-statshead' },
      h('h2', { class: 'ui-forge-weaponname ui-display', testid: 'forge-weapon-name' }, s.name),
      h('div', { class: 'ui-row', 'data-gap': '1' }, chip(CLASS_LABELS[s.weaponClass], 'accent', 'forge-weapon-class'), chip(s.fireMode === 'projectile' ? 'Projectile' : 'Hitscan'), chip(s.auto ? 'Automatic' : 'Semi-auto'), r.cached ? chip('Cached', 'warn', 'forge-result-cached') : null),
    );
    const stats = h(
      'div',
      { class: 'ui-forge-stats', testid: 'forge-stats' },
      statRows(s).map(row => statBar({ label: row.label, value: row.value, display: row.display, lo: row.lo, hi: row.hi, bandLo: row.bandLo, bandHi: row.bandHi, avg: row.avg, tone: row.tone, testid: `forge-stat-${row.key}` })),
    );
    return [head, stats, h('p', { class: 'ui-hint' }, 'Green beats the class default, red falls short. The server balances every weapon, so these are final.')];
  };

  const characterCard = (r: CharacterResult): HTMLElement[] => [
    h('div', { class: 'ui-forge-statshead' }, h('h2', { class: 'ui-forge-weaponname ui-display', testid: 'char-name' }, r.name), h('div', { class: 'ui-row', 'data-gap': '1' }, chip('Character', 'accent'), r.cached ? chip('Cached', 'warn') : null)),
    h('p', { class: 'ui-char-note', testid: 'char-hitbox-note' }, icon('alert'), h('span', null, 'Cosmetic only. Every character uses the same hitbox.')),
  ];

  const nameOf = (res: AnyResult) => (res.kind === 'weapon' ? res.r.stats.name : res.r.name);

  const renderResult = () => {
    const show = phase !== 'idle' && phase !== 'forging';
    resultRegion.hidden = !show;
    if (!show) {
      resultBody.replaceChildren();
      return;
    }
    if (phase === 'error') {
      resultBody.replaceChildren(alertBox(errorMsg || 'The forge failed.', { label: 'Retry', testid: `${p}-retry`, onClick: () => void start(lastPrompt) }, `${p}-error`));
      return;
    }
    if (phase === 'cancelled') {
      resultBody.replaceChildren(
        h(
          'div',
          { class: 'ui-row ui-forge-stopped', testid: `${p}-cancelled` },
          h('p', { class: 'ui-dim' }, 'Stopped. Your prompt is still here.'),
          button({ label: 'Forge again', icon: kind === 'weapon' ? 'anvil' : 'user', testid: `${p}-again`, variant: 'primary', onClick: () => void start(lastPrompt) }),
        ),
      );
      return;
    }
    if (!result) return;
    const res = result;
    if (phase === 'equipped' && owned) {
      resultBody.replaceChildren(
        doneCard({
          testid: `${p}-done`,
          title: `${owned.name} equipped`,
          body: kind === 'weapon' ? 'It is your primary weapon now and sits in your inventory.' : 'Your corgi wears it in the next match.',
          actions: [
            button({ label: 'Forge another', icon: 'plus', testid: `${p}-new`, variant: 'ghost', onClick: () => again() }),
            button({ label: 'Go to loadout', icon: 'grid', testid: `${p}-goto-loadout`, variant: 'accent', onClick: () => ctx.go('loadout', { tab: kind === 'weapon' ? 'weapons' : 'characters' }) }),
          ],
        }),
      );
      return;
    }
    const busy = phase === 'equipping';
    const equipBtn = ctaButton({ label: busy ? 'Equipping…' : copy.equip, testid: `${p}-equip`, cls: 'ui-forge-equip', onClick: () => void equip() });
    equipBtn.disabled = busy;
    resultBody.replaceChildren(
      ...(res.kind === 'weapon' ? weaponCard(res.r) : characterCard(res.r)),
      h('div', { class: 'ui-row ui-forge-actions', testid: `${p}-actions` }, equipBtn, button({ label: 'Forge another', icon: 'plus', testid: `${p}-new`, variant: 'ghost', disabled: busy, onClick: () => again() })),
    );
  };

  const render = () => {
    syncSubmit();
    composeRegion!.dataset.phase = phase;
    progressBlock.hidden = phase === 'idle';
    cancelBtn.hidden = phase !== 'forging';
    renderResult();
  };

  const start = async (text: string) => {
    const pr = text.trim();
    if (pr.length < 3 || phase === 'forging') return;
    controller?.abort();
    const ctl = new AbortController();
    controller = ctl;
    token += 1;
    const my = token;
    lastPrompt = pr;
    prompt.value = pr;
    phase = 'forging';
    result = null;
    owned = null;
    errorMsg = '';
    status.textContent = 'Sending the prompt…';
    holo.reset();
    holo.setPrinting(true);
    progress.start();
    caption.textContent = 'The forge is working.';
    render();
    if (typeof matchMedia === 'function' && matchMedia('(max-width: 1023px)').matches) stageRegion!.scrollIntoView({ block: 'nearest', behavior: ctx.reducedMotion() ? 'auto' : 'smooth' });
    const onStatus = (ev: { type: string; message: string; stage?: string; image?: string }) => {
      if (my !== token) return;
      if (ev.type === 'status') {
        progress.update(ev);
        if (ev.image) {
          holo.setConcept(ev.image);
          caption.textContent = 'Concept sketch. The model prints over it.';
        }
        status.textContent = forgeStatusText(ev, kind);
      } else if (ev.type === 'error') status.textContent = prettyStatus(ev.message);
    };
    try {
      let res: AnyResult;
      if (kind === 'weapon') {
        const r = await ctx.bridge.forgeWeapon({ prompt: pr, generator: generator.value as GeneratorId }, { onEvent: ev => onStatus(ev as { type: string; message: string }) }, ctl.signal);
        res = { kind: 'weapon', r };
      } else {
        const r = await ctx.bridge.forgeCharacter(pr, ev => onStatus(ev as { type: string; message: string }), ctl.signal);
        res = { kind: 'character', r };
      }
      if (my !== token) return;
      result = res;
      phase = 'result';
      progress.finish();
      const ms = res.kind === 'weapon' ? res.r.ms : 0;
      status.textContent = res.r.cached ? 'Done. Replayed from the cache.' : ms ? `Done in ${(ms / 1000).toFixed(1)} s.` : 'Done.';
      render();
      await showResult(res, my);
      if (my !== token) return;
      void holo.reveal();
      checkCache();
    } catch (e) {
      if (my !== token) return;
      holo.reset();
      if (isAbort(e, ctl.signal)) {
        phase = 'cancelled';
        progress.stop();
        status.textContent = 'Cancelled.';
      } else {
        phase = 'error';
        progress.fail();
        errorMsg = (e as Error).message || 'The forge failed.';
        status.textContent = 'Failed.';
      }
      render();
    } finally {
      if (my === token) controller = null;
    }
  };

  const equip = async () => {
    if (!result || phase !== 'result') return;
    const res = result;
    const my = token;
    phase = 'equipping';
    render();
    try {
      if (!owned) owned = res.kind === 'weapon' ? await ctx.bridge.keepWeapon(res.r) : await ctx.bridge.keepCharacter(res.r);
      if (my !== token) return;
      await ctx.bridge.equip(res.kind === 'weapon' ? 'primary' : 'character', owned.id);
      if (my !== token) return;
      phase = 'equipped';
      render();
      resultRegion.querySelector<HTMLElement>(`[data-testid="${p}-goto-loadout"]`)?.focus({ preventScroll: true });
    } catch (e) {
      if (my !== token) return;
      phase = 'result';
      render();
      ctx.toast((e as Error).message || `Could not equip ${nameOf(res)}.`, 'error');
    }
  };

  const again = () => {
    token += 1;
    controller?.abort();
    controller = null;
    result = null;
    owned = null;
    phase = 'idle';
    progress.reset();
    holo.reset();
    status.textContent = '';
    render();
    showIdle();
    prompt.focus();
    prompt.select();
  };

  const body = h(
    'div',
    { class: 'ui-forge-grid' },
    h(
      'section',
      { class: 'ui-forge-compose', 'aria-label': kind === 'weapon' ? 'Describe a weapon' : 'Describe a character' },
      kicker('01', 'Forge a', { id: `${p}-k-kind` }),
      kindToggle.el,
      kicker('02', 'Describe it', { id: `${p}-k-prompt` }),
      h('div', { class: 'vx-plate ui-forge-plate' }, pin.el, h('p', { class: 'ui-forge-hint' }, copy.hint, ' ', h('span', { class: 'ui-forge-keys' }, h('kbd', { class: 'vx-key' }, 'Enter'), ' to forge')), suggestions),
      kind === 'weapon' ? cacheSlot : null,
      advanced,
    ),
    region(
      null,
      h('div', { class: 'ui-preview-frame' }, holo.el),
      h('div', { class: 'ui-row ui-preview-tools' }, turntableBtn, hitboxBtn, resetBtn, h('span', { class: 'ui-spacer' }), caption),
      progressBlock,
    ),
    resultRegion,
  );
  const [composeRegion, stageRegion] = Array.from(body.children) as HTMLElement[];
  composeRegion!.classList.add('ui-forge-compose');
  stageRegion!.classList.add('ui-forge-stage');

  const el = screenShell(ctx, { title: copy.title, testid: copy.testid, body, wide: true });
  hitboxBtn?.setAttribute('aria-pressed', 'false');
  showIdle();
  render();
  setTurntable(true);

  return {
    el,
    enter(params: NavParams) {
      kindToggle.set(kind);
      if (params.prompt && phase !== 'forging') {
        prompt.value = params.prompt;
        checkCache();
      }
      syncSubmit();
      if (params.prompt && params.autostart) void start(params.prompt);
      setTurntable(ctx.reducedMotion() ? false : preview.turntable());
      preview.start();
      void loadHealth();
      if (params.focus === 'kind') setTimeout(() => kindToggle.el.querySelector<HTMLElement>('[aria-checked="true"]')?.focus(), 0);
    },
    leave() {
      preview.stop();
      holo.skip();
    },
  };
}
