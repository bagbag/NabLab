// Browser runs share one GPU, so each run holds /tmp/fx-gpu-lock (a directory holding the holder's pid).
// compare/run.sh and by-hand probes take the same lock; a by-hand holder must not run tests meanwhile.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const lock = process.env.FX_GPU_LOCK ?? '/tmp/fx-gpu-lock';
const giveUpMs = 25 * 60_000;

function holderIsDead() {
  try {
    process.kill(Number(readFileSync(`${lock}/pid`, 'utf8')), 0);
    return false;
  } catch (error) {
    // No pid file yet means the holder is still creating it; any other kill failure (EPERM) means alive.
    return error.code === 'ESRCH';
  }
}

export default async function setup() {
  // Each browser project runs this setup; the first one holds the lock for the whole run.
  if (existsSync(`${lock}/pid`) && readFileSync(`${lock}/pid`, 'utf8') === String(process.pid)) {
    return;
  }
  if (!process.env.FX_BROWSER_ARTIFACTS_DIR) {
    throw new Error(
      'Run browser tests through pnpm test:browser or pnpm test:e2e to route artifacts to scratch.',
    );
  }
  const start = Date.now();
  for (;;) {
    try {
      mkdirSync(lock);
      writeFileSync(`${lock}/pid`, String(process.pid));
      return () => rmSync(lock, { recursive: true, force: true });
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }
    }
    if (holderIsDead()) {
      console.log(`gpu lock ${lock}: holder is dead, clearing it`);
      rmSync(lock, { recursive: true, force: true });
      continue;
    }
    if (Date.now() - start > giveUpMs) {
      throw new Error(`gpu lock ${lock} still held after 25 min; report this, do not remove it`);
    }
    console.log(`waiting for gpu lock ${lock}`);
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}
