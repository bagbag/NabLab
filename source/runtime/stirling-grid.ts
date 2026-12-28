import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { steadyBeds, type Steady } from '../model/steady-sound';
import {
  crankAt,
  gasCells,
  places,
  room,
  runStirling,
  stirling,
  stirlingAtRest,
  stirlingStep,
  type StirlingSettings,
} from '../model/stirling';
import { stirlingSlowdown, stirlingUnder, stirlingView } from '../model/stirling-scene';
import type { GridAdapter } from './grid-webgpu';
import type { WebGpuContext } from './webgpu-context';

/** Points of a turn at which volume and pressure are kept. */
export const loopPoints = 90;
/** What the engine did over its last whole turn, in watts as it runs, and how it stands now. */
export type StirlingReading = Readonly<{
  rpm: number;
  /** Of the piston's crank. */
  angle: number;
  hand: number;
  brake: number;
  /** Work of the air on the piston, and heat that it took from the left and the right end. */
  gas: number;
  left: number;
  right: number;
  /** Joules of that work in the turn. */
  turn: number;
  /** Kelvin of the two ends. */
  hot: number;
  cold: number;
  /** Pascal, and cubic metres of all the air, now and at the points of the last turn; none before there was one. */
  pressure: number;
  volume: number;
  loop: readonly (readonly [volume: number, pressure: number])[];
}>;
/** What draws the engine (runtime/field-stirling.ts), its readout and its sound. Borrowed until the grid's next advance. */
export type StirlingPicture = Readonly<{
  angle: number;
  /** Metres of the piston's crank. */
  swing: number;
  /** Seconds since the start, as shown. */
  time: number;
  under: number;
  brake: number;
  mesh: boolean;
  /** How white the left end is with frost, 0 to 1. */
  frost: number;
  gas: Float64Array;
  mass: Float64Array;
  reading: StirlingReading;
  steady: readonly Steady[];
}>;

const /** Set: the hand's grip on the wheel in N m a radian and N m s, the most it pulls, and how fast it follows the pointer. */
  grip = { stiff: 25, damp: 1.6, most: 6, follow: 0.04 },
  /** A hand's reach nearer to the crank turns nothing, in millimetres. */
  dead = 12,
  /** Radians the pointer may run ahead of the wheel. */
  furthest = 0.8,
  /** Seconds as shown after which a turn that does not end counts as standing still. */
  patience = 6;
const nearest = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
/** Millimetres from the inside of the hot end, right and down. */
export const crankMiddle = { x: 1000 * crankAt, y: 0 };

/**
 * A Stirling engine as a grid. The processor runs it (model/stirling.ts), some forty numbers in all. The grid's nodes publish
 * how warm it is there in °C: the air by its cell, all else as the room.
 */
