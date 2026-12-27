import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { createStringPlay, reachOf, swingOf, type StringLoan, type StringOrders } from '../model/string-play';
import { stringPoints, stringRate } from '../model/strings';
import { alongString, stringsSite } from '../model/strings-scene';
import type { GridAdapter } from './grid-webgpu';
import type { WebGpuContext } from './webgpu-context';

export type StringsReading = Readonly<{
  hertz: readonly [number, number];
  /** Metres that each string swings at most. */
  swings: readonly [number, number];
  /** Whether it is shown at moments far apart, as under a flashing lamp. */
  lamp: boolean;
}>;
/** What draws the strings (runtime/field-strings.ts) and their readings. Borrowed until the grid's next advance. */
export type StringsPicture = Readonly<{
  /** Metres aside, from the nut to the bridge, of each string, and how far it swings there. */
  swing: readonly [Float64Array, Float64Array];
  reach: readonly [Float32Array, Float32Array];
  /** The bow's middle in metres on the table, and the string it lies on. */
  bow: Readonly<{ x: number; y: number; on: 0 | 1 | undefined }>;
  pull: StringOrders['pull'];
  finger: number;
  second: number;
  reading: StringsReading;
  loan: StringLoan;
}>;

/** Metres of a pull: at least, so that a click sounds as well, and at most. */
const pulls = { least: 0.0015, most: 0.0042 } as const;
/** Metres on the table from a string at which a hand still takes it, and from the middle of the bow. */
const near = { string: 0.09, bow: 0.022 } as const;
/** Metres up and down that the bow goes, and the most it does in a second. */
const stroke = 0.27,
  fastest = 0.8;
/**
 * Seconds of the pointer's way from which the bow's speed is taken. A pointer moves in whole pixels, so from one picture to
 * the next a slow stroke seems to flutter by half, and a real string answers that with scratches.
 */
const watched = 0.1;
/** Metres a second along a way, by least squares. */
function slope(way: readonly (readonly [number, number])[]): number {
  const mean = (k: 0 | 1) => way.reduce((sum, one) => sum + one[k], 0) / way.length,
    [at, y] = [mean(0), mean(1)],
    spread = way.reduce((sum, [t]) => sum + (t - at) ** 2, 0);
  return spread > 0 ? way.reduce((sum, [t, to]) => sum + (t - at) * (to - y), 0) / spread : 0;
}
/** Seconds without news from the sound after which the picture swings the strings itself. */
const patience = 0.25;
/** Seconds of swinging worked out in one picture at most. */
const mostSeconds = 0.05;

/**
 * Two strings as a grid. Their one state swings here while nothing is heard, and beside the sound while something is
 * (`StringLoan`). The nodes publish how far aside a string is, in millimetres.
 */
