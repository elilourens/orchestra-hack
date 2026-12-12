import { DEFAULT_MODE, type CharacterResult as ForgeCharacterResult, type GenerateResult } from '@oh/shared';
import { DbConnection } from '../../bindings/index.ts';
import { Signal } from '../core/signal.ts';
import { forgeCharacterStream, forgeHealth, forgeStream } from './forgeHttp.ts';
import { mockLook } from './mockData.ts';
import { MockBridge } from './mock.ts';
import { matchSummaries, ownedWeapons, parseWeaponKey, type MatchLike, type PlayerLike, promptHit, roomMembers, type WeaponLike, weaponKey } from './stdbMap.ts';
import { rememberForgedWeapon } from '../../range/owned.ts';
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

export interface StdbOptions {
  host: string;
  db: string;
  forgeBase?: string;
  storage?: Storage | null;
  timeoutMs?: number;
  external?: () => Promise<{ conn: DbConnection; identity: string }>;
}

const TOKEN_KEY = 'corgiwars.stdb.token';

const STDB_CAPS: Capabilities = {
  matchList: 'live',
  createMatch: 'mock',
  modes: 'mock',
  ready: 'mock',
  loadout: 'live',
  secondarySlot: 'mock',
  characters: 'live',
  characterForge: 'live',
  forge: 'live',
  promptCache: 'live',
  endOfMatch: 'mock',
  onlineCount: 'live',
};

export class StdbBridge implements UiBridge {
  readonly kind = 'stdb' as const;
  readonly caps: Capabilities = { ...STDB_CAPS };
  readonly connection = new Signal<ConnState>({ kind: 'connecting' });
  readonly myName = new Signal('');
  readonly onlineCount = new Signal(0);
  readonly matches = new Signal<MatchSummary[]>([]);
  readonly room = new Signal<RoomState | null>(null);
  readonly inventory = new Signal<Inventory>({ weapons: [], characters: [] });
  readonly loadout = new Signal<Loadout>({ primary: null, secondary: null, character: null });
  readonly lastMatch: Signal<EndOfMatch | null>;
  private readonly opts: StdbOptions;
  private readonly mock: MockBridge;
  private readonly storage: Storage | null;
  private conn: DbConnection | null = null;
  private me: string | null = null;
  private readonly ready = new Set<string>();
  private readonly modeByMatch = new Map<string, GameMode>();
  private readonly started = new Set<string>();
  private secondary: string | null = null;
  private readonly forgedCharacters = new Map<string, ForgeCharacterResult>();
  private refreshQueued = false;
  private readonly waiters: (() => boolean)[] = [];

  constructor(opts: StdbOptions) {
    this.opts = opts;
    this.storage = opts.storage === undefined ? (typeof localStorage === 'undefined' ? null : localStorage) : opts.storage;
    this.mock = new MockBridge({ forgeBase: opts.forgeBase ?? '', storage: this.storage, latencyMs: 0 });
    this.lastMatch = this.mock.lastMatch;
    this.mock.inventory.subscribe(() => this.refresh());
    this.mock.loadout.subscribe(() => this.refresh());
  }

  private token(): string | undefined {
    try {
      return this.storage?.getItem(TOKEN_KEY) ?? undefined;
    } catch {
      return undefined;
    }
  }

  private saveToken(t: string): void {
    try {
      this.storage?.setItem(TOKEN_KEY, t);
    } catch {
      return;
    }
  }

  private watch: ReturnType<typeof setInterval> | null = null;

  private async connectExternal(external: () => Promise<{ conn: DbConnection; identity: string }>): Promise<void> {
    try {
      const { conn, identity } = await external();
      this.me = identity;
      this.attach(conn);
      await new Promise<void>((resolve, reject) => {
        conn
          .subscriptionBuilder()
          .onApplied(() => resolve())
          .onError(() => reject(new Error('Subscribing to the game state failed.')))
          .subscribe(['SELECT * FROM player', 'SELECT * FROM match', 'SELECT * FROM weapon', 'SELECT * FROM character']);
      });
      this.refresh();
      this.connection.set({ kind: 'online' });
      if (this.watch) clearInterval(this.watch);
      this.watch = setInterval(() => {
        if (this.conn && !this.conn.isActive && this.connection.get().kind === 'online') this.connection.set({ kind: 'offline', reason: 'the connection to the game server dropped' });
      }, 1000);
    } catch (e) {
      const reason = e instanceof Error && e.message ? `Could not reach the game server (${e.message}).` : 'Could not reach the game server.';
      this.connection.set({ kind: 'error', reason });
      throw new Error(reason, { cause: e });
    }
  }

