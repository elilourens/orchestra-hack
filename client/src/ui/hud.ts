export interface ScoreRow {
  name: string;
  kills: number;
  deaths: number;
  zombieKills: number;
  score: number;
  local: boolean;
  alive: boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent: HTMLElement, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  parent.appendChild(e);
  return e;
}

export class Hud {
  readonly root: HTMLDivElement;
  private readonly hp: HTMLDivElement;
  private readonly hpBar: HTMLDivElement;
  private readonly ammo: HTMLDivElement;
  private readonly weapon: HTMLDivElement;
  private readonly kills: HTMLDivElement;
  private readonly hit: HTMLDivElement;
  private readonly feed: HTMLDivElement;
  private readonly board: HTMLDivElement;
  private readonly boardBody: HTMLTableSectionElement;
  private readonly death: HTMLDivElement;
  private readonly deathText: HTMLDivElement;
  private readonly flashEl: HTMLDivElement;
  private readonly net: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;
  private readonly staminaBar: HTMLDivElement;
  private readonly staminaBox: HTMLDivElement;
  private readonly waveEl: HTMLDivElement;
  private lastStamina = -1;
  private lastWave = '';
  private hitT = 0;
  private flashT = 0;
  private toastT = 0;
  private readonly feedRows: { text: string; t: number }[] = [];
  private lastHp = -1;
  private lastAmmo = '';
  private lastKills = -1;
  private boardVisible = false;
  private boardKey = '';
  rows: string[] = [];

  constructor(parent: HTMLElement) {
    this.root = el('div', 'hud', parent);
    const cross = el('div', 'crosshair', this.root);
    for (const c of ['t', 'b', 'l', 'r']) el('i', `ch-${c}`, cross);
    this.hit = el('div', 'hitmarker', this.root);
    for (const c of ['a', 'b', 'c', 'd']) el('i', `hm-${c}`, this.hit);
    const hpBox = el('div', 'hp-box plate', this.root);
    el('span', 'micro', hpBox, 'HEALTH');
    this.hp = el('div', 'hp-num', hpBox, '100');
    const track = el('div', 'hp-track', hpBox);
    this.hpBar = el('div', 'hp-bar', track);
    this.staminaBox = el('div', 'stamina-track', hpBox);
    this.staminaBar = el('div', 'stamina-bar', this.staminaBox);
    const ammoBox = el('div', 'ammo-box plate', this.root);
    this.weapon = el('div', 'weapon-name', ammoBox, '');
    this.ammo = el('div', 'ammo-num', ammoBox, '0');
    this.kills = el('div', 'kills plate', this.root, 'K 0');
    this.waveEl = el('div', 'wave plate', this.root, '');
    this.waveEl.style.display = 'none';
    this.net = el('div', 'net micro', this.root, '');
    this.feed = el('div', 'killfeed', this.root);
    this.board = el('div', 'scoreboard plate', this.root);
    el('div', 'sb-title', this.board, 'SCOREBOARD');
    const table = el('table', 'sb-table', this.board);
    const head = el('thead', '', table);
    const hr = el('tr', '', head);
    for (const h of ['#', 'PLAYER', 'K', 'D', 'ZK', 'SCORE']) el('th', '', hr, h);
    this.boardBody = el('tbody', '', table);
    this.death = el('div', 'death', this.root);
    el('div', 'death-title', this.death, 'ELIMINATED');
    this.deathText = el('div', 'death-sub', this.death, '');
    this.flashEl = el('div', 'dmg-flash', this.root);
    this.toastEl = el('div', 'toast plate', this.root);
    this.board.style.display = 'none';
    this.death.style.display = 'none';
  }

  setHp(hp: number): void {
    const v = Math.max(0, Math.round(hp));
    if (v === this.lastHp) return;
    if (this.lastHp >= 0 && v < this.lastHp) this.damageFlash();
    this.lastHp = v;
    this.hp.textContent = String(v);
    this.hpBar.style.transform = `scaleX(${Math.min(1, v / 100)})`;
    this.hp.dataset.band = v > 60 ? 'hi' : v > 30 ? 'mid' : 'lo';
  }

  setAmmo(ammo: number, mag: number, reloading: boolean, name: string): void {
    const s = reloading ? `RELOADING|${name}` : `${ammo} / ${mag}|${name}`;
    if (s === this.lastAmmo) return;
    this.lastAmmo = s;
    this.ammo.textContent = reloading ? 'RELOADING' : `${ammo} / ${mag}`;
    this.ammo.dataset.low = !reloading && ammo <= Math.ceil(mag / 4) ? '1' : '0';
    this.weapon.textContent = name;
  }

  private disconnectEl: HTMLDivElement | null = null;

