export const GL_MODE = process.env.E2E_GL === 'gpu' ? 'gpu' : 'swiftshader';

const COMMON = ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--ignore-gpu-blocklist', '--enable-webgl'];

export function launchArgs() {
  if (GL_MODE === 'gpu') {
    const gpu = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : ['--enable-gpu', '--use-gl=angle'];
    return [...gpu, ...COMMON];
  }
  return ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...COMMON];
}

export function forgeLiveMode() {
  if (process.env.E2E_LIVE_FORGE === '1') return process.env.FORGE_KIT_LIVE ?? 'auto';
  if (process.env.FORGE_KIT_LIVE !== undefined) return process.env.FORGE_KIT_LIVE;
  return '0';
}

export function forgeEnv(port, receiptKey = '') {
  return {
    FORGE_RECEIPT_KEY: receiptKey,
    FORGE_MOCK: '1',
    FORGE_KIT_LIVE: forgeLiveMode(),
    FORGE_PORT: String(port),
    FORGE_HOST: '127.0.0.1',
    FORGE_IMG3D: 'off',
    BLENDER_BIN: process.env.E2E_LIVE_FORGE === '1' ? (process.env.BLENDER_BIN ?? '') : '',
    FORGE_BLENDER_BIN: process.env.E2E_LIVE_FORGE === '1' ? (process.env.FORGE_BLENDER_BIN ?? '') : '',
  };
}

export function glLabel() {
  return GL_MODE === 'gpu' ? `hardware GL (${process.platform === 'darwin' ? 'ANGLE Metal' : 'default GPU path'})` : 'SwiftShader software GL';
}
