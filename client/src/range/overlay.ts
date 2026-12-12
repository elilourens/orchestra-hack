import type { Camera } from 'three';
import { Vector3 } from 'three';
import type { RangeWeapon } from './catalog.ts';

export interface DamageNumber {
  el: HTMLDivElement;
  pos: Vector3;
  born: number;
  text: string;
  zone: 'head' | 'body' | 'splash';
  targetId: string;
  value: number;
}

const NUMBER_LIFE_MS = 1100;
const MAX_NUMBERS = 40;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  parent?.appendChild(e);
  return e;
}

export interface StatLine {
  label: string;
  value: string;
  tone?: 'good' | 'bad' | 'dim';
}

export class RangeOverlay {
  readonly root: HTMLDivElement;
  private readonly cross: HTMLDivElement;
  private readonly marker: HTMLDivElement;
  private readonly numbers: HTMLDivElement;
  private readonly statsBody: HTMLDivElement;
  private readonly measureBody: HTMLDivElement;
  private readonly rackList: HTMLOListElement;
  private readonly ammo: HTMLDivElement;
  private readonly weaponName: HTMLDivElement;
  private readonly fpsEl: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  readonly backLink: HTMLAnchorElement;
  private markerUntil = 0;
  private toastUntil = 0;
  private readonly live: DamageNumber[] = [];
  readonly history: { text: string; zone: string; targetId: string; value: number }[] = [];
  private readonly tmp = new Vector3();
  onPick: ((key: string) => void) | null = null;

  constructor(parent: HTMLElement, backHref: string) {
    this.root = el('div', 'rg-root', parent);
    this.numbers = el('div', 'rg-numbers', this.root);
    this.cross = el('div', 'rg-cross', this.root);
    for (const side of ['t', 'r', 'b', 'l']) el('i', `rg-cross-${side}`, this.cross);
    this.marker = el('div', 'rg-marker', this.root);
    this.marker.dataset.testid = 'range-hitmarker';
    const top = el('div', 'rg-top', this.root);
    el('div', 'rg-title', top, 'Weapon test range');
    this.hint = el('div', 'rg-hint', top, 'Click to aim · WASD move · Shift sprint · C crouch · LMB fire · R reload · Q/E or 1-9 weapon · Z zombie tier · V zombie on/off · X reset · B menu');
    this.backLink = el('a', 'rg-back', top, 'Back to menu');
    this.backLink.href = backHref;
    this.backLink.dataset.testid = 'range-back';
    const stats = el('div', 'rg-panel rg-stats', this.root);
    stats.dataset.testid = 'range-stats';
    this.weaponName = el('div', 'rg-weapon', stats, '');
    this.statsBody = el('div', 'rg-grid', stats);
    el('div', 'rg-sub', stats, 'Measured');
    this.measureBody = el('div', 'rg-grid', stats);
    this.measureBody.dataset.testid = 'range-measured';
    const rack = el('div', 'rg-panel rg-rack', this.root);
    el('div', 'rg-sub', rack, 'Weapon rack');
    this.rackList = el('ol', 'rg-rack-list', rack);
    this.rackList.dataset.testid = 'range-rack';
    this.ammo = el('div', 'rg-ammo', this.root);
    this.ammo.dataset.testid = 'range-ammo';
    this.fpsEl = el('div', 'rg-fps', this.root);
    this.toastEl = el('div', 'rg-toast', this.root);
  }

  setRack(list: readonly RangeWeapon[], current: string): void {
    this.rackList.replaceChildren();
    list.forEach((w, i) => {
      const li = el('li', `rg-rack-item${w.key === current ? ' rg-on' : ''}`, this.rackList);
      li.dataset.key = w.key;
      li.dataset.testid = 'range-rack-item';
      el('span', 'rg-rack-idx', li, i < 9 ? String(i + 1) : '');
      el('span', 'rg-rack-name', li, w.name);
      el('span', `rg-rack-src rg-src-${w.source}`, li, w.source);
      li.addEventListener('mousedown', e => {
        e.stopPropagation();
        this.onPick?.(w.key);
      });
    });
    this.rackList.querySelector('.rg-on')?.scrollIntoView({ block: 'nearest' });
  }

