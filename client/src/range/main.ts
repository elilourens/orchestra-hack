import '../ui/styles/fonts.css';
import '../ui/styles/tokens.css';
import './range.css';
import { readConfig } from '../config.ts';
import { RangeApp } from './app.ts';
import { installRangeLink, menuHref } from './link.ts';

const cfg = readConfig(location.search);
installRangeLink();
const app = document.getElementById('app') ?? document.body;
const canvas = document.createElement('canvas');
canvas.className = 'rg-view';
app.appendChild(canvas);
const range = new RangeApp(canvas, app, { forgeBase: cfg.forgeBase, quality: cfg.quality, scale: cfg.scale, backHref: menuHref() });
if (cfg.e2e) {
  void import('./hook.ts').then(m => m.installRangeHook(range));
}
void range.init();
