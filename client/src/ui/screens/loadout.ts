import './../styles/loadout.css';
import { CLASS_SPECS, GLOBAL_BOUNDS, sustainedDps, WEAPON_CLASSES, type NumericStat, type WeaponClass, type WeaponStats } from '@oh/shared';
import { h } from '../core/h.ts';
import type { NavParams, Screen, UiContext } from '../context.ts';
import type { ItemSource, Loadout, LoadoutSlot, OwnedCharacter, OwnedWeapon } from '../bridge/types.ts';
import { button, chip, emptyState, icon, statBar, tabs } from '../components/kit.ts';
import { createDialog, type DialogHandle } from '../components/dialog.ts';
import { screenShell } from './shell.ts';
import { characterArt, weaponArt } from './itemArt.ts';

type Tab = 'weapons' | 'characters';
type SourceFilter = ItemSource | 'all';

const SLOT_LABEL: Record<LoadoutSlot, string> = { primary: 'Primary', secondary: 'Secondary', character: 'Character' };
const CLASS_LABEL: Record<WeaponClass, string> = { pistol: 'Pistol', smg: 'SMG', rifle: 'Rifle', shotgun: 'Shotgun', sniper: 'Sniper', launcher: 'Launcher' };

interface StatDef {
  key: NumericStat;
  label: string;
  lowerIsBetter?: boolean;
  fmt: (w: WeaponStats) => string;
}

const STATS: StatDef[] = [
  { key: 'damage', label: 'Damage', fmt: w => (w.pellets > 1 ? `${w.damage}×${w.pellets}` : String(w.damage)) },
  { key: 'rpm', label: 'Fire rate', fmt: w => `${w.rpm} rpm` },
  { key: 'range', label: 'Range', fmt: w => `${w.range} m` },
  { key: 'magSize', label: 'Magazine', fmt: w => String(w.magSize) },
  { key: 'reloadMs', label: 'Reload', lowerIsBetter: true, fmt: w => `${(w.reloadMs / 1000).toFixed(1)} s` },
  { key: 'spreadDeg', label: 'Spread', lowerIsBetter: true, fmt: w => `${w.spreadDeg.toFixed(1)}°` },
];

export function weaponStatBars(w: WeaponStats, testPrefix: string): HTMLElement[] {
  const spec = CLASS_SPECS[w.weaponClass];
  return STATS.map(s => {
    const g = GLOBAL_BOUNDS[s.key];
    const band = spec.bounds[s.key] ?? g;
    const avg = spec.defaults[s.key];
    const v = w[s.key];
    const better = s.lowerIsBetter ? v < avg : v > avg;
    const worse = s.lowerIsBetter ? v > avg : v < avg;
    return statBar({ label: s.label, value: v, display: s.fmt(w), lo: g[0], hi: g[1], bandLo: band[0], bandHi: band[1], avg, tone: better ? 'good' : worse ? 'bad' : 'neutral', testid: `${testPrefix}-${s.key}` });
  });
}

function ttkSeconds(w: WeaponStats): number {
  const perShot = w.damage * w.pellets;
  const shots = Math.ceil(100 / Math.max(0.5, perShot));
  return ((shots - 1) * 60) / w.rpm;
}