  setDisconnected(v: boolean): void {
    if (!v) {
      this.disconnectEl?.remove();
      this.disconnectEl = null;
      return;
    }
    if (this.disconnectEl) return;
    const box = el('div', 'death', this.root);
    box.style.display = 'flex';
    box.setAttribute('role', 'alert');
    el('div', 'death-title', box, 'CONNECTION LOST');
    el('div', 'death-sub', box, 'The game server closed the connection.');
    const btn = el('button', 'disconnect-retry', box, 'Reconnect');
    btn.addEventListener('click', () => location.reload());
    this.disconnectEl = box;
  }

  get disconnected(): boolean {
    return this.disconnectEl !== null;
  }

  setStamina(frac: number, exhausted: boolean): void {
    const v = Math.round(Math.max(0, Math.min(1, frac)) * 100);
    const key = v + (exhausted ? 1000 : 0);
    if (key === this.lastStamina) return;
    this.lastStamina = key;
    this.staminaBar.style.transform = `scaleX(${v / 100})`;
    this.staminaBox.dataset.exhausted = exhausted ? '1' : '0';
  }

  setWave(text: string): void {
    if (text === this.lastWave) return;
    this.lastWave = text;
    this.waveEl.textContent = text;
    this.waveEl.style.display = text ? 'block' : 'none';
  }

  get waveText(): string {
    return this.lastWave;
  }

  setKills(k: number): void {
    if (k === this.lastKills) return;
    this.lastKills = k;
    this.kills.textContent = `K ${k}`;
  }

  setNet(text: string): void {
    this.net.textContent = text;
  }

  hitMarker(head: boolean, kill: boolean): void {
    this.hitT = kill ? 0.35 : 0.16;
    this.hit.dataset.kind = kill ? 'kill' : head ? 'head' : 'body';
  }

  damageFlash(): void {
    this.flashT = 0.3;
  }

  get flash(): number {
    return Math.max(0, this.flashT / 0.3) * 0.6;
  }

  killFeed(text: string, now: number): void {
    this.feedRows.push({ text, t: now });
    while (this.feedRows.length > 5) this.feedRows.shift();
    this.renderFeed(now);
  }

  get feedTexts(): string[] {
    return this.feedRows.map(r => r.text);
  }

  private renderFeed(now: number): void {
    const live = this.feedRows.filter(r => now - r.t < 6000);
    this.feed.replaceChildren(...live.map(r => {
      const d = document.createElement('div');
      d.className = 'feed-row';
      d.textContent = r.text;
      return d;
    }));
  }

  toast(text: string): void {
    this.toastEl.textContent = text;
    this.toastEl.style.opacity = '1';
    this.toastT = 2.5;
  }

  showBoard(v: boolean): void {
    this.boardVisible = v;
    this.board.style.display = v ? 'block' : 'none';
  }

  get boardShown(): boolean {
    return this.boardVisible;
  }

  setBoard(rows: ScoreRow[]): void {
    const sorted = [...rows].sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name));
    const key = sorted.map(r => `${r.name}:${r.kills}:${r.deaths}:${r.zombieKills}:${r.score}:${r.local ? 1 : 0}:${r.alive ? 1 : 0}`).join('|');
    if (key === this.boardKey) return;
    this.boardKey = key;
    this.rows = sorted.map((r, i) => `${i + 1} ${r.name} ${r.kills} ${r.deaths} ${r.zombieKills} ${r.score}`);
    this.boardBody.replaceChildren(...sorted.map((r, i) => {
      const tr = document.createElement('tr');
      if (r.local) tr.className = 'me';
      if (!r.alive) tr.classList.add('dead');
      for (const v of [String(i + 1), r.name, String(r.kills), String(r.deaths), String(r.zombieKills), String(r.score)]) {
        const td = document.createElement('td');
        td.textContent = v;
        tr.appendChild(td);
      }
      return tr;
    }));
  }

  setDeath(visible: boolean, text: string): void {
    this.death.style.display = visible ? 'flex' : 'none';
    if (visible) this.deathText.textContent = text;
  }

  update(dt: number, now: number): void {
    this.hitT = Math.max(0, this.hitT - dt);
    this.hit.style.opacity = this.hitT > 0 ? '1' : '0';
    this.flashT = Math.max(0, this.flashT - dt);
    this.flashEl.style.opacity = String(this.flash);
    if (this.toastT > 0) {
      this.toastT -= dt;
      if (this.toastT <= 0) this.toastEl.style.opacity = '0';
    }
    if (this.feedRows.length > 0 && now - this.feedRows[0]!.t > 6000) {
      this.feedRows.shift();
      this.renderFeed(now);
    }
  }
}
