export const SURF_STONE = 0;
export const SURF_METAL = 1;
export const SURF_WOOD = 2;
export const SURF_WET = 3;
export const SURF_GLASS = 4;
export const SURF_SOFT = 5;
export const SURF_FLESH = 6;
export const SURF_FUR = 7;

export type SurfaceId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

const RULES: [SurfaceId, RegExp][] = [
  [SURF_WET, /(wet(?!_?floor_?sign)|puddle|water(?!_?bottle)|pond)/],
  [SURF_GLASS, /(glass|screen|window(?!_?bar)|win_|sash|mirror|bottle)/],
  [SURF_METAL, /(metal|steel|iron(?!m)|chrome|brass|copper|aluminium|car_?paint|propane|rack|trash_?can|bin_|trafficlight|utility_?box|microwave|cash|rail|pillar|lamp_?post|van\b|van_|cab\b|cab_|bus\b|bus_|fridge|vent|pipe|tin_can|shutter|locker|radiator|hydrant|street_?sign)/],
  [SURF_SOFT, /(fabric|carpet|sofa|couch|leather|trash_?bag|cardboard|fur\b|rug|suitcase|paper|net\b|flower|leaf|foliage|plant|grass|cushion|bed|curtain|cloth|hedge|moss)/],
  [SURF_WOOD, /(wood|board|crate|table|chair|bookshelf|shelf|plywood|scaffold|bark|furn|floorwood|chalkboard|bench|door|pallet|plank|cabinet|desk|stool|bar_?top|log_)/],
];

function classifyOne(name: string): SurfaceId | null {
  const s = name.toLowerCase();
  for (const [id, re] of RULES) if (re.test(s)) return id;
  return null;
}

export function classifySurface(...names: (string | undefined | null)[]): SurfaceId {
  for (const n of names) {
    if (!n) continue;
    const id = classifyOne(n);
    if (id !== null) return id;
  }
  return SURF_STONE;
}

export function surfaceNames(meshName: string | undefined, materialName: string | undefined): string[] {
  const out: string[] = [];
  if (materialName) out.push(materialName.split('@')[0]!.replace(/^m_/i, ''));
  if (meshName) {
    const i = meshName.lastIndexOf('__');
    if (i >= 0) out.push(meshName.slice(i + 2));
    out.push(meshName);
  }
  return out;
}

export interface WetZone {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  y: number;
}
