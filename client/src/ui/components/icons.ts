const wrap = (body: string) => `<svg viewBox="0 0 24 24" width="18" height="18">${body}</svg>`;

export const ICONS = {
  close: wrap('<path d="M6 6l12 12M18 6L6 18"/>'),
  back: wrap('<path d="M15 5l-7 7 7 7"/>'),
  play: wrap('<path d="M7 5l12 7-12 7z"/>'),
  gear: wrap('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>'),
  anvil: wrap('<path d="M3 8h13a5 5 0 0 1-5 5H9l1 4h4v3H6v-3h2l1-4H6L3 8z"/>'),
  user: wrap('<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>'),
  grid: wrap('<rect x="4" y="4" width="7" height="7"/><rect x="13" y="4" width="7" height="7"/><rect x="4" y="13" width="7" height="7"/><rect x="13" y="13" width="7" height="7"/>'),
  target: wrap('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>'),
  users: wrap('<circle cx="9" cy="8" r="3.5"/><path d="M2 20c.8-3.5 3.5-5 7-5s6.2 1.5 7 5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M19 15c1.6.8 2.6 2.4 3 5"/>'),
  plus: wrap('<path d="M12 5v14M5 12h14"/>'),
  search: wrap('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
  refresh: wrap('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
  check: wrap('<path d="M5 12l5 5 9-10"/>'),
  trash: wrap('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  stop: wrap('<rect x="6" y="6" width="12" height="12"/>'),
  skull: wrap('<path d="M12 3a7 7 0 0 0-7 7c0 2.5 1.2 4 3 5v3h8v-3c1.8-1 3-2.5 3-5a7 7 0 0 0-7-7z"/><circle cx="9.5" cy="10.5" r="1.5"/><circle cx="14.5" cy="10.5" r="1.5"/><path d="M10 21v-3M14 21v-3"/>'),
  head: wrap('<circle cx="12" cy="9" r="5"/><path d="M12 14v7"/>'),
  door: wrap('<path d="M5 21V4h10v17M15 12h0M19 21H3"/><path d="M15 4l4 2v15"/>'),
  rotate: wrap('<path d="M4 12a8 8 0 0 1 14-5.3L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-14 5.3L4 15"/><path d="M4 20v-5h5"/>'),
  menu: wrap('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  heart: wrap('<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>'),
  bolt: wrap('<path d="M13 3L5 14h6l-1 7 8-11h-6l1-7z"/>'),
  wave: wrap('<path d="M2 15c3-4 5-4 8 0s5 4 8 0 3-2 4-2"/>'),
  cloud: wrap('<path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z"/>'),
  up: wrap('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  arrow: wrap('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  alert: wrap('<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>'),
} as const;

export type IconName = keyof typeof ICONS;
