import { Color, MeshBasicMaterial } from 'three';

export const ZOMBIE_LOOK = {
  emissive: 0x070908,
  flash: 0xffc8b0,
  deadDim: 0.45,
  eyes: new Color(1.0, 0.2, 0.06).multiplyScalar(2.4),
};

const TINTS = [new Color(0.68, 0.75, 0.66), new Color(0.55, 0.66, 0.8), new Color(0.84, 0.56, 0.52), new Color(0.8, 0.72, 0.5)];
const SCALES = [1, 0.95, 1.03, 1.1];

export function kindTint(kind: number): Color {
  return TINTS[((kind % 4) + 4) % 4]!;
}

export function kindScale(kind: number): number {
  return SCALES[((kind % 4) + 4) % 4]!;
}

export function eyeMaterial(): MeshBasicMaterial {
  return new MeshBasicMaterial({ color: ZOMBIE_LOOK.eyes, fog: false, toneMapped: false });
}
