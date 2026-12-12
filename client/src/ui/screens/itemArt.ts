import type { WeaponClass } from '@oh/shared';
import { svg } from '../core/h.ts';
import type { CharacterLook } from '../bridge/types.ts';

const WEAPON_PATHS: Record<WeaponClass, string> = {
  pistol: '<path d="M14 20h34v8H30l-3 14h-9l3-14h-7z"/><path d="M48 22h6v4h-6z"/>',
  smg: '<path d="M8 20h44v8H38l-2 6h-6l-2-6h-6l-3 12h-8l3-12H8z"/><path d="M52 22h6v4h-6zM30 34h6v10h-6z"/>',
  rifle: '<path d="M4 20h50v7H40l-3 5h-6l-1-5h-8l-5 13H9l5-13H4z"/><path d="M54 22h8v3h-8zM28 16h12v4H28z"/>',
  shotgun: '<path d="M4 22h56v7H36l-2 4h-6l-1-4h-7l-8 11H6l7-11H4z"/><path d="M26 29h10v3H26z"/>',
  sniper: '<path d="M2 22h58v5H40l-3 4h-6l-1-4H18l-7 11H3l6-11H2z"/><path d="M24 14h18v6H24z"/><circle cx="33" cy="17" r="2"/>',
  launcher: '<path d="M6 16h50v14H6z"/><path d="M56 18h6v10h-6zM22 30h8v12h-8zM34 30h6v6h-6z"/>',
};

export function weaponArt(cls: WeaponClass, accent = 'var(--fg-dim)'): SVGSVGElement {
  const el = svg(`<svg viewBox="0 0 64 48" width="64" height="48"><g fill="${accent}">${WEAPON_PATHS[cls]}</g></svg>`, 'ui-art');
  return el;
}

export function characterArt(look: CharacterLook): SVGSVGElement {
  const hats: Record<CharacterLook['hat'], string> = {
    none: '',
    hood: `<path d="M18 22c0-10 6-16 14-16s14 6 14 16v4H18z" fill="${look.outfit}"/>`,
    cap: `<path d="M20 16c2-6 8-8 12-8s10 2 12 8z" fill="${look.accent}"/><path d="M38 15h12v3H38z" fill="${look.accent}"/>`,
    crown: `<path d="M22 14l4-8 6 6 6-6 4 8z" fill="${look.accent}"/>`,
    horns: `<path d="M20 16l-4-10 8 6zM44 16l4-10-8 6z" fill="${look.accent}"/>`,
  };
  const extras: Record<CharacterLook['extra'], string> = {
    none: '',
    scarf: `<path d="M22 34h20v5H22z" fill="${look.accent}"/>`,
    cape: `<path d="M18 36h28l4 12H14z" fill="${look.accent}" opacity="0.8"/>`,
    backpack: `<path d="M44 38h6v10h-6z" fill="${look.accent}"/>`,
  };
  const body = [
    extras[look.extra] && look.extra === 'cape' ? extras.cape : '',
    `<path d="M20 36h24l2 12H18z" fill="${look.outfit}"/>`,
    `<path d="M18 8l6 8M46 8l-6 8" stroke="${look.fur}" stroke-width="5" stroke-linecap="round"/>`,
    `<ellipse cx="32" cy="24" rx="14" ry="12" fill="${look.fur}"/>`,
    `<ellipse cx="32" cy="29" rx="6" ry="4" fill="#f1ece4" opacity="0.7"/>`,
    `<circle cx="27" cy="22" r="2" fill="${look.eyes}"/><circle cx="37" cy="22" r="2" fill="${look.eyes}"/>`,
    hats[look.hat],
    look.extra !== 'cape' ? extras[look.extra] : '',
  ].join('');
  return svg(`<svg viewBox="0 0 64 48" width="64" height="48">${body}</svg>`, 'ui-art');
}