export function createStringsAdapter(context: WebGpuContext, node: GridFieldObject): GridAdapter {
  const { gpu } = context.device;
  let current = node,
    disposed = false,
    since = 0,
    turn = 0,
    brought = -Infinity,
    // What a hand holds: a string at a share of its length, or the bow. `x` and `y` are where in it, in metres.
    hand: Readonly<{ on: 0 | 1; bow: boolean; at: number; x: number; y: number }> | undefined,
    pull: StringOrders['pull'],
    stroking: StringOrders['bow'],
    bow: { x: number; y: number } = { ...stringsSite.bow },
    // When the bow was where, in seconds and metres.
    path: (readonly [number, number])[] = [],
    owed = 0;
  const orders = (): StringOrders => {
      const { second, press, finger, slower } = current.grid.params;
      return { hertz: [98, second], pull, bow: stroking, finger, press, slower };
    },
    rest = () => createStringPlay(orders());
  let play = rest(),
    state: Float64Array = play.save(),
    picture!: StringsPicture;
  const loan: StringLoan = {
    get turn() {
      return turn;
    },
    get orders() {
      return orders();
    },
    get state() {
      return brought > -Infinity ? state : play.save();
    },
    bring(from, next) {
      if (from === turn) {
        state = next;
        brought = performance.now();
      }
    },
    takeBack,
  };
  /** From here on the strings swing in the picture's time again; what the sound still sends is from before. */
  function takeBack() {
    if (brought > -Infinity) {
      brought = -Infinity;
      turn++;
      play.load(state);
    }
  }
  const show = () => {
    const { second } = current.grid.params,
      // A string in the hand does not swing.
      band = (k: 0 | 1, hertz: number) =>
        pull?.string === k ? new Float32Array(stringPoints) : reachOf(state, k, hertz),
      swing = [swingOf(state, 0), swingOf(state, 1)] as const,
      reach = [band(0, 98), band(1, second)] as const;
    const most = (line: Float32Array) => line.reduce((a, b) => Math.max(a, b), 0);
    picture = {
      swing,
      reach,
      bow: { ...bow, on: hand?.bow ? hand.on : undefined },
      pull,
      finger: current.grid.params.finger,
      second: current.grid.params.second,
      reading: {
        hertz: [98, current.grid.params.second],
        swings: [most(reach[0]), most(reach[1])],
        lamp: current.grid.params.slower === 1,
      },
      loan,
    };
  };
  const quiet = () => {
    hand = pull = stroking = undefined;
    play = rest();
    state = play.save();
    turn++;
    brought = -Infinity;
    show();
  };
  quiet();
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const publish = () => {
    const [nx, ny] = nodes(),
      values = new Float32Array(nx * ny),
      perMetre = nx / stringsSite.width;
    picture.swing.forEach((line, k) => {
      const j = Math.round(ny / 2 - stringsSite.y[k] * perMetre);
      for (let i = 0; i < nx; i++) {
        const at = alongString((i + 0.5) / perMetre - stringsSite.width / 2);
        if (at >= 0 && at <= 1) {
          values[j * nx + i] = 1000 * line[Math.round(at * (stringPoints - 1))];
        }
      }
    });
    return values;
  };
  const take = (x: number, y: number) => {
    const on = Math.abs(y - stringsSite.y[0]) < Math.abs(y - stringsSite.y[1]) ? 0 : 1,
      at = alongString(x);
    if (Math.abs(x - bow.x) < near.bow && Math.abs(y - bow.y) < stringsSite.hair + 0.04) {
      hand = { on, bow: true, at, x: x - bow.x, y: y - bow.y };
      path = [];
    } else if (at > 0.01 && at < 0.99 && Math.abs(y - stringsSite.y[on]) < near.string) {
      const aside = y - stringsSite.y[on];
      hand = { on, bow: false, at, x, y: y - Math.sign(aside || 1) * pulls.least * stringsSite.wide };
    }
  };
  const move = (x: number, y: number) => {
    if (!hand) {
      return;
    }
    if (hand.bow) {
      bow = {
        x: Math.min(stringsSite.bridge - 0.02, Math.max(stringsSite.nut + 0.05, x - hand.x)),
        y: Math.max(-stroke, Math.min(stroke, y - hand.y)),
      };
    } else {
      const to = (y - hand.y) / stringsSite.wide;
      pull = { string: hand.on, at: hand.at, to: Math.max(-pulls.most, Math.min(pulls.most, to)) };
    }
  };
  const strokes = () => {
    if (!hand?.bow) {
      stroking = undefined;
      return;
    }
    const now = performance.now() / 1000;
    path = [...path.filter(([at]) => now - at < watched), [now, bow.y]];
    stroking = {
      string: hand.on,
      at: alongString(bow.x),
      speed: Math.max(-fastest, Math.min(fastest, slope(path))),
    };
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      for (const { x: wx, y: wy, holds } of pokes) {
        const metre = world.size / stringsSite.width,
          x = (wx - world.x) / metre,
          y = (world.y - wy) / metre;
        if (!holds) {
          hand = pull = undefined;
          continue;
        }
        if (!hand) {
          take(x, y);
        }
        move(x, y);
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: 1 / stringRate,
    get time() {
      return since;
    },
    get nodes() {
      return nodes();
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
    get strings() {
      return picture;
    },
    fits: (next) => next.grid.solver === 'strings',
    update(next) {
      alive();
      current = next;
    },
    reserve: async () => alive(),
    release: () => undefined,
    prepareMedium: async () => alive(),
    mediumReady: () => true,
    planHeat: () => ({ apply: false, remap: false }),
    prepareAdvance: async () => alive(),
    preparePokes,
    poke: (pokes, world) => preparePokes(pokes, world)(),
    trigger: () => undefined,
    restart() {
      alive();
      since = owed = 0;
      bow = { ...stringsSite.bow };
      quiet();
    },
    advance(seconds, outputs, offset) {
      alive();
      since += seconds;
      strokes();
      let taken = 0;
      if (performance.now() - brought > 1000 * patience) {
        takeBack();
        play.order(orders());
        const pace = play.pace(seconds * 60);
        owed += Math.min(mostSeconds, play.pace(seconds)) * stringRate;
        for (; owed >= 1; owed--) {
          play.step(pace, (seen) => (state = seen));
          taken++;
        }
      }
      show();
      gpu.queue.writeBuffer(outputs, 4 * offset, publish());
      return taken;
    },
    body: () => undefined,
    inspect() {
      throw Error('Strings show their state in their picture');
    },
    dispose() {
      disposed = true;
    },
  };
}