  connect(): Promise<void> {
    this.connection.set({ kind: 'connecting' });
    if (this.opts.external) return this.connectExternal(this.opts.external);
    if (this.conn) {
      try {
        this.conn.disconnect();
      } catch {
        this.conn = null;
      }
      this.conn = null;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (reason: string) => {
        if (settled) return;
        settled = true;
        this.connection.set({ kind: 'error', reason });
        reject(new Error(reason));
      };
      const timer = setTimeout(() => fail('The game server did not answer in time.'), this.opts.timeoutMs ?? 10000);
      const builder = DbConnection.builder()
        .withUri(this.opts.host)
        .withDatabaseName(this.opts.db)
        .withToken(this.token())
        .onConnect((conn, identity, token) => {
          this.me = identity.toHexString();
          this.saveToken(token);
          this.attach(conn);
          conn
            .subscriptionBuilder()
            .onApplied(() => {
              clearTimeout(timer);
              this.refresh();
              if (settled) return;
              settled = true;
              this.connection.set({ kind: 'online' });
              resolve();
            })
            .onError(() => {
              clearTimeout(timer);
              fail('Subscribing to the game state failed.');
            })
            .subscribe(['SELECT * FROM player', 'SELECT * FROM match', 'SELECT * FROM weapon', 'SELECT * FROM character']);
        })
        .onConnectError((_ctx, err) => {
          clearTimeout(timer);
          fail(err?.message ? `Could not reach the game server (${err.message}).` : 'Could not reach the game server.');
        })
        .onDisconnect((_ctx, err) => {
          clearTimeout(timer);
          if (!settled) {
            fail('The game server closed the connection.');
            return;
          }
          this.connection.set({ kind: 'offline', reason: err?.message || 'the connection to the game server dropped' });
        });
      try {
        this.conn = builder.build();
      } catch (e) {
        clearTimeout(timer);
        fail((e as Error).message || 'Could not reach the game server.');
      }
    });
  }

  private attach(conn: DbConnection): void {
    this.conn = conn;
    const q = () => this.queueRefresh();
    conn.db.player.onInsert(q);
    conn.db.player.onUpdate(q);
    conn.db.player.onDelete(q);
    conn.db.match.onInsert(q);
    conn.db.match.onDelete(q);
    conn.db.weapon.onInsert(q);
    conn.db.weapon.onUpdate(q);
    conn.db.weapon.onDelete(q);
    conn.db.character.onInsert(q);
    conn.db.character.onDelete(q);
  }

  private characterRows(): { id: bigint; ownerId: string; name: string; glbUrl: string; prompt: string }[] {
    if (!this.conn) return [];
    return [...this.conn.db.character.iter()].map(c => ({ id: c.id, ownerId: c.owner.toHexString(), name: c.name, glbUrl: c.glbUrl, prompt: c.prompt }));
  }

  private ownedCharacters(): OwnedCharacter[] {
    return this.characterRows()
      .filter(c => c.ownerId === this.me)
      .sort((a, b) => (a.id < b.id ? 1 : -1))
      .map(c => ({ id: `c:${c.id}`, name: c.name, prompt: c.prompt, source: 'forged' as const, look: mockLook(c.prompt || c.name) }));
  }

  private queueRefresh(): void {
    if (this.refreshQueued) return;
    this.refreshQueued = true;
    queueMicrotask(() => {
      this.refreshQueued = false;
      this.refresh();
    });
  }

  private players(): PlayerLike[] {
    if (!this.conn) return [];
    return [...this.conn.db.player.iter()].map(p => ({ id: p.identity.toHexString(), name: p.name, online: p.online, matchId: p.matchId, weaponId: p.weaponId }));
  }

  private matchRows(): MatchLike[] {
    if (!this.conn) return [];
    return [...this.conn.db.match.iter()].map(m => ({ id: m.id, mapId: m.mapId, mode: m.mode }));
  }

  private weaponRows(): WeaponLike[] {
    if (!this.conn) return [];
    return [...this.conn.db.weapon.iter()].map(w => ({ id: w.id, ownerId: w.owner.toHexString(), isPreset: w.isPreset, name: w.name, statsJson: w.statsJson, glbUrl: w.glbUrl, generator: w.generator, prompt: w.prompt }));
  }

  private mine(): PlayerLike | null {
    return this.players().find(p => p.id === this.me) ?? null;
  }

  private refresh(): void {
    const players = this.players();
    const me = players.find(p => p.id === this.me) ?? null;
    if (me) this.myName.set(me.name);
    this.onlineCount.set(players.filter(p => p.online).length);
    const summaries = matchSummaries(this.matchRows(), players).map(m => ({ ...m, mode: this.modeByMatch.get(m.id) ?? m.mode, state: this.started.has(m.id) ? ('running' as const) : m.state }));
    this.matches.set(summaries);
    const weapons = ownedWeapons(this.weaponRows(), this.me);
    const mockInv = this.mock.inventory.get();
    this.inventory.set({ weapons, characters: this.conn ? this.ownedCharacters() : mockInv.characters });
    const primary = me && me.weaponId !== 0n ? weaponKey(me.weaponId) : (weapons[0]?.id ?? null);
    const secondary = this.secondary && weapons.some(w => w.id === this.secondary) ? this.secondary : (weapons.find(w => w.id !== primary)?.id ?? null);
    const prev = this.loadout.get();
    const wornUrl = me ? (this.conn?.db.player.identity.find(this.conn.identity!)?.characterUrl ?? '') : '';
    const worn = wornUrl ? this.characterRows().find(c => c.glbUrl === wornUrl && c.ownerId === this.me) : undefined;
    const character = this.conn ? (worn ? `c:${worn.id}` : null) : this.mock.loadout.get().character;
    if (prev.primary !== primary || prev.secondary !== secondary || prev.character !== character) this.loadout.set({ primary, secondary, character });
    if (me && me.matchId !== 0) {
      const m = summaries.find(s => s.id === String(me.matchId));
      if (m) {
        const members = roomMembers(me.matchId, players, this.me, this.ready);
        this.room.set({ match: m, members, canStart: members.some(x => x.isYou && x.isHost) });
      }
    } else if (this.room.get()) this.room.set(null);
    for (let i = this.waiters.length - 1; i >= 0; i--) if (this.waiters[i]!()) this.waiters.splice(i, 1);
  }

  private until(pred: () => boolean, ms = 5000): Promise<void> {
    if (pred()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        const i = this.waiters.indexOf(check);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error('The game server did not confirm in time.'));
      }, ms);
      const check = () => {
        if (!pred()) return false;
        clearTimeout(t);
        resolve();
        return true;
      };
      this.waiters.push(check);
    });
  }

  private live(): DbConnection {
    if (!this.conn || this.connection.get().kind !== 'online') throw new Error('Not connected to the game server.');
    return this.conn;
  }

  async setName(name: string): Promise<void> {
    const n = name.trim().slice(0, 24);
    if (!n) throw new Error('Pick a name first.');
    await this.live().reducers.setName({ name: n });
    this.myName.set(n);
  }

  private async joinMap(mapId: MapId, mode: GameMode | null): Promise<MatchSummary> {
    const conn = this.live();
    await conn.reducers.joinMatchMode({ mapId, mode: mode ?? DEFAULT_MODE, spawnHint: 0 });
    await this.until(() => {
      const me = this.mine();
      return !!me && me.matchId !== 0 && this.matchRows().some(m => m.id === me.matchId && m.mapId === mapId);
    });
    const me = this.mine()!;
    if (mode) this.modeByMatch.set(String(me.matchId), mode);
    this.ready.clear();
    this.refresh();
    const m = this.matches.get().find(s => s.id === String(me.matchId));
    if (!m) throw new Error('Joined a match the server no longer lists.');
    return m;
  }

  quickPlay(mapId: MapId, mode: GameMode): Promise<MatchSummary> {
    return this.joinMap(mapId, mode);
  }

  createMatch(opts: { mapId: MapId; mode: GameMode; name: string; maxPlayers: number }): Promise<MatchSummary> {
    return this.joinMap(opts.mapId, opts.mode);
  }

  async joinMatch(id: string): Promise<MatchSummary> {
    const m = this.matches.get().find(s => s.id === id);
    if (!m) throw new Error('That match has ended.');
    return this.joinMap(m.mapId, m.mode);
  }

  async setReady(ready: boolean): Promise<void> {
    if (!this.me) return;
    if (ready) this.ready.add(this.me);
    else this.ready.delete(this.me);
    this.refresh();
  }

  async startMatch(): Promise<void> {
    const r = this.room.get();
    if (!r) throw new Error('Not in a match.');
    this.started.add(r.match.id);
    this.refresh();
  }

  async leaveMatch(): Promise<void> {
    const conn = this.live();
    await conn.reducers.leaveMatch({});
    await this.until(() => (this.mine()?.matchId ?? 0) === 0).catch(() => undefined);
    this.ready.clear();
    this.refresh();
  }

  async equip(slot: LoadoutSlot, id: string): Promise<void> {
    if (slot === 'character') {
      const m = /^c:(\d{1,20})$/.exec(id);
      if (!m) throw new Error('That character is not on the server.');
      const cid = BigInt(m[1]!);
      await this.live().reducers.equipCharacter({ characterId: cid });
      const url = this.characterRows().find(c => c.id === cid)?.glbUrl ?? '';
      await this.until(() => (this.live().db.player.identity.find(this.live().identity!)?.characterUrl ?? '') === url);
      this.refresh();
      return;
    }
    if (!this.inventory.get().weapons.some(w => w.id === id)) throw new Error('You do not own that item.');
    if (slot === 'secondary') {
      this.secondary = id;
      this.refresh();
      return;
    }
    const wid = parseWeaponKey(id);
    if (wid === null) throw new Error('That weapon is not on the server.');
    const prev = this.loadout.get();
    this.loadout.set({ ...prev, primary: id });
    try {
      await this.live().reducers.equipWeapon({ weaponId: wid });
      await this.until(() => this.mine()?.weaponId === wid);
    } catch (e) {
      this.loadout.set(prev);
      throw e;
    }
  }

  async forgeHealth() {
    const hRes = await forgeHealth(this.opts.forgeBase ?? '');
    this.caps.forge = hRes ? (hRes.mock ? 'mock' : 'live') : 'mock';
    return hRes ? { mock: hRes.mock, generators: hRes.generators } : null;
  }

  forgeWeapon(req: ForgeRequest, handlers: ForgeHandlers, signal: AbortSignal): Promise<GenerateResult> {
    return forgeStream(this.opts.forgeBase ?? '', this.me ? { ...req, owner: this.me } : req, handlers.onEvent, signal);
  }

  async keepWeapon(result: GenerateResult): Promise<OwnedWeapon> {
    const conn = this.live();
    const before = new Set(this.weaponRows().map(w => w.id));
    await conn.reducers.registerWeapon({ name: result.stats.name, statsJson: JSON.stringify(result.stats), glbUrl: result.glbUrl, generator: result.generator, prompt: result.prompt, receipt: result.receipt ?? '' });
    rememberForgedWeapon(result.stats, result.glbUrl, result.attach ? result.attach.muzzle : null);
    const fresh = (): WeaponLike | undefined => this.weaponRows().find(w => !before.has(w.id) && w.ownerId === this.me && !w.isPreset);
    await this.until(() => !!fresh());
    this.refresh();
    const row = fresh()!;
    const owned = this.inventory.get().weapons.find(w => w.id === weaponKey(row.id));
    if (!owned) throw new Error('The server did not keep the weapon.');
    return owned;
  }

  async promptCache(prompt: string): Promise<PromptCacheHit | null> {
    return promptHit(prompt, this.weaponRows(), this.players());
  }

  async forgeCharacter(prompt: string, onEvent: (ev: CharacterEvent) => void, signal: AbortSignal): Promise<CharacterResult> {
    const res = await forgeCharacterStream(this.opts.forgeBase ?? '', { prompt, ...(this.me ? { owner: this.me } : {}) }, ev => {
      if (ev.type === 'status') onEvent({ type: 'status', message: ev.message, ...(ev.stage ? { stage: ev.stage } : {}), ...(ev.image ? { image: ev.image } : {}) });
      else if (ev.type === 'error') onEvent({ type: 'error', message: ev.message });
    }, signal);
    this.forgedCharacters.set(res.id, res);
    const result: CharacterResult = { id: res.id, prompt, name: res.name, look: mockLook(prompt), cached: res.cached, mode: res.mode };
    onEvent({ type: 'done', result });
    return result;
  }

  async keepCharacter(result: CharacterResult): Promise<OwnedCharacter> {
    const res = this.forgedCharacters.get(result.id);
    if (!res) throw new Error('Forge the character again: the result expired.');
    const before = new Set(this.characterRows().map(c => c.id));
    await this.live().reducers.registerCharacter({ name: res.name, glbUrl: res.glbUrl, generator: res.generator, prompt: result.prompt, equip: false, receipt: res.receipt ?? '' });
    await this.until(() => this.characterRows().some(c => !before.has(c.id) && c.ownerId === this.me));
    this.refresh();
    const row = this.characterRows().filter(c => !before.has(c.id) && c.ownerId === this.me).sort((a, b) => (a.id < b.id ? 1 : -1))[0]!;
    return { id: `c:${row.id}`, name: row.name, prompt: row.prompt, source: 'forged', look: result.look };
  }

  assetUrl(path: string): string {
    if (!path) return '';
    if (/^https?:/.test(path)) return path;
    return `${this.opts.forgeBase ?? ''}${path}`;
  }

  disconnect(): void {
    this.conn?.disconnect();
  }
}
