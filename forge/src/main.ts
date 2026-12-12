import { envInt, envStr, loadForgeEnv } from './env.ts';
import { createForgeServer } from './server.ts';

const env = loadForgeEnv();
const forge = createForgeServer({ env, log: msg => console.log(msg) });
const host = envStr(env, 'FORGE_HOST', '127.0.0.1');
const port = envInt(env, 'FORGE_PORT', 8787, 0, 65535);

try {
  const addr = await forge.listen(port, host);
  const shown = addr.host.includes(':') ? `[${addr.host}]` : addr.host;
  console.log(`forge: listening on http://${shown}:${addr.port} (${forge.service.summary()})`);
  if (!env.envFileFound) console.log(`forge: no key file at ${env.envFile}; live generators are off`);
  const cs = forge.crates.status();
  console.log(`forge: crates pool ${cs.pool}/${cs.poolSize}, spend cap $${cs.capUsd.toFixed(2)}, ${cs.live ? 'live' : 'starter fallback only'}`);
  forge.crates.start();
} catch (e) {
  console.error(`forge: cannot listen on ${host}:${port}: ${(e as Error).message}`);
  process.exit(1);
}

let stopping = false;
const stop = (signal: string): void => {
  if (stopping) return;
  stopping = true;
  console.log(`forge: ${signal}, shutting down`);
  const hard = setTimeout(() => process.exit(0), 5000);
  hard.unref();
  forge.close().then(() => process.exit(0));
};
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
