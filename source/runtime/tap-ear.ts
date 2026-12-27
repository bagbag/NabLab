import { gridOutputPlane } from '../model/grid-field';
import { tapSounds, type Steady } from '../model/steady-sound';
import { waterStrips } from '../model/water-sound';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** Scene seconds between two looks, and in which the level of the water is evened out. */
const lookSeconds = 0.12,
  levelSeconds = 0.4;
/**
 * Seconds in which what was poured has run off after the tap is shut. Eddies under water go on for longer and are counted
 * too (fields/grid-splash.wgsl), but without air they make no sound.
 */
const runsOff = 6;
/** The inside of the glass from its rim to its foot, in world units, and how many rows of it are looked at. */
const inside = { left: 0.39, right: 0.61, rim: 0.5, foot: 0.83 },
  rows = 16;

/** Listens to a tap: reads now and then how much water has broken up and how full the glass is, without holding up a frame. */
export function createTapEar(context: WebGpuContext) {
  let of: GridAdapter | undefined,
    last: { at: number; broken: Uint32Array } | undefined,
    broke = 0,
    air = inside.foot - inside.rim,
    asked = -Infinity,
    ran = -Infinity,
    pending = false;
  /** `outputs` holds the water's cover from the word `offset` on; `tap` is where the tap's mouth is, in world units, and `runs` whether it is open. */
  return (
    grid: GridAdapter,
    outputs: GPUBuffer,
    offset: number,
    tap: number,
    runs: boolean,
  ): readonly Steady[] => {
    const { since, nodes, definition } = grid,
      [nx, ny] = nodes,
      { particleData } = grid.inspect();
    if (grid !== of || since < asked) {
      of = grid;
      last = undefined;
      broke = 0;
      air = inside.foot - inside.rim;
      asked = ran = -Infinity;
    }
    if (particleData && !pending && since - asked >= lookSeconds) {
      const at = (asked = since),
        cells = definition.size,
        cover = offset + gridOutputPlane(definition, nx * ny, 'value').word,
        // Beside both walls, where the jet is not.
        columns = [inside.left + 0.02, inside.right - 0.05].map((x) =>
          Math.round((x - 0.5) * cells + nx / 2),
        ),
        wide = Math.max(1, Math.round(0.03 * cells)),
        high = (inside.foot - inside.rim) / rows;
      pending = true;
      Promise.all([
        readWords(context, particleData, [{ word: 8 * nx * ny - 8, count: waterStrips }]),
        readWords(
          context,
          outputs,
          Array.from({ length: rows }, (_, k) => Math.round((inside.rim + (k + 0.5) * high) * ny)).flatMap(
            (y) => columns.map((x) => ({ word: cover + y * nx + x, count: wide })),
          ),
        ),
      ])
        .then(([words, wet]) => {
          // A Restart meanwhile starts over.
          if (grid !== of || at > asked) {
            return;
          }
          const broken = new Uint32Array(words.buffer);
          if (last) {
            const seconds = at - last.at,
              before = last.broken;
            // The shader counts by cells and in 1/1024.
            broke =
              broken.reduce((sum, own, k) => sum + ((own - before[k]) >>> 0), 0) /
              1024 /
              cells ** 2 /
              seconds;
            const dry = high * rows * (1 - wet.reduce((sum, v) => sum + Math.min(1, v), 0) / wet.length);
            air += (dry - air) * (1 - Math.exp(-seconds / levelSeconds));
          }
          last = { at, broken };
        })
        .catch(() => {
          // The water goes on without a sound.
        })
        .finally(() => (pending = false));
    }
    if (runs) {
      ran = since;
    }
    const left = Math.max(0, 1 - (since - ran) / runsOff);
    return tapSounds(left * broke, tap > inside.left && tap < inside.right ? air : undefined);
  };
}
