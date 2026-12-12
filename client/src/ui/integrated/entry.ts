import { readConfig } from '../../config.ts';
import { Game } from '../../game/game.ts';
import { Net } from '../../net/net.ts';
import { mountUi } from '../app.ts';
import { StdbBridge } from '../bridge/stdb.ts';
import { IntegratedGame } from './gameHost.ts';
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
const game = new Game(canvas, net, legacyHud, cfg.quality);
game.start();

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

const host = new IntegratedGame(game, net, openRange);
const ui = mountUi(app, { bridge, game: host });
window.__pw = window.__pw ?? {};
window.__pw.integrated = { game, net, bridge, host, ui };
