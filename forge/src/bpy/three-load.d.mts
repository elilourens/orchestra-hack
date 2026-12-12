export interface ThreeLoadResult {
  meshes: number;
  tris: number;
  materials: number;
  min: [number, number, number];
  max: [number, number, number];
}
export function threeLoad(bytes: Uint8Array): Promise<ThreeLoadResult>;