export function createStirlingAdapter(context: WebGpuContext, node: GridFieldObject): GridAdapter {
  const { gpu } = context.device;
  let current = node,
    disposed = false,
    time = 0,
    state = stirlingAtRest(node.grid.params.stroke / 2000),
    frost = 0,
    volume = 0,
    flow = 0,
    hand: { took: number; now: number; to: number; pointer: number } | undefined,
    /** Where the turn that is under way began, what the books said then, and its seconds. */
    from = { angle: 0, books: { ...state.books }, seconds: 0 },
    kept: (readonly [number, number])[] = [],
    turned: Pick<StirlingReading, 'rpm' | 'hand' | 'brake' | 'gas' | 'left' | 'right' | 'turn' | 'loop'>;
  const still = { rpm: 0, hand: 0, brake: 0, gas: 0, left: 0, right: 0, turn: 0, loop: [] };
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const begin = () => {
    time = 0;
    state = stirlingAtRest(current.grid.params.stroke / 2000);
    frost = flow = 0;
    volume = state.mass.reduce((sum, mass) => sum + mass, 0) * ((287 * room.kelvin) / room.pascal);
    hand = undefined;
    from = { angle: 0, books: { ...state.books }, seconds: 0 };
    kept = [];
    turned = still;
  };
  begin();
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const publish = () => {
    const [nx, ny] = nodes(),
      values = new Float32Array(nx * ny).fill(room.kelvin - 273.15),
      at = places(state.angle, state.swing),
      half = stirling.bore / 2,
      { displacer, gap, ends } = stirling;
    for (let j = 0; j < ny; j++) {
      const y = Math.abs(stirlingView.y + (j - (ny - 1) / 2) * stirlingView.cell) / 1000;
      if (y > half) {
        continue;
      }
      for (let i = 0; i < nx; i++) {
        const x = (stirlingView.x + (i - (nx - 1) / 2) * stirlingView.cell) / 1000,
          share = (x - at.displacer) / displacer,
          cell =
            x < 0 || x > at.piston
              ? undefined
              : share < 0
                ? 0
                : share > 1
                  ? gasCells - 1
                  : y < half - gap
                    ? undefined
                    : share < ends
                      ? 1
                      : share > 1 - ends
                        ? gasCells - 2
                        : 2 + Math.floor(((share - ends) / (1 - 2 * ends)) * (gasCells - 4) - 1e-9);
        if (cell !== undefined) {
          values[j * nx + i] = state.gas[Math.max(0, cell)] - 273.15;
        }
      }
    }
    return values;
  };
  /** Counts the turn, and keeps its pressure and volume. */
  const follow = () => {
    const passed = Math.abs(state.angle - from.angle);
    if (passed >= (kept.length * 2 * Math.PI) / loopPoints) {
      kept.push([volume, state.pressure]);
    }
    if (passed < 2 * Math.PI) {
      return;
    }
    const { seconds, books } = from,
      watts = (key: keyof typeof books) => (state.books[key] - books[key]) / seconds;
    turned = {
      rpm: ((state.angle - from.angle) * 30) / Math.PI / seconds,
      hand: watts('hand'),
      brake: watts('brake'),
      gas: watts('gas'),
      left: watts('hot'),
      right: watts('cold'),
      turn: state.books.gas - books.gas,
      loop: kept,
    };
    kept = [];
    from = { angle: state.angle, books: { ...state.books }, seconds: 0 };
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      const poke = pokes.at(-1);
      if (!poke?.holds) {
        hand = poke ? undefined : hand;
        return;
      }
      const c = Math.cos(world.rotation),
        s = Math.sin(world.rotation),
        dx = ((poke.x - world.x) / world.size) * current.grid.size * stirlingView.cell,
        dy = ((poke.y - world.y) / world.size) * current.grid.size * stirlingView.cell,
        x = stirlingView.x + c * dx + s * dy - crankMiddle.x,
        y = stirlingView.y + c * dy - s * dx - crankMiddle.y,
        pointer = Math.atan2(y, x);
      if (!hand) {
        // Wherever the hand is put down, it takes the wheel as it stands.
        const took = nearest(pointer - state.angle),
          at = state.angle + took;
        hand = { took, now: at, to: at, pointer };
      } else if (Math.hypot(x, y) > dead) {
        hand.to += nearest(pointer - hand.pointer);
        hand.pointer = pointer;
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: 1 / 120,
    get time() {
      return time;
    },
    get nodes() {
      return nodes();
    },
    band: 0,
    halted: false,
    get since() {
      return time;
    },
    crank: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get stirling(): StirlingPicture {
      const { under, brake, mesh } = current.grid.params,
        breath = Math.min(1, flow / 3e-3);
      return {
        angle: state.angle,
        swing: state.swing,
        time,
        under,
        brake,
        mesh: mesh === 1,
        frost,
        gas: state.gas,
        mass: state.mass,
        reading: {
          ...turned,
          angle: state.angle,
          hot: state.hot,
          cold: state.cold,
          pressure: state.pressure,
          volume,
        },
        // The flame, and the air as it is drawn through the mesh, twice a turn.
        steady: [
          { of: steadyBeds.fire, level: stirlingUnder[under] === 'flame' ? 0.25 : 0, side: -0.4 },
          { of: steadyBeds.wind, level: 0.4 * breath ** 0.7, side: 0, pace: 1.3 },
        ],
      };
    },
    fits: ({ grid }) => grid.solver === 'stirling',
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
    restart() {
      alive();
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      time += seconds;
      const { under, brake, stroke, mesh } = current.grid.params,
        // In pieces of at most a frame, in which the hand goes on evenly.
        pieces = Math.ceil(seconds * 60 - 1e-6);
      for (let k = 0; k < pieces; k++) {
        const shown = seconds / pieces,
          real = shown / stirlingSlowdown,
          before = places(state.angle, state.swing).displacer;
        let speed = 0;
        if (hand) {
          const held = state.angle + hand.took;
          hand.to = Math.max(held - furthest, Math.min(held + furthest, hand.to));
          speed = ((hand.to - hand.now) * -Math.expm1(-shown / grip.follow)) / real;
        }
        const holds = hand,
          settings: StirlingSettings = {
            under: stirlingUnder[under],
            brake: brake / (2 * Math.PI),
            swing: stroke / 2000,
            mesh: mesh === 1,
            ...(holds && {
              hand: (angle, turns) =>
                Math.max(
                  -grip.most,
                  Math.min(
                    grip.most,
                    grip.stiff * (holds.now - holds.took - angle) + grip.damp * (speed - turns),
                  ),
                ),
            }),
          };
        runStirling(state, settings, real, (_, all) => {
          volume = all;
          from.seconds += stirlingStep;
          if (holds) {
            holds.now += speed * stirlingStep;
          }
          follow();
        });
        const swept = Math.abs(places(state.angle, state.swing).displacer - before) / real;
        flow += 0.3 * ((swept * Math.PI * stirling.bore ** 2) / 4 - flow);
        // Set: frost grows and melts within some seconds.
        frost = Math.max(
          0,
          Math.min(1, frost + shown * Math.max(-0.4, Math.min(0.2, (273.15 - state.hot) / 30))),
        );
      }
      if (from.seconds * stirlingSlowdown > patience) {
        turned = still;
        kept = [];
        from = { angle: state.angle, books: { ...state.books }, seconds: 0 };
      }
      gpu.queue.writeBuffer(outputs, 4 * offset, publish());
      return pieces;
    },
    body: () => undefined,
    inspect() {
      throw Error('A Stirling engine keeps no state on the GPU');
    },
    dispose() {
      disposed = true;
    },
  };
}
