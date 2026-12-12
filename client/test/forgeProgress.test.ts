import { describe, expect, it } from 'vitest';
import { FORGE_STEPS, forgeStepIndex, forgeStepOf } from '../src/ui/components/forge-progress.ts';

describe('forge progress steps', () => {
  it('orders the stream stages from concept to done', () => {
    expect(FORGE_STEPS.map(s => s.id)).toEqual(['concept', 'upload', 'queued', 'in_progress', 'download', 'optimize', 'done']);
    expect(forgeStepIndex('in_progress')).toBe(3);
  });

  it('maps the real forge stream messages to steps', () => {
    expect(forgeStepOf({ message: 'accepted', stage: 'accepted' })).toBeNull();
    expect(forgeStepOf({ message: 'painting a concept image', stage: 'concept' })).toBe('concept');
    expect(forgeStepOf({ message: 'concept painted (gemini)', stage: 'concept' })).toBe('concept');
    expect(forgeStepOf({ message: 'generating with img3d-fal (live)', stage: 'script' })).toBe('upload');
    expect(forgeStepOf({ message: 'fal upload', stage: 'script' })).toBe('upload');
    expect(forgeStepOf({ message: 'fal queued (queue 3)', stage: 'script' })).toBe('queued');
    expect(forgeStepOf({ message: 'fal in_progress', stage: 'script' })).toBe('in_progress');
    expect(forgeStepOf({ message: 'fal completed', stage: 'script' })).toBe('download');
    expect(forgeStepOf({ message: 'fal download', stage: 'script' })).toBe('download');
    expect(forgeStepOf({ message: 'fal postprocess', stage: 'script' })).toBe('optimize');
    expect(forgeStepOf({ message: 'fal mesh 48000 -> 9000 tris', stage: 'optimize' })).toBe('optimize');
    expect(forgeStepOf({ message: 'done: img3d-fal (live), 9000 tris', stage: 'done' })).toBe('done');
  });

  it('maps script generators and the character tailor to printing', () => {
    expect(forgeStepOf({ message: 'generating with kit (mock)', stage: 'script' })).toBe('in_progress');
    expect(forgeStepOf({ message: 'blender run 2', stage: 'blender' })).toBe('in_progress');
    expect(forgeStepOf({ message: 'sketching the silhouette' })).toBe('in_progress');
    expect(forgeStepOf({ message: 'stitching the outfit' })).toBe('in_progress');
    expect(forgeStepOf({ message: 'fitting to the fixed hitbox' })).toBe('optimize');
  });
});
