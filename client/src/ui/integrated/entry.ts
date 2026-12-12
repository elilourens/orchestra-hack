import { readConfig } from '../../config.ts';
import { Net } from '../../net/net.ts';
import { mountUi } from '../app.ts';
import { StdbBridge } from '../bridge/stdb.ts';
import { parseWeaponKey } from '../bridge/stdbMap.ts';
import { LazyGameHost } from './lazyHost.ts';
import { installRangeLink, openRange, redirectIfRangeQuery } from '../../range/link.ts';

installRangeLink();
if (redirectIfRangeQuery()) await new Promise<never>(() => undefined);

const cfg = readConfig(location.search);
const app = document.getElementById('app') ?? document.body;
const canvas = document.createElement('canvas');
canvas.className = 'cw-view';
const legacyHud = document.createElement('div');
legacyHud.className = 'cw-legacy-hud';
legacyHud.setAttribute('aria-hidden', 'true');
app.append(canvas, legacyHud);

const tokenKey = `oh-token:${cfg.db}`;
const net = new Net(cfg.stdbUrl, cfg.db);
const host = new LazyGameHost({
  net,
  canvas,
  hudParent: legacyHud,
  quality: cfg.quality,
  openRange,
  onGame: g => {
    const slot = window.__pw?.integrated as { loadedHost?: unknown } | undefined;
    if (slot) slot.loadedHost = g;
  },
});

const bridge = new StdbBridge({
  host: cfg.stdbUrl,
  db: cfg.db,
  forgeBase: cfg.forgeBase,
  external: async () => {
    let token: string | undefined;
    try {
      token = cfg.fresh ? undefined : (sessionStorage.getItem(tokenKey) ?? undefined);
    } catch {
      token = undefined;
    }
    await net.connect(token, t => {
      try {
        if (!cfg.fresh) sessionStorage.setItem(tokenKey, t);
      } catch {
        return;
      }
    });
    if (!net.conn) throw new Error('no connection');
    if (cfg.name) await net.setName(cfg.name).catch(() => undefined);
    return { conn: net.conn, identity: net.localId };
  },
});

const ui = mountUi(app, { bridge, game: host });
bridge.loadout.subscribe(l => host.setSlots(l.primary ? parseWeaponKey(l.primary) : null, l.secondary ? parseWeaponKey(l.secondary) : null));
window.__pw = window.__pw ?? {};
window.__pw.integrated = { net, bridge, host, ui, loadedHost: null };
