import './../styles/settings.css';
import { h } from '../core/h.ts';
import type { UiContext } from '../context.ts';
import { ACTION_LABELS, ACTIONS, type Action, keyLabel, type MotionPref, QUALITY, type Quality, RANGES, type UiSettings } from '../core/settings.ts';
import { button, region, segmented, slider, switchControl, tabs } from '../components/kit.ts';
import { confirmDialog, createDialog, type DialogHandle } from '../components/dialog.ts';

type Tab = 'controls' | 'graphics' | 'audio' | 'keys' | 'a11y';

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function createSettingsDialog(ctx: UiContext): DialogHandle {
  const store = ctx.settings;
  const s = (): UiSettings => store.get();
  let current: Tab = 'controls';
  let capturing: Action | null = null;
  let swallowCancel = false;
  const keyButtons = new Map<Action, HTMLButtonElement>();
  const keyNotice = h('p', { class: 'ui-hint ui-keys-notice', role: 'status', 'aria-live': 'polite', testid: 'settings-key-notice' });

  const controls = () =>
    h(
      'div',
      { class: 'ui-settings-grid' },
      region(
        'Mouse',
        slider({ label: 'Mouse sensitivity', min: RANGES.sensitivity[0], max: RANGES.sensitivity[1], step: RANGES.sensitivity[2], value: s().sensitivity, testid: 'settings-sensitivity', format: v => v.toFixed(2), onChange: v => store.patch({ sensitivity: v }) }),
        switchControl({ label: 'Invert Y axis', value: s().invertY, testid: 'settings-invert-y', onChange: v => store.patch({ invertY: v }) }),
      ),
      region('View', slider({ label: 'Field of view', min: RANGES.fov[0], max: RANGES.fov[1], step: RANGES.fov[2], value: s().fov, testid: 'settings-fov', format: v => `${v}°`, onChange: v => store.patch({ fov: v }) })),
    );

  const graphics = () => {
    const readout = h('dl', { class: 'ui-quality-readout', testid: 'settings-quality-readout' });
    const fill = (q: Quality) => {
      const p = QUALITY[q];
      const row = (k: string, v: string) => h('div', { class: 'ui-quality-row' }, h('dt', null, k), h('dd', null, v));
      readout.replaceChildren(row('Post effects', p.postFx ? 'On' : 'Off'), row('Shadows', p.shadows === 'off' ? 'Off' : p.shadows === 'low' ? 'Low' : 'High'), row('Render scale', pct(p.renderScale)));
    };
    fill(s().quality);
    const seg = segmented<Quality>({
      label: 'Graphics quality',
      testid: 'settings-quality',
      value: s().quality,
      options: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
        { value: 'ultra', label: 'Ultra' },
      ],
      onChange: v => {
        store.patch({ quality: v });
        fill(v);
      },
    });
    return h(
      'div',
      { class: 'ui-settings-grid' },
      region('Quality preset', seg.el, readout, h('p', { class: 'ui-hint' }, 'Lower presets keep the frame rate steady on laptops.')),
      region(
        'Effects',
        switchControl({ label: 'Reduce effects', value: s().reduceEffects, testid: 'settings-reduce-effects', onChange: v => store.patch({ reduceEffects: v }) }),
        h('p', { class: 'ui-hint' }, 'Fewer particles, decals and floating motes, and no screen shake.'),
      ),
      region('Overlay', switchControl({ label: 'Show FPS and ping', value: s().showFps, testid: 'settings-show-fps', onChange: v => store.patch({ showFps: v }) })),
    );
  };

  const audio = () =>
    h(
      'div',
      { class: 'ui-settings-grid' },
      region(
        'Volume',
        slider({ label: 'Master', min: 0, max: 1, step: RANGES.master[2], value: s().master, testid: 'settings-master', format: pct, onChange: v => store.patch({ master: v }) }),
        slider({ label: 'Music', min: 0, max: 1, step: RANGES.music[2], value: s().music, testid: 'settings-music', format: pct, onChange: v => store.patch({ music: v }) }),
        slider({ label: 'Effects', min: 0, max: 1, step: RANGES.sfx[2], value: s().sfx, testid: 'settings-sfx', format: pct, onChange: v => store.patch({ sfx: v }) }),
        slider({ label: 'Voice', min: 0, max: 1, step: RANGES.voice[2], value: s().voice, testid: 'settings-voice', format: pct, onChange: v => store.patch({ voice: v }) }),
      ),
    );

  const refreshKeys = () => {
    const keys = s().keys;
    for (const [a, b] of keyButtons) {
      const cap = capturing === a;
      b.textContent = cap ? 'Press a key…' : keyLabel(keys[a]);
      b.setAttribute('aria-pressed', String(cap));
      b.setAttribute('aria-label', cap ? `${ACTION_LABELS[a]}: press a key, Escape cancels` : `${ACTION_LABELS[a]}: ${keyLabel(keys[a])}. Change`);
    }
  };

  const stopCapture = () => {
    capturing = null;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('mousedown', onMouse, true);
    window.removeEventListener('contextmenu', onContext, true);
    refreshKeys();
  };

  const commit = (code: string) => {
    const a = capturing;
    if (!a) return;
    const old = s().keys[a];
    const clash = store.bind(a, code);
    keyNotice.textContent = clash ? `${keyLabel(code)} was used by ${ACTION_LABELS[clash]}; ${ACTION_LABELS[clash]} is now on ${keyLabel(old)}.` : `${ACTION_LABELS[a]} is now on ${keyLabel(code)}.`;
    if (clash) keyNotice.dataset.clash = '';
    else delete keyNotice.dataset.clash;
    const btn = keyButtons.get(a);
    stopCapture();
    btn?.focus();
  };

  const onKey = (e: KeyboardEvent) => {
    if (!capturing) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code === 'Escape') {
      swallowCancel = true;
      setTimeout(() => {
        swallowCancel = false;
      }, 0);
      const a = capturing;
      keyNotice.textContent = 'Kept the old key.';
      delete keyNotice.dataset.clash;
      stopCapture();
      keyButtons.get(a)?.focus();
      return;
    }
    if (!e.code) return;
    commit(e.code);
  };

  const onMouse = (e: MouseEvent) => {
    if (!capturing) return;
    if (e.button === 0) {
      const a = capturing;
      stopCapture();
      keyNotice.textContent = 'Kept the old key.';
      delete keyNotice.dataset.clash;
      if (e.target === keyButtons.get(a)) e.preventDefault();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    commit(`Mouse${e.button}`);
  };

  const onContext = (e: Event) => {
    e.preventDefault();
  };

  const startCapture = (a: Action) => {
    if (capturing) stopCapture();
    capturing = a;
    keyNotice.textContent = `Press a key or mouse button for ${ACTION_LABELS[a]}. Escape cancels.`;
    delete keyNotice.dataset.clash;
    window.addEventListener('keydown', onKey, true);
    setTimeout(() => {
      if (capturing !== a) return;
      window.addEventListener('mousedown', onMouse, true);
      window.addEventListener('contextmenu', onContext, true);
    }, 0);
    refreshKeys();
  };

  const keys = () => {
    keyButtons.clear();
    const rows = ACTIONS.map(a => {
      const b = h('button', { type: 'button', class: 'ui-keycap', testid: `settings-key-${a}` });
      b.addEventListener('click', () => {
        if (capturing === a) return;
        startCapture(a);
      });
      keyButtons.set(a, b);
      return h('li', { class: 'ui-keyrow' }, h('span', { class: 'ui-keyrow-label ui-truncate' }, ACTION_LABELS[a]), b);
    });
    refreshKeys();
    keyNotice.textContent = '';
    return h(
      'div',
      { class: 'ui-stack', 'data-gap': '3' },
      region('Keybinds', h('ul', { class: 'ui-keylist', testid: 'settings-keylist' }, ...rows), keyNotice),
      h(
        'div',
        { class: 'ui-row' },
        button({
          label: 'Reset keybinds',
          icon: 'refresh',
          testid: 'settings-keys-reset',
          onClick: () => {
            if (capturing) stopCapture();
            store.reset('keys');
            refreshKeys();
            keyNotice.textContent = 'Keybinds reset to defaults.';
          },
        }),
      ),
    );
  };

  const a11y = () => {
    const seg = segmented<MotionPref>({
      label: 'Reduced motion',
      testid: 'settings-motion',
      value: s().motion,
      options: [
        { value: 'system', label: 'System' },
        { value: 'reduce', label: 'Reduce' },
        { value: 'full', label: 'Full' },
      ],
      onChange: v => store.patch({ motion: v }),
    });
    return h('div', { class: 'ui-settings-grid' }, region('Motion', seg.el, h('p', { class: 'ui-hint' }, 'System follows your device setting. Reduce turns off menu animation and screen effects.')));
  };

  const RENDER: Record<Tab, () => HTMLElement> = { controls, graphics, audio, keys, a11y };

  const tabsCtl = tabs<Tab>({
    label: 'Settings sections',
    testid: 'settings-tabs',
    value: current,
    items: [
      { value: 'controls', label: 'Controls' },
      { value: 'graphics', label: 'Graphics' },
      { value: 'audio', label: 'Audio' },
      { value: 'keys', label: 'Keybinds' },
      { value: 'a11y', label: 'Accessibility' },
    ],
    render: v => {
      if (capturing) stopCapture();
      current = v;
      return RENDER[v]();
    },
  });

  const resetAll = button({
    label: 'Reset all',
    variant: 'danger',
    testid: 'settings-reset-all',
    onClick: async e => {
      const ok = await confirmDialog(ctx.root, { title: 'Reset all settings?', body: 'Sensitivity, graphics, audio, keybinds and motion go back to their defaults.', confirm: 'Reset all', testid: 'settings-reset-confirm', danger: true }, e.currentTarget as Element);
      if (!ok) return;
      store.reset('all');
      tabsCtl.select(current);
      ctx.toast('Settings reset to defaults.', 'ok');
    },
  });
  const done = button({ label: 'Done', variant: 'primary', testid: 'settings-done', onClick: () => d.close() });

  const d = createDialog({
    title: 'Settings',
    testid: 'settings',
    kind: 'wide',
    host: ctx.root,
    body: tabsCtl.el,
    foot: [h('p', { class: 'ui-hint ui-settings-saved' }, 'Changes save as you make them.'), resetAll, done],
    onClose: () => {
      if (capturing) stopCapture();
    },
  });

  d.el.addEventListener(
    'cancel',
    e => {
      if (capturing || swallowCancel) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (capturing) {
          const a = capturing;
          stopCapture();
          keyButtons.get(a)?.focus();
        }
      }
    },
    true,
  );

  const origOpen = d.open.bind(d);
  d.open = origin => {
    tabsCtl.select(current);
    origOpen(origin);
  };
  return d;
}
