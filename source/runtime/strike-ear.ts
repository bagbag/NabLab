import type { CompositionFrame } from '../composition';
import { stormGround, stormMicrophone } from '../model/growth-scenes';
import type { SceneSounding, ThunderRecipe } from '../model/scene-hearing';
import { nearest, type Strike, type StrikePiece } from '../model/strike';
import { listenerHeight, thunderSoundSpeed } from '../model/thunder-scene';
import type { ViewPoint } from '../model/view-transform';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** Metres a world unit stands for: a cloud at some 800 m. The things on the ground are drawn far larger. */
const metres = 1000;
/** Slices of the growth a scene second. */
const growthRate = 120;
/** Rows of the grid to a piece of the channel. */
const rows = 4;
const heardSeconds = 16;

/** The thunder of a strike at a place of the world. */
function heardAt(strike: Strike, { x, y }: ViewPoint): ThunderRecipe {
  const [foot] = strike.pieces.at(-1)!.to,
    aside = metres * (x - 0.5) - foot;
  return {
    kind: 'thunder',
    places: {
      soundSpeed: thunderSoundSpeed,
      strike,
      mountains: [],
      listener: [
        // Struck itself, it would hear nothing any more.
        foot + (aside < 0 ? -1 : 1) * Math.max(nearest, Math.abs(aside)),
        Math.max(listenerHeight, metres * (stormGround - y)),
      ],
    },
  };
}

/** Listens to the bolts of the Lightning strike scene at its microphone: each thunders once, from the way it took. */
export function createStrikeEar(context: WebGpuContext) {
  let of: GridAdapter | undefined,
    sounds: readonly SceneSounding<ThunderRecipe>[] = [],
    microphone: ViewPoint = stormMicrophone,
    known = '',
    asked = -Infinity,
    pending = false;
  const look = async (grid: GridAdapter, frameOf: () => CompositionFrame, at: number) => {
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
          metres * Math.max(0, stormGround - frame.y - (from + rows / 2 - ny / 2) * cell),
        ]);
      }
    }
    if (grid !== of || at > asked || points.length < 2) {
      return;
    }
    const // It strikes again down the same way as growth_stroke in the shader draws it.
      [more, late] = [0.61803, 0.75488].map((share) => ((round + 1) * share) % 1),
      gentle = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
      again = gentle ? 0 : Math.floor(3 * more),
      thunder: Strike = {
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
      };
    sounds = [
      ...sounds.filter((sound) => at - sound.at < heardSeconds),
      { at: at - (tick - landed) / growthRate, of: heardAt(thunder, microphone), same: points },
    ];
  };
  /** `frame` is where the grid lies, and `place` where in the world the microphone hangs. */
  return (grid: GridAdapter, frame: () => CompositionFrame, place: ViewPoint = stormMicrophone) => {
    const { since } = grid;
    if (place.x !== microphone.x || place.y !== microphone.y) {
      microphone = place;
      sounds = sounds.map((sound) => ({ ...sound, of: heardAt(sound.of.places.strike, place) }));
    }
    if (grid !== of || since < asked) {
      of = grid;
      sounds = [];
      known = '';
      asked = -Infinity;
    }
    if (!pending && since > 0 && since - asked >= 0.05) {
      asked = since;
      pending = true;
      look(grid, frame, since)
        .catch(() => {
          // The bolt strikes without a sound.
        })
        .finally(() => (pending = false));
    }
    return sounds;
  };
}
