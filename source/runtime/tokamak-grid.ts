import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import type { Ring } from '../model/tokamak';
import { shells } from '../model/tokamak';
import type { TokamakMoment } from '../model/tokamak-run';
import { machine, spark, tokamakView } from '../model/tokamak-scene';
import type { GridAdapter } from './grid-webgpu';
import type { TokamakAnswer, TokamakAsk } from './tokamak-worker';
import type { WebGpuContext } from './webgpu-context';

/** What draws the machine (runtime/field-tokamak.ts) and its readings. */
export type TokamakPicture = Readonly<{
  /** Seconds since the start, as shown. */
  time: number;
  moment: TokamakMoment;
}>;

/** Seconds that the machine may lag behind the picture: more is dropped, unless one frame asks for more. */
const lag = 0.1,
  cold: TokamakMoment = {
    phase: 'cold',
    held: 0,
    longest: 0,
    ...spark.place,
    flux: new Float32Array(65 * 129).fill(9),
    crossing: undefined,
    contact: spark.place,
    touching: 0,
    lost: 0,
    light: 0,
    hottest: 0,
    heat: new Float32Array(shells),
    tiles: new Float32Array(1).fill(100),
    current: 0,
    watts: 0,
    safety: 0,
    tall: 1,
    pair: [0, 0],
    past: new Float32Array(0),
  };

/** A share of the flux at a place of the machine's plane; more than 1 outside the ring. */
function shareAt(flux: Float32Array, r: number, z: number) {
  const { left, right, bottom, top } = machine.box,
    x = ((r - left) / (right - left)) * 64,
    y = ((z - bottom) / (top - bottom)) * 128,
    i = Math.floor(x),
    j = Math.floor(y);
  if (i < 0 || j < 0 || i > 63 || j > 127) {
    return 9;
  }
  const u = x - i,
    v = y - j,
    at = (a: number, b: number) => flux[(i + a) * 129 + j + b];
  return (1 - u) * ((1 - v) * at(0, 0) + v * at(0, 1)) + u * ((1 - v) * at(1, 0) + v * at(1, 1));
}

/**
 * A tokamak as a grid. A worker runs it (model/tokamak-run.ts), so that the page never waits for a step. The grid's nodes
 * publish how hot it is there in million °C.
 */
export function createTokamakAdapter(context: WebGpuContext, node: GridFieldObject): GridAdapter {
  const { gpu } = context.device,
    worker = new Worker(new URL('./tokamak-worker.ts', import.meta.url), { type: 'module' });
  let current = node,
    disposed = false,
    time = 0,
    run = 0,
    owed = 0,
    waits = false,
    longest = 0,
    moment = cold,
    failed: string | undefined,
    /** Where the hand took the ring and where it is now, in metres of the plane, mirrored to the right side. */
    hand: Readonly<{ side: number; from: Ring; to: Ring }> | undefined;
  const ask = (what: TokamakAsk) => worker.postMessage(what);
  worker.onmessage = ({ data }: MessageEvent<TokamakAnswer>) => {
    waits = false;
    if (data.run === run) {
      ({ moment } = data);
      longest = moment.longest;
    }
  };
  worker.onerror = (event) => {
    failed = event.message;
  };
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
      values = new Float32Array(nx * ny).fill(2e-5);
    if (moment.hottest > 0) {
      for (let j = 0; j < ny; j++) {
        const z = tokamakView.y - (j - (ny - 1) / 2) * tokamakView.cell;
        for (let i = 0; i < nx; i++) {
          const r = Math.abs(tokamakView.x + (i - (nx - 1) / 2) * tokamakView.cell),
            share = shareAt(moment.flux, r, z);
          if (share < 1 && (!moment.crossing || z > moment.crossing.z)) {
            values[j * nx + i] = moment.heat[Math.floor(Math.max(0, share) * shells)];
          }
        }
      }
    }
    return values;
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
        dx = ((poke.x - world.x) / world.size) * tokamakView.unit,
        dy = ((poke.y - world.y) / world.size) * tokamakView.unit,
        x = tokamakView.x + c * dx + s * dy,
        side = hand?.side ?? (x < 0 ? -1 : 1),
        to = { r: side * x, z: tokamakView.y - (c * dy - s * dx) };
      hand = { side, from: hand?.from ?? to, to };
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: 1 / 60,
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
    get tokamak(): TokamakPicture {
      return { time, moment };
    },
    fits: ({ grid }) => grid.solver === 'tokamak',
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
    trigger(event) {
      alive();
      if (event === 'ignite') {
        run++;
        owed = 0;
        hand = undefined;
        ask({ do: 'start' });
      }
    },
    restart() {
      alive();
      time = owed = 0;
      run++;
      hand = undefined;
      moment = { ...cold, longest };
      ask({ do: 'clear' });
    },
    advance(seconds, outputs, offset) {
      alive();
      if (failed) {
        throw Error(`The reactor's worker failed: ${failed}`);
      }
      time += seconds;
      owed = Math.min(owed + seconds, Math.max(lag, seconds));
      if (!waits) {
        const { heating, current: amps, steers } = current.grid.params;
        waits = true;
        ask({
          do: 'advance',
          run,
          seconds: owed,
          wish: {
            current: amps * 1e6,
            watts: heating * 1e6,
            steers: steers === 1,
            hand: hand && { r: hand.to.r - hand.from.r, z: hand.to.z - hand.from.z },
          },
        });
        owed = 0;
      }
      gpu.queue.writeBuffer(outputs, 4 * offset, publish());
      return 1;
    },
    body: () => undefined,
    inspect() {
      throw Error('A tokamak keeps no state on the GPU');
    },
    dispose() {
      disposed = true;
      worker.terminate();
    },
  };
}
