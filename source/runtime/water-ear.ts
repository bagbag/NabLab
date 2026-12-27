import { createWaterListener, tankListener, waterStrips, type WaterBroken } from '../model/water-sound';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** Listens to splashing water: reads now and then how much of it has broken up, without holding up a frame for it. */
export function createWaterEar(context: WebGpuContext) {
  let of: GridAdapter | undefined,
    listen = createWaterListener(tankListener, 1, 1),
    read: WaterBroken | undefined,
    asked = -Infinity,
    pending = false;
  return (grid: GridAdapter) => {
    const { since, nodes } = grid,
      { particleData } = grid.inspect();
    if (grid !== of || since < asked) {
      of = grid;
      listen = createWaterListener(tankListener, grid.definition.extent.width, nodes[0]);
      read = undefined;
      asked = -Infinity;
    }
    if (particleData && !pending && since - asked >= 0.06) {
      const at = (asked = since);
      pending = true;
      readWords(context, particleData, [{ word: 8 * nodes[0] * nodes[1] - 8, count: waterStrips }])
        .then((words) => {
          // A Restart meanwhile starts over.
          if (grid === of && at <= asked) {
            read = { at, broken: [...new Uint32Array(words.buffer)] };
          }
        })
        .catch(() => {
          // The water goes on without a sound.
        })
        .finally(() => (pending = false));
    }
    return listen(since, read);
  };
}
