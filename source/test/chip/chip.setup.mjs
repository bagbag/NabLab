// Gives Node the graphics chip as a page has it (`navigator.gpu`), from Dawn, Chrome's WebGPU engine, which vgpu brings
// along. App code runs on it unchanged. Without a chip `createWebGpuContext` throws, so a chip test fails, never skips.
import { readFileSync, realpathSync, writeSync } from 'node:fs';
import { createRequire, findPackageJSON } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';

const lock = process.env.FX_BROWSER_RUN_LOCK ?? '/tmp/fx-browser-run.lock.d';
/** Whether a run that measures time has the chip to itself (tooling/browser-run.sh --alone). Only reads its locks. */
function measuring() {
  return [lock, `${lock}.2`].every((slot) => {
    try {
      if (!readFileSync(`${slot}/run`, 'utf8').startsWith('alone ')) {
        return false;
      }
      process.kill(Number(readFileSync(`${slot}/pid`, 'utf8')), 0);
      return true;
    } catch (error) {
      return error.code === 'EPERM';
    }
  });
}
// Here and not in a hook, so that no test's time runs out over it.
for (let waited = 0; measuring(); waited += 2) {
  if (waited % 60 === 0) {
    // Not console.log: Vitest keeps that back when a test passes and an agent runs it.
    writeSync(2, `chip tests wait for a run that measures time (${waited} s)\n`);
  }
  await sleep(2000);
}

const vgpu = realpathSync(findPackageJSON('vgpu', import.meta.url)),
  adapter = realpathSync(findPackageJSON('@vgpu/adapter-node', vgpu)),
  { create, globals } = createRequire(adapter)('webgpu');
Object.assign(globalThis, globals);
// This Dawn (webgpu 0.4.0, and 0.6.2 too) crashes Node when a buffer is destroyed or unmapped during `mapAsync` and nothing
// refers to the promise any more. That is valid WebGPU, and the app does it when it disposes a grid. So the promises are
// kept; they are rejected as in a browser. Remove once webgpu for Node no longer crashes when a buffer is destroyed during
// mapAsync.
const { mapAsync } = GPUBuffer.prototype,
  held = [];
GPUBuffer.prototype.mapAsync = function (...range) {
  const read = mapAsync.apply(this, range);
  held.push(read);
  return read;
};
Object.defineProperty(navigator, 'gpu', { value: create([]) });
// No canvas here: the context then reports none that takes HDR.
globalThis.OffscreenCanvas = class {
  getContext() {
    return {
      configure() {
        throw new TypeError('no canvas without a browser');
      },
      unconfigure() {},
    };
  }
};
