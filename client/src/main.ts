import './style.css';
import { readConfig } from './config.ts';
import { Net } from './net/net.ts';
import { Game } from './game/game.ts';
import { Landing } from './ui/landing.ts';
import { installRangeLink, redirectIfRangeQuery } from './range/link.ts';

installRangeLink();
if (redirectIfRangeQuery()) await new Promise<never>(() => undefined);

const cfg = readConfig(location.search);
const app = document.getElementById('app')!;
const canvas = document.createElement('canvas');
canvas.className = 'view';
app.appendChild(canvas);
const overlay = document.createElement('div');
overlay.className = 'overlay';
app.appendChild(overlay);

const tokenKey = `oh-token:${cfg.db}`;
function storedToken(): string | undefined {
  if (cfg.e2e || cfg.fresh) return undefined;
  try {
    return sessionStorage.getItem(tokenKey) ?? undefined;
  } catch {
    return undefined;
  }
}

const net = new Net(cfg.stdbUrl, cfg.db);
const game = new Game(canvas, net, overlay, cfg.quality);
game.mode = cfg.mode;
if (cfg.scale !== null) {
  game.fixedScale = cfg.scale;
  game.setRenderScale(cfg.scale);
}
const landing = new Landing(overlay, cfg.name);
let ready = false;

if (cfg.e2e) {
  void import('./debug/testHook.ts').then(m => {
    m.installTestHook(game, cfg.forgeBase, () => ready && net.connected && !!game.map && !!net.me?.alive);
  });
}

async function boot(): Promise<void> {
  game.start();
  landing.status('connecting');
  try {
    await net.connect(storedToken(), t => {
      if (cfg.e2e || cfg.fresh) return;
      try {
        sessionStorage.setItem(tokenKey, t);
      } catch {
        return;
      }
    });
  } catch (e) {
    landing.status(`cannot reach the game server (${e instanceof Error ? e.message : 'error'})`);
    console.warn('connect failed', e);
    return;
  }
  if (cfg.name) await net.setName(cfg.name).catch(() => undefined);
  const refreshWeapons = () => landing.setWeapons([...net.weapons.values()], net.me?.weaponId ?? null);
  refreshWeapons();
  net.onWeapon(() => refreshWeapons());
  const { entries, def } = await game.fetchMaps();
  landing.setMaps(entries, cfg.autoMap ?? def);
  landing.status(entries.length ? 'ready' : 'no maps found');
  void import('./forge/panel.ts').then(m => m.mountForgePanel(landing.forgeSlot, game, cfg.forgeBase));
  const play = async (mapId: string, name: string, weaponId: bigint | null) => {
    landing.status(`loading ${mapId}`);
    if (name) await net.setName(name).catch(() => undefined);
    if (weaponId !== null && weaponId !== net.me?.weaponId) await net.equipWeapon(weaponId).catch(() => undefined);
    await game.enter(mapId, cfg.spawnHint, f => landing.status(`loading ${mapId} ${Math.round(f * 100)}%`));
    landing.hide();
    ready = true;
  };
  landing.onPlayClicked(c => {
    play(c.mapId, c.name, c.weaponId).catch((e: unknown) => {
      landing.status(e instanceof Error ? e.message : 'failed to join');
      console.warn('join failed', e);
    });
  });
  if (cfg.autoMap || cfg.e2e) {
    const mapId = cfg.autoMap ?? def;
    if (mapId) {
      await play(mapId, cfg.name, null).catch((e: unknown) => {
        landing.status(e instanceof Error ? e.message : 'failed to join');
        console.warn('auto join failed', e);
      });
    }
  }
  window.addEventListener('keydown', e => {
    if (e.code === 'KeyB' && ready) {
      landing.show();
      if (document.pointerLockElement) document.exitPointerLock();
    }
    if (e.code === 'Escape' && landing.root.style.display !== 'none' && ready) landing.hide();
  });
}

void boot();
