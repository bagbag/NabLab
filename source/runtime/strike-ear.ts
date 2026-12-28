import type { CompositionFrame } from '../composition';
import { stormGround, stormMetres as metres, stormMicrophone } from '../model/growth-scenes';
import type { SceneSounding, ThunderRecipe } from '../model/scene-hearing';
import { nearest, type Strike, type StrikePiece } from '../model/strike';
import { listenerHeight, thunderSoundSpeed } from '../model/thunder-scene';
import type { ViewPoint } from '../model/view-transform';
import type { AirPicture } from './air-pictures';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** Slices of the growth a scene second. */
const growthRate = 120;
/** Rows of the grid to a piece of the channel. */
const rows = 4;
const heardSeconds = 16;

/** What bolts have come down on. */
export type Struck = Readonly<Record<'mast' | 'church' | 'tree' | 'ground', number>>;
const none: Struck = { mast: 0, church: 0, tree: 0, ground: 0 };
/** How far each reaches to both sides of its lowest part, in world units; the church's tower stands at its left end. */
const reaches = [
  ['mast', 0.004, 0.004],
  ['church', 0.061, 0.044],
  ['tree', 0.025, 0.025],
] as const;
/** What stands where a bolt came down: `things` are those of the picture (runtime/air-pictures.ts), `x` and `y` of the world. */
export function struckAt(things: AirPicture['things'], x: number, y: number, cell: number): keyof Struck {
  const hit = reaches.find(([, left, right], k) => {
    const [x0, y0, turn, size] = things[k + 1],
      along = Math.cos(turn) * (x - x0) + Math.sin(turn) * (y - y0);
    return size && along > -left * size - 2 * cell && along < right * size + 2 * cell && y < stormGround;
  });
  return hit?.[0] ?? 'ground';
}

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
    stood = '',
    struck = none,
    pending = false;
  const look = async (
    grid: GridAdapter,
    frameOf: () => CompositionFrame,
    at: number,
    things: AirPicture['things'],
  ) => {
    const { nodes, definition } = grid,
      [nx, ny] = nodes,
      { meanSquare } = grid.inspect(),
      // GROWTH_TICK and what follows it in fields/grid-growth.wgsl.
      [tick, landed, round, foot] = await readWords(context, meanSquare, [{ word: 9, count: 4 }]),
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
    if (grid !== of || at > asked) {
      return;
    }
    if (JSON.stringify(things) === stood) {
      const at = Math.abs(foot) - 1,
        what = struckAt(
          things,
          frame.x + (((at % nx) + 0.5) / nx - 0.5) * definition.extent.width,
          frame.y + (Math.floor(at / nx) + 0.5 - ny / 2) * cell,
          cell,
        );
      struck = { ...struck, [what]: struck[what] + 1 };
    }
    if (points.length < 2) {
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
  return {
    /** What was struck since anything was moved. */
    get struck() {
      return struck;
    },
    /**
     * `frame` is where the grid lies, `things` what its picture stands on, and `place` where in the world the microphone hangs.
     */
    hear(
      grid: GridAdapter,
      frame: () => CompositionFrame,
      things: AirPicture['things'],
      place: ViewPoint = stormMicrophone,
    ) {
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
        stood = '';
      }
      const now = JSON.stringify(things);
      if (now !== stood) {
        stood = now;
        struck = none;
      }
      if (!pending && since > 0 && since - asked >= 0.05) {
        asked = since;
        pending = true;
        look(grid, frame, since, things)
          .catch(() => {
            // The bolt strikes without a sound.
          })
          .finally(() => (pending = false));
      }
      return sounds;
    },
  };
}
