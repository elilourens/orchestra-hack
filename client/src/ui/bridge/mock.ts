import { clampWeapon, type ForgeEvent, type ForgeStatusEvent, type GenerateResult, normalizePrompt } from '@oh/shared';
import { Signal } from '../core/signal.ts';
import { forgeHealth, forgeStream } from './forgeHttp.ts';
import { BOT_NAMES, characterName, hashString, mockConceptImage, mockLook, mockWeaponStats, STARTER_CHARACTERS, STARTER_WEAPONS } from './mockData.ts';
import type {
  Capabilities,
  CharacterEvent,
  CharacterResult,
  ConnState,
  EndOfMatch,
  ForgeHandlers,
  ForgeRequest,
  GameMode,
  Inventory,
  Loadout,
  LoadoutSlot,
  MapId,
  MatchSummary,
  OwnedCharacter,
  OwnedWeapon,
  PromptCacheHit,
  RoomState,
  UiBridge,
} from './types.ts';

export interface MockOptions {
  forgeBase?: string;
  latencyMs?: number;
  failConnect?: boolean;
  storage?: Storage | null;
  useForgeService?: boolean;
  forgeStepMs?: number;
}

const MOCK_CAPS: Capabilities = {
  matchList: 'mock',
  createMatch: 'mock',
  modes: 'mock',
  ready: 'mock',
  loadout: 'mock',
  secondarySlot: 'mock',
  characters: 'mock',
  characterForge: 'mock',
  forge: 'mock',
  promptCache: 'mock',
  endOfMatch: 'mock',
  onlineCount: 'mock',
};

const CACHE_KEY = 'corgiwars.promptcache';

