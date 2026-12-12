import type { MapEntry } from '../game/game.ts';
import type { WeaponView } from '../net/net.ts';

export interface LandingChoice {
  mapId: string;
  name: string;
  weaponId: bigint | null;
}

export class Landing {
  readonly root: HTMLDivElement;
  private readonly mapsEl: HTMLDivElement;
  private readonly weaponsEl: HTMLSelectElement;
  private readonly nameEl: HTMLInputElement;
  private readonly statusEl: HTMLDivElement;
  readonly forgeSlot: HTMLDivElement;
  private selected = '';
  private onPlay: ((c: LandingChoice) => void) | null = null;

  constructor(parent: HTMLElement, defaultName: string) {
    this.root = document.createElement('div');
    this.root.className = 'landing';
    const col = document.createElement('div');
    col.className = 'landing-col';
    const logo = document.createElement('h1');
    logo.className = 'logo';
    logo.textContent = 'CORGI ARENA';
    const tag = document.createElement('div');
    tag.className = 'tagline';
    tag.textContent = 'prompt your weapon. frag your friends.';
    this.nameEl = document.createElement('input');
    this.nameEl.className = 'name-input';
    this.nameEl.placeholder = 'CALLSIGN';
    this.nameEl.maxLength = 24;
    this.nameEl.value = defaultName;
    const mapsTitle = document.createElement('div');
    mapsTitle.className = 'micro';
    mapsTitle.textContent = 'MAP';
    this.mapsEl = document.createElement('div');
    this.mapsEl.className = 'maps';
    const wTitle = document.createElement('div');
    wTitle.className = 'micro';
    wTitle.textContent = 'STARTER WEAPON';
    this.weaponsEl = document.createElement('select');
    this.weaponsEl.className = 'weapon-select';
    const play = document.createElement('button');
    play.className = 'btn play';
    play.textContent = 'PLAY';
    play.addEventListener('click', () => this.play());
    this.statusEl = document.createElement('div');
    this.statusEl.className = 'status micro';
    col.append(logo, tag, this.nameEl, mapsTitle, this.mapsEl, wTitle, this.weaponsEl, play, this.statusEl);
    this.forgeSlot = document.createElement('div');
    this.forgeSlot.className = 'landing-forge';
    this.root.append(col, this.forgeSlot);
    parent.appendChild(this.root);
  }

  setMaps(entries: MapEntry[], def: string): void {
    this.selected = def;
    this.mapsEl.replaceChildren(...entries.map(e => {
      const b = document.createElement('button');
      b.className = 'map-card';
      b.textContent = e.name;
      b.dataset.id = e.id;
      if (e.id === def) b.classList.add('on');
      b.addEventListener('click', () => {
        this.selected = e.id;
        for (const c of Array.from(this.mapsEl.children)) c.classList.toggle('on', (c as HTMLElement).dataset.id === e.id);
      });
      return b;
    }));
  }

  setWeapons(weapons: WeaponView[], current: bigint | null): void {
    const presets = weapons.filter(w => w.isPreset).sort((a, b) => (a.id < b.id ? -1 : 1));
    const prev = this.weaponsEl.value;
    this.weaponsEl.replaceChildren(...presets.map(w => {
      const o = document.createElement('option');
      o.value = w.id.toString();
      o.textContent = `${w.name} (${w.stats.weaponClass})`;
      return o;
    }));
    if (prev && presets.some(w => w.id.toString() === prev)) this.weaponsEl.value = prev;
    else if (current !== null) this.weaponsEl.value = current.toString();
  }

  status(text: string): void {
    this.statusEl.textContent = text;
  }

  onPlayClicked(cb: (c: LandingChoice) => void): void {
    this.onPlay = cb;
  }

  private play(): void {
    if (!this.selected || !this.onPlay) return;
    const w = this.weaponsEl.value;
    this.onPlay({ mapId: this.selected, name: this.nameEl.value.trim(), weaponId: w ? BigInt(w) : null });
  }

  hide(): void {
    this.root.style.display = 'none';
  }

  show(): void {
    this.root.style.display = 'flex';
  }
}
