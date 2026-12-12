import { mountUi } from './app.ts';
import { MockBridge } from './bridge/mock.ts';
import { MockGame } from './game/mockGame.ts';
import type { ScreenId } from './context.ts';

const params = new URLSearchParams(location.search);
const bridge = new MockBridge({
  failConnect: params.get('fail') === '1',
  useForgeService: params.get('forge') !== '0',
  latencyMs: Number(params.get('latency') ?? 120),
});
const game = new MockGame(bridge, params.get('autoplay') !== '0');
const host = document.getElementById('app') ?? document.body;
const initial = (params.get('screen') ?? 'landing') as ScreenId;
const app = mountUi(host, { bridge, game, initial });

window.__pw = window.__pw ?? {};
window.__pw.mock = { bridge, game, app };