function abortError(): Error {
  const e = new Error('cancelled');
  e.name = 'AbortError';
  return e;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class MockBridge implements UiBridge {
  readonly kind = 'mock' as const;
  readonly caps: Capabilities = { ...MOCK_CAPS };
  readonly connection = new Signal<ConnState>({ kind: 'connecting' });
  readonly myName = new Signal('Stray');
  readonly onlineCount = new Signal(0);
  readonly matches = new Signal<MatchSummary[]>([]);
  readonly room = new Signal<RoomState | null>(null);
  readonly inventory = new Signal<Inventory>({ weapons: [...STARTER_WEAPONS], characters: [...STARTER_CHARACTERS] });
  readonly loadout = new Signal<Loadout>({ primary: 'preset:rifle', secondary: 'preset:pistol', character: 'starter:barista' });
  readonly lastMatch = new Signal<EndOfMatch | null>(null);
  private readonly opts: MockOptions;
  private failConnect: boolean;
  private seq = 100;
  private forgeLive: boolean | null = null;
  private readonly storage: Storage | null;

  constructor(opts: MockOptions = {}) {
    this.opts = opts;
    this.failConnect = opts.failConnect ?? false;
    this.storage = opts.storage === undefined ? (typeof localStorage === 'undefined' ? null : localStorage) : opts.storage;
  }

  setFailConnect(v: boolean): void {
    this.failConnect = v;
  }

  private wait(ms?: number): Promise<void> {
    return sleep(ms ?? this.opts.latencyMs ?? 120);
  }

  async connect(): Promise<void> {
    this.connection.set({ kind: 'connecting' });
    await this.wait(250);
    if (this.failConnect) {
      this.connection.set({ kind: 'error', reason: 'Could not reach the game server.' });
      throw new Error('Could not reach the game server.');
    }
    this.connection.set({ kind: 'online' });
    this.onlineCount.set(7);
    this.matches.set([
      { id: 'm1', name: 'Graveyard shift', mapId: 'corgi-horror', mode: 'zombies', players: 3, maxPlayers: 8, state: 'open' },
      { id: 'm2', name: 'Latte brawl', mapId: 'corgi-cafe', mode: 'pvp', players: 6, maxPlayers: 8, state: 'running' },
      { id: 'm3', name: 'Last orders', mapId: 'corgi-horror', mode: 'mixed', players: 1, maxPlayers: 6, state: 'open' },
    ]);
  }

  disconnect(reason: string): void {
    this.connection.set({ kind: 'offline', reason });
  }

  async setName(name: string): Promise<void> {
    const n = name.trim().slice(0, 24);
    if (!n) throw new Error('Pick a name first.');
    this.myName.set(n);
    await this.wait(40);
  }

  private makeRoom(m: MatchSummary, host: boolean): RoomState {
    const others = Math.max(0, m.players - 1);
    const members = [
      { id: 'me', name: this.myName.get(), ready: false, isYou: true, isHost: host },
      ...Array.from({ length: others }, (_, i) => ({ id: `bot${i}`, name: BOT_NAMES[(hashString(m.id) + i) % BOT_NAMES.length]!, ready: i % 2 === 0, isYou: false, isHost: !host && i === 0 })),
    ];
    return { match: m, members, canStart: host };
  }

  async quickPlay(mapId: MapId, mode: GameMode): Promise<MatchSummary> {
    await this.wait();
    const open = this.matches.get().find(m => m.mapId === mapId && m.mode === mode && m.state === 'open' && m.players < m.maxPlayers);
    if (open) return this.joinMatch(open.id);
    return this.createMatch({ mapId, mode, name: `${this.myName.get()}'s match`, maxPlayers: 8 });
  }

  async createMatch(opts: { mapId: MapId; mode: GameMode; name: string; maxPlayers: number }): Promise<MatchSummary> {
    await this.wait();
    this.seq += 1;
    const m: MatchSummary = { id: `m${this.seq}`, name: opts.name.trim().slice(0, 32) || 'Untitled match', mapId: opts.mapId, mode: opts.mode, players: 1, maxPlayers: Math.min(16, Math.max(2, opts.maxPlayers)), state: 'open' };
    this.matches.update(list => [m, ...list]);
    this.room.set(this.makeRoom(m, true));
    return m;
  }

  async joinMatch(id: string): Promise<MatchSummary> {
    await this.wait();
    const m = this.matches.get().find(x => x.id === id);
    if (!m) throw new Error('That match has ended.');
    if (m.players >= m.maxPlayers) throw new Error('That match is full.');
    const joined = { ...m, players: m.players + 1 };
    this.matches.update(list => list.map(x => (x.id === id ? joined : x)));
    this.room.set(this.makeRoom(joined, false));
    return joined;
  }

  async setReady(ready: boolean): Promise<void> {
    const r = this.room.get();
    if (!r) return;
    this.room.set({ ...r, members: r.members.map(m => (m.isYou ? { ...m, ready } : m)), canStart: r.members.some(m => m.isYou && m.isHost) });
    await this.wait(60);
  }

  async startMatch(): Promise<void> {
    const r = this.room.get();
    if (!r) throw new Error('Not in a match.');
    await this.wait();
    this.room.set({ ...r, match: { ...r.match, state: 'running' } });
  }

  async leaveMatch(): Promise<void> {
    const r = this.room.get();
    this.room.set(null);
    if (r) this.matches.update(list => list.map(x => (x.id === r.match.id ? { ...x, players: Math.max(0, x.players - 1) } : x)).filter(x => x.players > 0 || x.state === 'open'));
    await this.wait(40);
  }

  async equip(slot: LoadoutSlot, id: string): Promise<void> {
    const inv = this.inventory.get();
    if (slot === 'character' ? !inv.characters.some(c => c.id === id) : !inv.weapons.some(w => w.id === id)) throw new Error('You do not own that item.');
    this.loadout.update(l => ({ ...l, [slot]: id }));
    await this.wait(40);
  }

  async forgeHealth() {
    if (this.opts.useForgeService === false) return null;
    const hRes = await forgeHealth(this.opts.forgeBase ?? '');
    this.forgeLive = hRes !== null;
    this.caps.forge = hRes ? (hRes.mock ? 'mock' : 'live') : 'mock';
    return hRes ? { mock: hRes.mock, generators: hRes.generators } : null;
  }

  async forgeWeapon(req: ForgeRequest, handlers: ForgeHandlers, signal: AbortSignal): Promise<GenerateResult> {
    if (this.forgeLive === null) await this.forgeHealth();
    if (this.forgeLive) return forgeStream(this.opts.forgeBase ?? '', req, handlers.onEvent, signal);
    return this.localForge(req, handlers.onEvent, signal);
  }

  private async localForge(req: ForgeRequest, onEvent: (ev: ForgeEvent) => void, signal: AbortSignal): Promise<GenerateResult> {
    const started = performance.now();
    const step = this.opts.forgeStepMs ?? 160;
    const stages: ForgeStatusEvent[] = [
      { type: 'status', message: 'accepted', stage: 'accepted' },
      { type: 'status', message: 'painting a concept image', stage: 'concept' },
      { type: 'status', message: 'concept painted (mock)', stage: 'concept', image: mockConceptImage(req.prompt, 'weapon') },
      { type: 'status', message: 'generating with img3d-fal (mock)', stage: 'script' },
      { type: 'status', message: 'fal upload', stage: 'script' },
      { type: 'status', message: 'fal queued (queue 1)', stage: 'script' },
      { type: 'status', message: 'fal in_progress', stage: 'script' },
      { type: 'status', message: 'fal completed', stage: 'script' },
      { type: 'status', message: 'fal download', stage: 'script' },
      { type: 'status', message: 'fal postprocess', stage: 'script' },
      { type: 'status', message: 'fal mesh 24000 -> 900 tris', stage: 'optimize' },
    ];
    for (const ev of stages) {
      onEvent(ev);
      await sleep(ev.message === 'fal in_progress' ? step * 3 : step, signal);
    }
    if (/\bfail\b/i.test(req.prompt)) {
      onEvent({ type: 'error', message: 'The forge could not build that. Try a different prompt.' });
      throw new Error('The forge could not build that. Try a different prompt.');
    }
    const stats = mockWeaponStats(req.prompt);
    const id = hashString(normalizePrompt(req.prompt)).toString(16).padStart(8, '0');
    const result: GenerateResult = {
      id,
      prompt: req.prompt,
      generator: 'primitives',
      requestedGenerator: req.generator ?? 'kit',
      fallbackFrom: [],
      mode: 'mock',
      cached: false,
      stats,
      glbUrl: '',
      statsUrl: '',
      tris: 900,
      attach: { grip: [0, 0, 0], muzzle: [0, 0.1, -0.6] },
      fit: null,
      conceptUsed: false,
      costUsd: 0,
      ms: Math.round(performance.now() - started),
    };
    onEvent({ type: 'status', message: `done: ${result.generator} (mock), ${result.tris} tris` });
    onEvent({ type: 'done', result });
    return result;
  }

  private readCache(): Record<string, PromptCacheHit> {
    try {
      const t = this.storage?.getItem(CACHE_KEY);
      return t ? (JSON.parse(t) as Record<string, PromptCacheHit>) : {};
    } catch {
      return {};
    }
  }

  private writeCache(c: Record<string, PromptCacheHit>): void {
    try {
      this.storage?.setItem(CACHE_KEY, JSON.stringify(c));
    } catch {
      return;
    }
  }

  async promptCache(prompt: string): Promise<PromptCacheHit | null> {
    const key = normalizePrompt(prompt);
    if (!key) return null;
    if (key === 'haunted espresso machine gun') return { by: 'Mochi', uses: 4, weaponId: null };
    return this.readCache()[key] ?? null;
  }

  async keepWeapon(result: GenerateResult): Promise<OwnedWeapon> {
    await this.wait();
    const stats = clampWeapon(result.stats);
    const w: OwnedWeapon = { id: `forged:${result.id}`, name: stats.name, stats, glbUrl: result.glbUrl, source: 'forged', prompt: result.prompt, generator: result.generator };
    this.inventory.update(inv => ({ ...inv, weapons: [w, ...inv.weapons.filter(x => x.id !== w.id)] }));
    const cache = this.readCache();
    const key = normalizePrompt(result.prompt);
    const prev = cache[key];
    cache[key] = { by: prev?.by ?? this.myName.get(), uses: (prev?.uses ?? 0) + 1, weaponId: w.id };
    this.writeCache(cache);
    return w;
  }

  async forgeCharacter(prompt: string, onEvent: (ev: CharacterEvent) => void, signal: AbortSignal): Promise<CharacterResult> {
    const step = this.opts.forgeStepMs ?? 160;
    const stages: CharacterEvent[] = [
      { type: 'status', message: 'accepted', stage: 'accepted' },
      { type: 'status', message: 'painting a concept image', stage: 'concept' },
      { type: 'status', message: 'concept painted (mock)', stage: 'concept', image: mockConceptImage(prompt, 'character') },
      { type: 'status', message: 'sketching the silhouette', stage: 'script' },
      { type: 'status', message: 'stitching the outfit', stage: 'script' },
      { type: 'status', message: 'fitting to the fixed hitbox', stage: 'optimize' },
    ];
    for (const ev of stages) {
      onEvent(ev);
      await sleep(ev.type === 'status' && ev.message === 'stitching the outfit' ? step * 3 : step, signal);
    }
    if (/\bfail\b/i.test(prompt)) {
      onEvent({ type: 'error', message: 'The tailor gave up on that one. Try a different prompt.' });
      throw new Error('The tailor gave up on that one. Try a different prompt.');
    }
    const result: CharacterResult = { id: hashString(normalizePrompt(prompt)).toString(16), prompt, name: characterName(prompt), look: mockLook(prompt), cached: false, mode: 'mock' };
    onEvent({ type: 'done', result });
    return result;
  }

  async keepCharacter(result: CharacterResult): Promise<OwnedCharacter> {
    await this.wait();
    const c: OwnedCharacter = { id: `char:${result.id}`, name: result.name, prompt: result.prompt, source: 'forged', look: result.look };
    this.inventory.update(inv => ({ ...inv, characters: [c, ...inv.characters.filter(x => x.id !== c.id)] }));
    return c;
  }

  assetUrl(path: string): string {
    if (!path) return '';
    if (/^https?:/.test(path)) return path;
    return `${this.opts.forgeBase ?? ''}${path}`;
  }
}
