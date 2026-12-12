import { GENERATOR_IDS, type GeneratorId } from '@oh/shared';
import type { Game } from '../game/game.ts';
import { forgeAndEquip, forgeHealth } from './forgeClient.ts';

export function mountForgePanel(parent: HTMLElement, game: Game, base: string): HTMLElement {
  const box = document.createElement('div');
  box.className = 'forge plate';
  const title = document.createElement('div');
  title.className = 'forge-title';
  title.textContent = 'WEAPON FORGE';
  const input = document.createElement('input');
  input.className = 'forge-input';
  input.placeholder = 'describe a weapon';
  input.maxLength = 400;
  input.dataset.testid = 'forge-prompt';
  const select = document.createElement('select');
  select.className = 'forge-gen';
  for (const id of GENERATOR_IDS) {
    const o = document.createElement('option');
    o.value = id;
    o.textContent = id;
    select.appendChild(o);
  }
  const button = document.createElement('button');
  button.className = 'btn forge-btn';
  button.textContent = 'FORGE';
  const status = document.createElement('div');
  status.className = 'forge-status micro';
  const statsEl = document.createElement('pre');
  statsEl.className = 'forge-stats';
  box.append(title, input, select, button, status, statsEl);
  parent.appendChild(box);
  void forgeHealth(base).then(h => {
    if (!h) {
      status.textContent = 'forge offline';
      return;
    }
    status.textContent = `forge ${h.mock ? 'mock' : 'live'}`;
    for (const g of h.generators) {
      const opt = Array.from(select.options).find(o => o.value === g.id);
      if (opt) {
        opt.textContent = `${g.id} (${g.available ? g.mode : 'off'})`;
        opt.disabled = !g.available;
      }
    }
    select.value = h.defaultGenerator;
  });
  button.addEventListener('click', () => {
    const prompt = input.value.trim();
    if (!prompt) return;
    button.disabled = true;
    forgeAndEquip(game, base, prompt, select.value as GeneratorId, s => {
      status.textContent = s;
    })
      .then(r => {
        status.textContent = `${r.generator} ${r.mode}${r.cached ? ' cached' : ''}`;
        const s = r.stats;
        statsEl.textContent = `${s.name}\n${s.weaponClass} ${s.fireMode}\ndmg ${s.damage} x${s.pellets}  rpm ${s.rpm}\nmag ${s.magSize}  range ${s.range}`;
      })
      .catch((e: unknown) => {
        status.textContent = e instanceof Error ? e.message : 'forge failed';
      })
      .finally(() => {
        button.disabled = false;
      });
  });
  return box;
}
