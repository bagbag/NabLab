import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import type { SceneHearing } from '../model/scene-hearing';
import { steadyBeds } from '../model/steady-sound';
import { tornadoGlide, tornadoPlace, tornadoScale, worldToLand } from '../model/tornado';
import type { GridAdapter } from './grid-webgpu';
import {
  createTornadoAir,
  swirlShares,
  type StormMeasure,
  type StormStep,
  type TornadoAir,
} from './tornado-air';
import type { WebGpuContext } from './webgpu-context';

export type TornadoReading = StormMeasure &
  Readonly<{ rises: boolean; place: Readonly<{ x: number; y: number }> }>;
/** What draws the storm (runtime/field-tornado.ts) and its readings. Borrowed until the grid's next advance. */
export type TornadoPicture = Readonly<{
  air: TornadoAir;
  reading: TornadoReading;
  /** The air has not been set going. */
  still: boolean;
  /** Scene seconds, for what moves by itself: rain and leaves. */
  time: number;
  swirls: readonly [number, number];
  rough: readonly [number, number] | undefined;
  hearing: Omit<SceneHearing, 'now'>;
}>;

/** Where the storm stands as the scene opens: a little left of the middle, the barn before it on the right. */
const opens = [-0.05, 0] as const;
const calm: StormMeasure = { wind: 0, drop: 0, foot: tornadoScale.height };

/** A storm over a plain as a grid: its air is a box of its own on the chip, and its nodes publish nothing. */
export async function createTornadoAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  let current = node,
    disposed = false,
    since = 0,
    steps = 0,
    owed = 0,
    /** The air stands still until a hand does something. */
    runs = false,
    rises = false,
    place: readonly [number, number] = opens,
    goal: readonly [number, number] = opens,
    moves: readonly [number, number] = [0, 0],
    cold: readonly [number, number] | undefined,
    rough: readonly [number, number] | undefined,
    measure = calm,
    blank = true,
    picture!: TornadoPicture;
  const air = await createTornadoAir(context, (next) => {
    measure = next;
    show();
  });
  const show = () => {
    const much = measure.wind / tornadoScale.speed;
    picture = {
      air,
      reading: { ...measure, rises, place: { x: place[0], y: place[1] } },
      still: !runs,
      time: since,
      swirls: swirlShares(steps),
      rough,
      hearing: {
        sounds: [],
        steady: [
          { of: steadyBeds.wind, level: Math.min(1, 0.7 * much ** 1.5), side: 0, pace: 0.7 + 0.5 * much },
        ],
      },
    };
  };
  const begin = () => {
    since = steps = owed = 0;
    runs = rises = false;
    place = goal = opens;
    moves = [0, 0];
    cold = rough = undefined;
    measure = calm;
    air.fill(current.grid.params.turning);
    show();
  };
  begin();
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  /** The storm gathers way and slows down before it is there. */
  const next = (): StormStep => {
    const { step } = tornadoScale,
      away = [goal[0] - place[0], goal[1] - place[1]],
      far = Math.hypot(...away),
      speed = far && Math.min(tornadoGlide, 2 * far) / far;
    moves = [moves[0] + 0.08 * (away[0] * speed - moves[0]), moves[1] + 0.08 * (away[1] * speed - moves[1])];
    place = [place[0] + step * moves[0], place[1] + step * moves[1]];
    const { rise, turning } = current.grid.params,
      now = {
        step: steps,
        place,
        moves,
        lift: rises ? rise / tornadoScale.speed : 0,
        spin: turning,
        cold,
        rough,
      };
    cold = undefined;
    steps++;
    return now;
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      for (const { x, y, holds } of pokes) {
        if (holds === false) {
          continue;
        }
        const land = worldToLand({
          x: (x - world.x) / world.size + 0.5,
          y: (y - world.y) / world.size + 0.5,
        });
        if (holds) {
          const to = tornadoPlace(land);
          goal = [to.x, to.y];
          runs = true;
        } else if (current.grid.params.lays) {
          rough = [land.x, land.y];
        } else {
          cold = [land.x, land.y];
          runs = true;
        }
        show();
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: 1 / tornadoScale.pace,
    get time() {
      return steps / tornadoScale.pace;
    },
    get nodes(): readonly [number, number] {
      const { nx, ny } = gridLattice(current.grid, current.frame);
      return [nx, ny];
    },
    band: 0,
    halted: false,
    get since() {
      return since;
    },
    crank: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get tornado() {
      return picture;
    },
    fits: (other) => other.grid.solver === 'tornado',
    update(other) {
      alive();
      const { turning } = current.grid.params;
      current = other;
      if (!runs && turning !== other.grid.params.turning) {
        air.fill(other.grid.params.turning);
      }
    },
    reserve: async () => alive(),
    release: () => undefined,
    prepareMedium: async () => alive(),
    mediumReady: () => true,
    planHeat: () => ({ apply: false, remap: false }),
    prepareAdvance: async () => alive(),
    preparePokes,
    poke: (pokes, world) => preparePokes(pokes, world)(),
    trigger() {
      alive();
      if (rises) {
        // Again, over a whole barn.
        begin();
      }
      runs = rises = true;
      show();
    },
    restart() {
      alive();
      begin();
      blank = true;
    },
    advance(seconds, outputs, offset) {
      alive();
      since += seconds;
      if (blank) {
        const { nx, ny } = gridLattice(current.grid, current.frame);
        context.device.gpu.queue.writeBuffer(outputs, 4 * offset, new Float32Array(nx * ny));
        blank = false;
      }
      owed = runs ? owed + Math.min(0.05, seconds) * tornadoScale.pace : 0;
      const taken = Math.floor(owed + 1e-6);
      owed -= taken;
      if (taken) {
        air.run(Array.from({ length: taken }, next));
      }
      show();
      return taken;
    },
    body: () => undefined,
    inspect() {
      throw Error('A storm shows its state in its picture');
    },
    dispose() {
      disposed = true;
      air.dispose();
    },
  };
}
