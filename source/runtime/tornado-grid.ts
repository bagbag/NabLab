import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import type { SceneHearing } from '../model/scene-hearing';
import { steadyBeds } from '../model/steady-sound';
import {
  groundDrag,
  tornadoGlide,
  tornadoPlace,
  tornadoScale,
  tornadoSpin,
  worldToLand,
  type StormCore,
} from '../model/tornado';
import { undamaged } from '../model/tornado-damage';
import { dustUnder, landRoughness, layLand, roughnessUnder } from '../model/tornado-land';
import type { GridAdapter } from './grid-webgpu';
import {
  createTornadoAir,
  swirlShares,
  type StormMeasure,
  type StormStep,
  type TornadoAir,
} from './tornado-air';
import { createDamageSurvey, type DamageReading } from './tornado-damage';
import type { WebGpuContext } from './webgpu-context';

export type TornadoReading = StormMeasure &
  Readonly<{
    rises: boolean;
    place: Readonly<{ x: number; y: number }>;
    /** What a cut through the axis shows: 0 the storm uncut, 1 its wind, 2 its pressure. */
    cut: 0 | 1 | 2;
    /** Read while there is a cut. */
    core?: StormCore;
    /** Cold air lies on the land. */
    cold: boolean;
    damage: DamageReading;
  }>;
/** What draws the storm (runtime/field-tornado.ts) and its readings. Borrowed until the grid's next advance. */
export type TornadoPicture = Readonly<{
  air: TornadoAir;
  reading: TornadoReading;
  /** The air has not been set going. */
  still: boolean;
  /** Scene seconds, for what moves by itself: rain and leaves. */
  time: number;
  swirls: readonly [number, number];
  /** The turning of the air around the storm (`tornadoSpin`), and how fast the storm moves over the land. */
  spin: number;
  moves: readonly [number, number];
  /** Lightning inside the cloud. */
  flash: ReturnType<typeof flashAt>;
  /** Scene seconds since the warm air began to rise; 0 before. */
  risen: number;
  /** Which of `tornadoWatch` it is seen from. */
  watch: number;
  /** The color of what it tears up. */
  dust: ReturnType<typeof dustUnder>;
  hearing: Omit<SceneHearing, 'now'>;
}>;

/** Where the storm stands as the scene opens: a little left of the middle, the barn before it on the right. */
const opens = [-0.05, 0] as const;
const calm: StormMeasure = { wind: 0, drop: 0, foot: tornadoScale.height, chill: 0 };

/** Steps from one look at the damage to the next, some three a scene second. */
const surveys = 20;

/** Seconds from one flash of lightning to the next, about. */
const flashes = 7,
  chanceOf = (n: number) => {
    const value = Math.sin(127.1 * n) * 43758.5453;
    return value - Math.floor(value);
  };
/**
 * Lightning inside the cloud so many scene seconds after the warm air began to rise: where from the storm's place, and how
 * bright. Set, not computed: now and then, once the funnel is on its way, in two strokes, so that nothing flickers.
 */
function flashAt(since: number): readonly [x: number, y: number, z: number, bright: number] {
  const n = Math.floor(since / flashes),
    turn = 2 * Math.PI * chanceOf(n + 0.3),
    far = 0.12 + 0.22 * chanceOf(n + 0.6),
    after = since - flashes * n - 1 - 4 * chanceOf(n),
    stroke = (at: number) => (after < at ? 0 : Math.exp((at - after) / 0.07)),
    bright = n < 1 ? 0 : (0.45 + 0.4 * chanceOf(n + 0.8)) * Math.max(stroke(0), 0.7 * stroke(0.4));
  return [far * Math.cos(turn), far * Math.sin(turn), 0.55, bright < 0.01 ? 0 : bright];
}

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
    /** The step in which the warm air began to rise. */
    rose = 0,
    place: readonly [number, number] = opens,
    goal: readonly [number, number] = opens,
    moves: readonly [number, number] = [0, 0],
    cold: readonly [number, number] | undefined,
    /** The step in which cold air came down last. */
    chilled = -Infinity,
    core: StormCore | undefined,
    measure = calm,
    dust = dustUnder(opens),
    surveyed = 0,
    damage: DamageReading | undefined,
    blank = true,
    picture!: TornadoPicture;
  const air = await createTornadoAir(
    context,
    (next) => {
      measure = next;
      show();
    },
    (next) => {
      // It wanders a little from reading to reading: the cut follows it without a jump.
      const follow = (value: number, k: 0 | 1) =>
        core ? core.axis[k] + 0.25 * (value - core.axis[k]) : value;
      core = { ...next, axis: [follow(next.axis[0], 0), follow(next.axis[1], 1)] };
      show();
    },
  );
  const land = layLand(),
    rough = landRoughness(land),
    survey = await createDamageSurvey(context, land, air),
    whole: DamageReading = { ...undamaged(land), felt: 0 };
  const cutOf = ({ grid }: GridFieldObject) => grid.params.show as 0 | 1 | 2;
  const show = () => {
    const much = measure.wind / tornadoScale.speed,
      risen = rises ? (steps - rose) / tornadoScale.pace : 0;
    picture = {
      air,
      reading: {
        ...measure,
        rises,
        place: { x: place[0], y: place[1] },
        cut: cutOf(current),
        core,
        // The first reading of it comes a few steps later.
        cold: steps - chilled < 30 || measure.chill > 0.5,
        damage: damage ?? whole,
      },
      still: !runs,
      time: since,
      swirls: swirlShares(steps),
      spin: tornadoSpin(current.grid.params.circulation),
      moves,
      flash: flashAt(risen),
      risen,
      watch: current.grid.params.watch,
      dust,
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
    cold = core = undefined;
    chilled = -Infinity;
    measure = calm;
    dust = dustUnder(opens);
    damage = undefined;
    surveyed = 0;
    survey.forget();
    air.fill(tornadoSpin(current.grid.params.circulation));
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
    // What has been torn up stays in the air for a while, so the color changes slowly.
    const under = dustUnder(place);
    dust = [0, 1, 2].map((k) => dust[k] + 0.03 * (under[k] - dust[k])) as unknown as typeof dust;
    const { rise, circulation } = current.grid.params,
      now = {
        step: steps,
        place,
        moves,
        lift: rises ? rise / tornadoScale.speed : 0,
        spin: tornadoSpin(circulation),
        drag: groundDrag(roughnessUnder(rough, place)),
        cold,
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
        } else {
          cold = [land.x, land.y];
          chilled = steps;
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
      const { circulation } = current.grid.params,
        cut = cutOf(current);
      current = other;
      if (!runs && circulation !== other.grid.params.circulation) {
        air.fill(tornadoSpin(other.grid.params.circulation));
      }
      if (!cut && cutOf(other)) {
        // Also while time stands still; where the axis stood at the last cut says nothing.
        core = undefined;
        air.readCore();
      }
      show();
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
        // Again, over a whole country.
        begin();
      }
      runs = rises = true;
      rose = steps;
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
        if (steps - surveyed >= surveys) {
          surveyed = steps;
          survey.look((found) => {
            damage = found;
            show();
          });
        }
        if (cutOf(current)) {
          air.readCore();
        }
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
      survey.dispose();
      air.dispose();
    },
  };
}
