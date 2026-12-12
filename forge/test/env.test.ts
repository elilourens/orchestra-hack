import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadForgeEnv, parseEnvFile, scrubSecrets } from '../src/env.ts';
import { kitGenerator, kitLiveEnabled } from '../src/kit/index.ts';
import { img3dGenerator } from '../src/generators/img3d.ts';
import { bpyGenerator } from '../src/generators/bpy.ts';
import { conceptStatus } from '../src/concept/index.ts';
import { tempDir, testEnv } from './helpers.ts';

const FAKE = ['test', 'key', 'value', 'not', 'real', 'abcdef'].join('-');

describe('forge.env', () => {
  it('parses KEY=VALUE lines', () => {
    const v = parseEnvFile(`# keys\nANTHROPIC_API_KEY=${FAKE}\nexport FAL_KEY="quoted value"\n\nBROKEN LINE\nEMPTY=\n`);
    expect(v.ANTHROPIC_API_KEY).toBe(FAKE);
    expect(v.FAL_KEY).toBe('quoted value');
    expect(v.EMPTY).toBe('');
    expect(Object.keys(v)).not.toContain('BROKEN LINE');
  });

  it('reads keys only from the file, never from the process env', () => {
    const dir = tempDir();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'forge.env'), `ANTHROPIC_API_KEY=${FAKE}\n`);
    const env = loadForgeEnv({ PW_ENV_DIR: dir, OPENAI_API_KEY: 'from-process-env-should-be-ignored', FAL_KEY: 'also-ignored' });
    expect(env.envFileFound).toBe(true);
    expect(env.keys.anthropic).toBe(FAKE);
    expect(env.keys.openai).toBeNull();
    expect(env.keys.fal).toBeNull();
    const none = loadForgeEnv({ PW_ENV_DIR: join(dir, 'missing'), ANTHROPIC_API_KEY: 'ignored' });
    expect(none.envFileFound).toBe(false);
    expect(none.keys.anthropic).toBeNull();
  });

  it('scrubs key values from messages', () => {
    const env = testEnv({}, { anthropic: FAKE });
    expect(scrubSecrets(`failed with ${FAKE} inside`, env)).not.toContain(FAKE);
  });
});

describe('generator status', () => {
  it('kit goes live with a key even in mock mode unless FORGE_KIT_LIVE=0', () => {
    const live = testEnv({ FORGE_KIT_LIVE: 'auto' }, { anthropic: FAKE });
    expect(kitLiveEnabled(live)).toBe(true);
    expect(kitGenerator.status(live, true).mode).toBe('live');
    const forcedOff = testEnv({ FORGE_KIT_LIVE: '0' }, { anthropic: FAKE });
    expect(kitGenerator.status(forcedOff, true).mode).toBe('mock');
    const noKey = testEnv({ FORGE_KIT_LIVE: '1' });
    expect(kitGenerator.status(noKey, true).mode).toBe('mock');
    expect(kitGenerator.status(noKey, true).available).toBe(true);
  });

  it('bpy is mock under FORGE_MOCK and live only with Blender and an Anthropic key', () => {
    expect(bpyGenerator.status(testEnv(), true)).toMatchObject({ available: true, mode: 'mock' });
    expect(bpyGenerator.status(testEnv({ FORGE_MOCK: '0' }, { anthropic: FAKE }), false)).toMatchObject({ available: false, mode: 'off' });
    expect(bpyGenerator.status(testEnv({ FORGE_MOCK: '0', BLENDER_BIN: '/does/not/exist' }, { anthropic: FAKE }), false).reason).toContain('BLENDER_BIN');
    expect(bpyGenerator.status(testEnv({ FORGE_MOCK: '0', BLENDER_BIN: process.execPath }), false)).toMatchObject({ available: false, mode: 'off' });
    expect(bpyGenerator.status(testEnv({ FORGE_MOCK: '0', BLENDER_BIN: process.execPath }, { anthropic: FAKE }), false)).toMatchObject({ available: true, mode: 'live' });
    expect(bpyGenerator.status(testEnv({ FORGE_MOCK: '0', BLENDER_BIN: process.execPath, FORGE_BPY: 'off' }, { anthropic: FAKE }), false)).toMatchObject({ available: false });
  });

  it('img3d is off by default and only enabled with FORGE_IMG3D=fal', () => {
    expect(img3dGenerator.status(testEnv(), true)).toMatchObject({ available: false, mode: 'off', reason: 'set FORGE_IMG3D=fal to enable' });
    expect(img3dGenerator.status(testEnv({ FORGE_MOCK: '0' }, { fal: FAKE }), false)).toMatchObject({ available: false, mode: 'off', reason: 'set FORGE_IMG3D=fal to enable' });
    expect(img3dGenerator.status(testEnv({ FORGE_IMG3D: 'on' }, { fal: FAKE }), true).mode).toBe('off');
    expect(img3dGenerator.status(testEnv({ FORGE_MOCK: '0' }), false).reason).toContain('FAL_KEY');
    const on = { FORGE_IMG3D: 'fal' };
    expect(img3dGenerator.status(testEnv(on), true)).toMatchObject({ available: true, mode: 'mock' });
    expect(img3dGenerator.status(testEnv({ ...on, FORGE_CONCEPT_PROVIDER: 'off' }), true)).toMatchObject({ available: false, mode: 'off' });
    expect(img3dGenerator.status(testEnv({ ...on, FORGE_MOCK: '0' }), false)).toMatchObject({ available: false, mode: 'off', reason: 'no FAL_KEY in forge.env' });
    expect(img3dGenerator.status(testEnv({ ...on, FORGE_MOCK: '0' }, { fal: FAKE }), false).reason).toContain('concept');
    expect(img3dGenerator.status(testEnv({ ...on, FORGE_MOCK: '0' }, { fal: FAKE, openai: FAKE }), false)).toMatchObject({ available: true, mode: 'live' });
    expect(img3dGenerator.status(testEnv({ ...on, FORGE_MOCK: '0', FORGE_CONCEPT_PROVIDER: 'mock', FORGE_IMG3D_MODEL: 'trellis' }, { fal: FAKE }), false)).toMatchObject({ available: true, mode: 'live' });
  });

  it('concept provider follows the keys and the mock flag', () => {
    expect(conceptStatus(testEnv(), true)).toMatchObject({ provider: 'mock', available: true });
    expect(conceptStatus(testEnv({ FORGE_MOCK: '0' }), false)).toMatchObject({ provider: 'openai', available: false });
    expect(conceptStatus(testEnv({ FORGE_CONCEPT_PROVIDER: 'off' }), true).available).toBe(false);
  });
});