export function loadoutScreen(ctx: UiContext): Screen {
  let tab: Tab = 'weapons';
  let query = '';
  let classFilter: WeaponClass | null = null;
  let sourceFilter: SourceFilter = 'all';
  let target: LoadoutSlot | null = null;
  const pending: Partial<Loadout> = {};

  const effective = (): Loadout => ({ ...ctx.bridge.loadout.get(), ...pending });
  const slotsOf = (id: string): LoadoutSlot[] => {
    const l = effective();
    return (['primary', 'secondary', 'character'] as const).filter(s => l[s] === id);
  };

  const search = h('input', { class: 'ui-input', type: 'search', testid: 'loadout-search', placeholder: 'Search by name or prompt', 'aria-label': 'Search items', autocomplete: 'off' });
  search.addEventListener('input', () => {
    query = search.value.trim().toLowerCase();
    renderGrid();
  });

  const grid = h('div', { class: 'ui-itemgrid', testid: 'loadout-grid' });
  const filterBar = h('div', { class: 'ui-loadout-filters' });
  const targetNote = h('div', { class: 'ui-loadout-target', testid: 'loadout-target', hidden: true });
  const equipped = h('div', { class: 'ui-equipped', testid: 'loadout-equipped', role: 'group', 'aria-label': 'Equipped' });

  const drawerTitle = h('span', null, 'Item');
  const drawerBody = h('div', { class: 'ui-stack', 'data-gap': '4' });
  const setBody = (...kids: (Node | null)[]) => drawerBody.replaceChildren(...kids.filter((k): k is Node => k !== null));
  let drawer: DialogHandle | null = null;
  let drawerItem: { kind: 'weapon'; item: OwnedWeapon } | { kind: 'character'; item: OwnedCharacter } | null = null;
  const getDrawer = () => {
    if (!drawer) {
      drawer = createDialog({
        title: drawerTitle,
        testid: 'loadout-drawer',
        kind: 'drawer',
        host: ctx.root,
        body: drawerBody,
        onClose: () => {
          drawerItem = null;
        },
      });
    }
    return drawer;
  };

  const sourceChips = () =>
    (['all', 'starter', 'forged'] as const).map(s => {
      const b = h('button', { type: 'button', class: 'ui-chip', testid: `loadout-source-${s}`, 'aria-pressed': String(sourceFilter === s) }, s === 'all' ? 'Any source' : s === 'starter' ? 'Starter' : 'Forged');
      b.addEventListener('click', () => {
        sourceFilter = s;
        renderFilters();
        renderGrid();
      });
      return b;
    });

  const renderFilters = () => {
    const kids: HTMLElement[] = [];
    if (tab === 'weapons') {
      for (const cls of WEAPON_CLASSES) {
        const b = h('button', { type: 'button', class: 'ui-chip', testid: `loadout-filter-${cls}`, 'aria-pressed': String(classFilter === cls) }, CLASS_LABEL[cls]);
        b.addEventListener('click', () => {
          classFilter = classFilter === cls ? null : cls;
          renderFilters();
          renderGrid();
        });
        kids.push(b);
      }
      kids.push(h('span', { class: 'ui-loadout-sep', 'aria-hidden': 'true' }));
    }
    kids.push(...sourceChips());
    filterBar.replaceChildren(...kids);
  };

  const clearFilters = () => {
    query = '';
    search.value = '';
    classFilter = null;
    sourceFilter = 'all';
    renderFilters();
    renderGrid();
  };

  const badge = (id: string) => {
    const s = slotsOf(id);
    if (!s.length) return null;
    return h('span', { class: 'ui-item-badge' }, icon('check'), s.map(x => SLOT_LABEL[x]).join(' + '));
  };

  const card = (id: string, art: Element, name: string, chips: HTMLElement[], open: (origin: Element) => void) =>
    h(
      'button',
      { type: 'button', class: 'ui-item', testid: `loadout-item-${id}`, 'data-equipped': slotsOf(id).length ? '' : undefined, onclick: (e: MouseEvent) => open(e.currentTarget as Element) },
      h('span', { class: 'ui-item-art' }, art),
      h('span', { class: 'ui-item-name ui-truncate' }, name),
      h('span', { class: 'ui-item-chips' }, ...chips),
      badge(id),
    );

  const matches = (text: string[]) => !query || text.some(t => t.toLowerCase().includes(query));

  const renderGrid = () => {
    const inv = ctx.bridge.inventory.get();
    let cards: HTMLElement[];
    if (tab === 'weapons') {
      const list = inv.weapons.filter(w => (!classFilter || w.stats.weaponClass === classFilter) && (sourceFilter === 'all' || w.source === sourceFilter) && matches([w.name, w.prompt, w.stats.weaponClass]));
      cards = list.map(w => card(w.id, weaponArt(w.stats.weaponClass), w.name, [chip(CLASS_LABEL[w.stats.weaponClass]), chip(w.source === 'forged' ? 'Forged' : 'Starter', w.source === 'forged' ? 'brand' : undefined)], o => openWeapon(w, o)));
    } else {
      const list = inv.characters.filter(c => (sourceFilter === 'all' || c.source === sourceFilter) && matches([c.name, c.prompt]));
      cards = list.map(c => card(c.id, characterArt(c.look), c.name, [chip(c.source === 'forged' ? 'Forged' : 'Starter', c.source === 'forged' ? 'brand' : undefined)], o => openCharacter(c, o)));
    }
    if (!cards.length) {
      const filtered = query || classFilter || sourceFilter !== 'all';
      grid.replaceChildren(
        emptyState(
          filtered ? 'Nothing here' : tab === 'weapons' ? 'No weapons yet' : 'No characters yet',
          filtered ? 'No item matches your search and filters.' : 'Forge something and it will wait for you here.',
          filtered
            ? button({ label: 'Clear filters', icon: 'refresh', variant: 'primary', testid: 'loadout-clear', onClick: clearFilters })
            : button({ label: tab === 'weapons' ? 'Forge a weapon' : 'Forge a character', icon: tab === 'weapons' ? 'anvil' : 'user', variant: 'primary', testid: 'loadout-empty-forge', onClick: () => ctx.go(tab === 'weapons' ? 'forge' : 'character') }),
          'loadout-empty',
        ),
      );
      grid.dataset.empty = '';
      return;
    }
    delete grid.dataset.empty;
    const forgeNew = h(
      'button',
      { type: 'button', class: 'ui-item ui-item-new', testid: 'loadout-forge-new', onclick: () => ctx.go(tab === 'weapons' ? 'forge' : 'character') },
      h('span', { class: 'ui-item-art' }, icon(tab === 'weapons' ? 'anvil' : 'user')),
      h('span', { class: 'ui-item-name' }, 'Forge new'),
      h('span', { class: 'ui-item-new-hint' }, tab === 'weapons' ? 'Describe a weapon, keep it here' : 'Describe a character, keep it here'),
    );
    grid.replaceChildren(forgeNew, ...cards);
  };

  const renderEquipped = () => {
    const inv = ctx.bridge.inventory.get();
    const l = effective();
    equipped.replaceChildren(
      ...(['primary', 'secondary', 'character'] as const).map(slot => {
        const id = l[slot];
        const w = slot !== 'character' ? inv.weapons.find(x => x.id === id) : undefined;
        const c = slot === 'character' ? inv.characters.find(x => x.id === id) : undefined;
        const name = w?.name ?? c?.name ?? 'Empty';
        const art = w ? weaponArt(w.stats.weaponClass) : c ? characterArt(c.look) : icon('plus');
        const b = h(
          'button',
          { type: 'button', class: 'ui-slot', testid: `loadout-slot-${slot}`, 'aria-pressed': String(target === slot), 'aria-label': `${SLOT_LABEL[slot]}: ${name}. Choose a ${slot === 'character' ? 'character' : 'weapon'} for this slot` },
          h('span', { class: 'ui-item-art' }, art),
          h('span', { class: 'ui-slot-text' }, h('span', { class: 'ui-label' }, SLOT_LABEL[slot]), h('span', { class: 'ui-slot-name ui-truncate' }, name)),
        );
        b.addEventListener('click', () => {
          target = target === slot ? null : slot;
          const want: Tab = slot === 'character' ? 'characters' : 'weapons';
          renderEquipped();
          renderTarget();
          if (want !== tab) tabsCtl.select(want);
        });
        return b;
      }),
    );
  };

  const renderTarget = () => {
    if (!target) {
      targetNote.hidden = true;
      targetNote.replaceChildren();
      return;
    }
    targetNote.hidden = false;
    targetNote.replaceChildren(
      h('span', null, `Choosing your ${SLOT_LABEL[target].toLowerCase()}. Pick an item to equip it.`),
      button({ label: 'Done', size: 'sm', testid: 'loadout-target-clear', onClick: () => { target = null; renderEquipped(); renderTarget(); } }),
    );
  };

  const rerenderAll = () => {
    renderEquipped();
    renderGrid();
    if (drawerItem && drawer?.isOpen()) {
      if (drawerItem.kind === 'weapon') fillWeapon(drawerItem.item);
      else fillCharacter(drawerItem.item);
    }
  };

  const equip = async (slot: LoadoutSlot, id: string, name: string) => {
    const before = effective();
    const changes: [LoadoutSlot, string][] = [[slot, id]];
    if (slot !== 'character') {
      const other: LoadoutSlot = slot === 'primary' ? 'secondary' : 'primary';
      const prev = before[slot];
      if (before[other] === id && prev) changes.push([other, prev]);
    }
    for (const [s, v] of changes) pending[s] = v;
    rerenderAll();
    ctx.toast(`${name} equipped as ${SLOT_LABEL[slot].toLowerCase()}.`, 'ok');
    try {
      for (const [s, v] of changes) await ctx.bridge.equip(s, v);
    } catch (e) {
      ctx.toast(e instanceof Error && e.message ? e.message : 'Could not equip that.', 'error');
    } finally {
      for (const [s] of changes) delete pending[s];
      rerenderAll();
    }
    if (target === slot) {
      target = null;
      renderEquipped();
      renderTarget();
    }
  };

  const equipButton = (slot: LoadoutSlot, id: string, name: string) => {
    const on = slotsOf(id).includes(slot);
    const preferred = target === slot || (!target && slot !== 'secondary');
    return button({
      label: on ? `${SLOT_LABEL[slot]} (equipped)` : slot === 'character' ? 'Equip character' : `Equip as ${SLOT_LABEL[slot].toLowerCase()}`,
      icon: on ? 'check' : undefined,
      variant: preferred && !on ? 'primary' : 'secondary',
      disabled: on,
      block: true,
      testid: `loadout-equip-${slot}`,
      onClick: () => void equip(slot, id, name),
    });
  };

  const fillWeapon = (w: OwnedWeapon) => {
    drawerTitle.textContent = w.name;
    const s = w.stats;
    setBody(
      h('div', { class: 'ui-drawer-hero' }, h('span', { class: 'ui-item-art', 'data-size': 'lg' }, weaponArt(s.weaponClass, 'var(--fg)')), h('div', { class: 'ui-row', 'data-gap': '1' }, chip(CLASS_LABEL[s.weaponClass]), chip(s.fireMode === 'projectile' ? 'Projectile' : 'Hitscan'), chip(s.auto ? 'Automatic' : 'Semi-auto'), chip(w.source === 'forged' ? 'Forged' : 'Starter', w.source === 'forged' ? 'brand' : undefined))),
      h(
        'section',
        { class: 'ui-region' },
        h('h3', { class: 'ui-region-title' }, 'Stats against class bounds'),
        h('div', { class: 'ui-facts' }, h('span', null, h('span', { class: 'ui-label' }, 'DPS'), h('span', { class: 'ui-fact-value ui-num', testid: 'loadout-dps' }, sustainedDps(s).toFixed(0))), h('span', null, h('span', { class: 'ui-label' }, 'TTK 100 HP'), h('span', { class: 'ui-fact-value ui-num', testid: 'loadout-ttk' }, `${ttkSeconds(s).toFixed(2)} s`))),
        ...weaponStatBars(s, 'loadout-stat'),
        h('p', { class: 'ui-hint' }, 'Shaded band: allowed range for this class. Tick: class average.'),
      ),
      w.prompt ? h('section', { class: 'ui-region' }, h('h3', { class: 'ui-region-title' }, 'Prompt'), h('p', { class: 'ui-drawer-prompt', testid: 'loadout-prompt' }, `“${w.prompt}”`)) : null,
      h(
        'div',
        { class: 'ui-stack' },
        equipButton('primary', w.id, w.name),
        equipButton('secondary', w.id, w.name),
        w.source === 'forged' && w.prompt ? button({ label: 'Open in forge', icon: 'anvil', block: true, testid: 'loadout-reforge', onClick: () => { getDrawer().close(); ctx.go('forge', { prompt: w.prompt }); } }) : null,
      ),
    );
  };

  const fillCharacter = (c: OwnedCharacter) => {
    drawerTitle.textContent = c.name;
    const sw = (label: string, color: string) => h('span', { class: 'ui-swatch' }, h('span', { class: 'ui-swatch-color', style: `background: ${color}` }), label);
    setBody(
      h('div', { class: 'ui-drawer-hero' }, h('span', { class: 'ui-item-art', 'data-size': 'lg' }, characterArt(c.look)), h('div', { class: 'ui-row', 'data-gap': '1' }, chip(c.source === 'forged' ? 'Forged' : 'Starter', c.source === 'forged' ? 'brand' : undefined), chip('Cosmetic only'))),
      h('section', { class: 'ui-region' }, h('h3', { class: 'ui-region-title' }, 'Look'), h('div', { class: 'ui-swatches' }, sw('Fur', c.look.fur), sw('Outfit', c.look.outfit), sw('Accent', c.look.accent), sw('Eyes', c.look.eyes)), h('p', { class: 'ui-hint' }, `Headwear: ${c.look.hat}. Extra: ${c.look.extra}. Every character shares the same hitbox.`)),
      c.prompt ? h('section', { class: 'ui-region' }, h('h3', { class: 'ui-region-title' }, 'Prompt'), h('p', { class: 'ui-drawer-prompt', testid: 'loadout-prompt' }, `“${c.prompt}”`)) : null,
      h('div', { class: 'ui-stack' }, equipButton('character', c.id, c.name), c.source === 'forged' && c.prompt ? button({ label: 'Open in character forge', icon: 'user', block: true, testid: 'loadout-reforge', onClick: () => { getDrawer().close(); ctx.go('character', { prompt: c.prompt }); } }) : null),
    );
  };

  const openWeapon = (w: OwnedWeapon, origin: Element) => {
    drawerItem = { kind: 'weapon', item: w };
    fillWeapon(w);
    getDrawer().open(origin);
  };
  const openCharacter = (c: OwnedCharacter, origin: Element) => {
    drawerItem = { kind: 'character', item: c };
    fillCharacter(c);
    getDrawer().open(origin);
  };

  const view = h('div', { class: 'ui-stack', 'data-gap': '3' });
  const tabsCtl = tabs<Tab>({
    label: 'Inventory',
    testid: 'loadout-tabs',
    value: tab,
    items: [
      { value: 'weapons', label: 'Weapons' },
      { value: 'characters', label: 'Characters' },
    ],
    render: v => {
      tab = v;
      if (tab === 'characters') classFilter = null;
      if (target && (target === 'character') !== (tab === 'characters')) {
        target = null;
        renderEquipped();
        renderTarget();
      }
      renderFilters();
      renderGrid();
      view.replaceChildren(h('div', { class: 'ui-loadout-toolbar' }, search, filterBar), grid);
      return view;
    },
  });

  ctx.bridge.inventory.subscribe(() => rerenderAll(), false);
  ctx.bridge.loadout.subscribe(() => rerenderAll(), false);

  const el = screenShell(ctx, {
    title: 'Loadout',
    testid: 'loadout',
    body: [
      h('section', { class: 'ui-region', 'aria-labelledby': 'loadout-eq-title' }, h('h2', { class: 'ui-region-title', id: 'loadout-eq-title' }, 'Equipped'), equipped, targetNote),
      h(
        'div',
        { class: 'ui-row ui-loadout-forge' },
        button({ label: 'Forge a weapon', icon: 'anvil', variant: 'accent', testid: 'loadout-forge', onClick: () => ctx.go('forge') }),
        button({ label: 'Forge a character', icon: 'user', testid: 'loadout-character', onClick: () => ctx.go('character') }),
      ),
      tabsCtl.el,
    ],
  });

  return {
    el,
    enter(params: NavParams) {
      if (params.tab && params.tab !== tab) tabsCtl.select(params.tab);
      rerenderAll();
      renderTarget();
    },
    leave() {
      if (drawer?.isOpen()) drawer.close();
    },
  };
}
