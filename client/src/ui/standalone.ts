import { mountUi } from './app.ts';
import { MockBridge } from './bridge/mock.ts';
import { StdbBridge } from './bridge/stdb.ts';
import type { UiBridge } from './bridge/types.ts';
import { MockGame } from './game/mockGame.ts';
import type { ScreenId } from './context.ts';

const params = new URLSearchParams(location.search);
const useStdb = params.get('bridge') === 'stdb';
const mock = useStdb
  ? null
  : new MockBridge({
      failConnect: params.get('fail') === '1',
      useForgeService: params.get('forge') !== '0',
      latencyMs: Number(params.get('latency') ?? 120),
      forgeStepMs: Number(params.get('forgeStep') ?? 220),
    });
const stdb = useStdb ? new StdbBridge({ host: params.get('host') ?? 'ws://127.0.0.1:3000', db: params.get('db') ?? 'corgi-wars' }) : null;
const bridge: UiBridge = (stdb ?? mock)!;
const game = new MockGame(bridge, params.get('autoplay') !== '0');
const loadMs = Number(params.get('load') ?? '');
if (Number.isFinite(loadMs) && loadMs > 0) game.loadMs = loadMs;
const host = document.getElementById('app') ?? document.body;
const initial = (params.get('screen') ?? 'landing') as ScreenId;
const app = mountUi(host, { bridge, game, initial });

window.__pw = window.__pw ?? {};
window.__pw.mock = { bridge, game, app, stdb };
