export const FORGE_SUGGESTIONS = [
  'haunted espresso machine gun',
  'rusty bone saw shotgun',
  'candle-lit revolver that whispers',
  'frostbitten butcher sniper',
  'pumpkin mortar launcher',
  'teething-ring SMG',
];

export function prettyStatus(message: string): string {
  const t = message.trim().replace(/\s+/g, ' ');
  return t ? t[0]!.toUpperCase() + t.slice(1) : '';
}
