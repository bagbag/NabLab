import type { CompositionFrame } from '../composition';
import type { SceneSounding, ThunderRecipe } from '../model/scene-hearing';
import { nearest, type StrikePiece } from '../model/strike';
import { listenerHeight, thunderSoundSpeed } from '../model/thunder-scene';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** Metres a world unit stands for: a cloud at some 800 m. The things on the ground are drawn far larger. */
const metres = 1000;
/** Where the ground lies in the world, and slices of the growth a scene second. */
const ground = 0.93,
  growthRate = 120;
/** Rows of the grid to a piece of the channel. */
const rows = 4;
const heardSeconds = 16;

/** Listens to the bolts of the Lightning strike scene from its house: each thunders once, from the way it took. */
export function createStrikeEar(context: WebGpuContext) {
  let of: GridAdapter | undefined,
    sounds: readonly SceneSounding[] = [],
    known = '',
    asked = -Infinity,
    pending = false;
  const look = async (
    grid: GridAdapter,
    frameOf: () => CompositionFrame,
    house: () => number,
    at: number,
  ) => {
    const { nodes, definition } = grid,
      [nx, ny] = nodes,
      { meanSquare } = grid.inspect(),
      // GROWTH_TICK and what follows it in fields/grid-growth.wgsl.
      [tick, landed, round] = await readWords(context, meanSquare, [{ word: 9, count: 3 }]),
      strike = `${round}:${landed}`;
    if (!landed || strike === known) {
      return;
    }
    known = strike;
    const path = await readWords(context, meanSquare, [{ word: 3 * nx * ny, count: nx * ny }]),
      frame = frameOf(),
      cell = definition.extent.width / nx,
      points: (readonly [number, number])[] = [];
    for (let from = 0; from < ny; from += rows) {
      let sum = 0,
        count = 0;
      for (let i = from * nx; i < Math.min(ny, from + rows) * nx; i++) {
        sum += path[i] && i % nx;
        count += path[i];
      }
      if (count) {
        points.push([
          metres * (frame.x - 0.5 + ((sum / count + 0.5) / nx - 0.5) * definition.extent.width),
          metres * Math.max(0, ground - frame.y - (from + rows / 2 - ny / 2) * cell),
        ]);
      }
    }
    if (grid !== of || at > asked || points.length < 2) {
      return;
    }
    const [foot] = points.at(-1)!,
      aside = metres * (house() - 0.5) - foot,
      // It strikes again down the same way as growth_stroke in the shader draws it.
      [more, late] = [0.61803, 0.75488].map((share) => ((round + 1) * share) % 1),
      gentle = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
      again = gentle ? 0 : Math.floor(3 * more),
      thunder: ThunderRecipe = {
        kind: 'thunder',
        places: {
          soundSpeed: thunderSoundSpeed,
          strike: {
            pieces: points.slice(1).map((to, k): StrikePiece => ({
              from: points[k],
              to,
              energy: 1,
              born: 0,
              way: 0,
              after: 0,
              inside: false,
            })),
            strokes: Array.from({ length: 1 + again }, (_, k) => [k * (0.25 + 0.15 * late), k ? 0.5 : 1]),
          },
          mountains: [],
          // Struck itself, the house would hear nothing any more.
          listener: [foot + (aside < 0 ? -1 : 1) * Math.max(nearest, Math.abs(aside)), listenerHeight],
        },
      };
    sounds = [
      ...sounds.filter((sound) => at - sound.at < heardSeconds),
      { at: at - (tick - landed) / growthRate, of: thunder },
    ];
  };
  /** `frame` is where the grid lies, and `house` how far right the house stands in the world. */
  return (grid: GridAdapter, frame: () => CompositionFrame, house: () => number) => {
    const { since } = grid;
    if (grid !== of || since < asked) {
      of = grid;
      sounds = [];
      known = '';
      asked = -Infinity;
    }
    if (!pending && since > 0 && since - asked >= 0.05) {
      asked = since;
      pending = true;
      look(grid, frame, house, since)
        .catch(() => {
          // The bolt strikes without a sound.
        })
        .finally(() => (pending = false));
    }
    return sounds;
  };
}
