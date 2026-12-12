export const RANGE_PAGE = '/range.html';

export function isRangeQuery(search: string): boolean {
  return new URLSearchParams(search).get('range') === '1';
}

export function rangeHref(search = location.search, from = location.pathname): string {
  const q = new URLSearchParams(search);
  q.delete('range');
  q.delete('map');
  q.set('from', from === RANGE_PAGE ? '/play.html' : from);
  return `${RANGE_PAGE}?${q.toString()}`;
}

export function menuHref(search = location.search): string {
  const q = new URLSearchParams(search);
  const from = q.get('from');
  q.delete('from');
  q.delete('range');
  const path = from && /^\/[a-z0-9-]*(\.html)?$/i.test(from) && from !== RANGE_PAGE ? from : '/play.html';
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

export function openRange(): void {
  location.assign(rangeHref());
}

export function redirectIfRangeQuery(): boolean {
  if (!isRangeQuery(location.search)) return false;
  location.replace(rangeHref());
  return true;
}

export interface RangeLink {
  open(): void;
  href(): string;
}

export function installRangeLink(): RangeLink {
  const link: RangeLink = { open: openRange, href: () => rangeHref() };
  (window as unknown as { corgiRange?: RangeLink }).corgiRange = link;
  return link;
}