  setWeapon(title: string, lines: StatLine[]): void {
    this.weaponName.textContent = title;
    this.fill(this.statsBody, lines);
  }

  setMeasured(lines: StatLine[]): void {
    this.fill(this.measureBody, lines);
  }

  private fill(host: HTMLElement, lines: StatLine[]): void {
    const rows = host.children;
    while (rows.length > lines.length * 2) host.lastChild?.remove();
    lines.forEach((l, i) => {
      let k = rows[i * 2] as HTMLElement | undefined;
      let v = rows[i * 2 + 1] as HTMLElement | undefined;
      if (!k || !v) {
        k = el('span', 'rg-k', host);
        v = el('span', 'rg-v', host);
      }
      if (k.textContent !== l.label) k.textContent = l.label;
      if (v.textContent !== l.value) v.textContent = l.value;
      const cls = `rg-v${l.tone ? ` rg-${l.tone}` : ''}`;
      if (v.className !== cls) v.className = cls;
      v.dataset.key = l.label;
    });
  }

  setAmmo(ammo: number, mag: number, reloading: boolean): void {
    const t = reloading ? 'RELOADING' : `${ammo} / ${mag}`;
    if (this.ammo.textContent !== t) this.ammo.textContent = t;
  }

  setFps(text: string): void {
    if (this.fpsEl.textContent !== text) this.fpsEl.textContent = text;
  }

  setCrosshair(gapPx: number): void {
    this.cross.style.setProperty('--gap', `${Math.min(120, Math.max(4, gapPx)).toFixed(1)}px`);
  }

  hitMarker(kind: 'body' | 'head' | 'kill', now: number): void {
    this.marker.dataset.kind = kind;
    this.marker.classList.add('rg-show');
    this.markerUntil = now + (kind === 'kill' ? 420 : 200);
  }

  toast(text: string, now: number): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('rg-show');
    this.toastUntil = now + 1800;
  }

  damage(value: number, zone: 'head' | 'body' | 'splash', targetId: string, x: number, y: number, z: number, now: number): void {
    const text = Number.isInteger(value) ? String(value) : value.toFixed(1);
    const n = el('div', `rg-num rg-num-${zone}`, this.numbers, text);
    n.dataset.testid = 'range-damage';
    n.dataset.value = String(value);
    n.dataset.zone = zone;
    n.dataset.target = targetId;
    this.live.push({ el: n, pos: new Vector3(x + (Math.random() - 0.5) * 0.25, y, z), born: now, text, zone, targetId, value });
    this.history.push({ text, zone, targetId, value });
    if (this.history.length > 400) this.history.splice(0, this.history.length - 400);
    while (this.live.length > MAX_NUMBERS) this.live.shift()?.el.remove();
  }

  update(camera: Camera, w: number, h: number, now: number): void {
    if (this.markerUntil && now > this.markerUntil) {
      this.marker.classList.remove('rg-show');
      this.markerUntil = 0;
    }
    if (this.toastUntil && now > this.toastUntil) {
      this.toastEl.classList.remove('rg-show');
      this.toastUntil = 0;
    }
    for (let i = this.live.length - 1; i >= 0; i--) {
      const d = this.live[i]!;
      const age = now - d.born;
      if (age > NUMBER_LIFE_MS) {
        d.el.remove();
        this.live.splice(i, 1);
        continue;
      }
      const k = age / NUMBER_LIFE_MS;
      this.tmp.copy(d.pos);
      this.tmp.y += k * 0.7;
      this.tmp.project(camera);
      if (this.tmp.z > 1) {
        d.el.style.opacity = '0';
        continue;
      }
      const sx = (this.tmp.x * 0.5 + 0.5) * w;
      const sy = (-this.tmp.y * 0.5 + 0.5) * h;
      d.el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -50%) scale(${(1.15 - k * 0.25).toFixed(3)})`;
      d.el.style.opacity = String(Math.min(1, 1.6 - k * 1.6));
    }
  }

  dispose(): void {
    this.root.remove();
  }
}
