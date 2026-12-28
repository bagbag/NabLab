import { bridgeSite } from '../model/bridge';
import { bridgeHeard } from '../model/bridge-scenes';
import { bridgeListener, createBridgeListener } from '../model/bridge-sound';
import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { placeInPicture } from '../model/microphone';
import type { SceneSounding } from '../model/scene-hearing';
import { createRiver, type River } from './bridge-river';
import {
  bridgeStep,
  createBridgeRun,
  hearBridge,
  pieceLoad,
  type BridgeFrame,
  type BridgeState,
  type Truck,
} from './bridge-solver';
import type { GridAdapter } from './grid-webgpu';
import type { WebGpuContext } from './webgpu-context';

export type BridgeCrossing = Readonly<{
  state: BridgeState;
  tonnes: number;
  /** How far the road's lowest point lies under the line it was built on, in millimetres; none once it is broken. */
  sag: number | undefined;
  /** The heaviest truck this bridge has carried. */
  best: number | undefined;
  /** What ended the beam that broke first. */
  cause: BridgeFrame['cause'] | 'road';
  /** The truck's middle in metres. */
  truck: Readonly<{ x: number; y: number }>;
}>;
/** What draws a bridge (runtime/field-bridge.ts) and its readout. Borrowed until the grid's next advance. */
export type BridgePicture = Readonly<{
  frame: BridgeFrame;
  truck: Truck;
  crossing: BridgeCrossing;
  river: River;
  /** Seconds the scene has run, for the river. */
  time: number;
  sounds: readonly SceneSounding[];
}>;

/** The road's deepest sag in millimetres. */
export function sagOf({ road, first, from, to, y }: BridgeFrame) {
  let low = 0;
  road.forEach((carries, beam) => {
    for (let s = first[beam]; carries && s < first[beam + 1]; s++) {
      low = Math.min(low, y[from[s]], y[to[s]]);
    }
  });
  return Math.round(-1000 * low);
}

/**
 * A bridge as a grid: a few hundred beams, which the CPU moves in a fraction of a frame. The grid's nodes publish how
 * near the beams are to their end, 0 to 1.
 */
export function createBridgeAdapter(context: WebGpuContext, node: GridFieldObject): GridAdapter {
  const { gpu } = context.device;
  let current = node,
    disposed = false,
    time = 0,
    steps = 0,
    sounds: readonly SceneSounding[] = [],
    listener = bridgeListener;
  const run = createBridgeRun(node.grid.beams ?? []),
    river = createRiver(),
    listen = createBridgeListener();
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  /** The nodes a piece passes hold its load, or that of a neighbour nearer to its end. */
  const publish = () => {
    const [nx, ny] = nodes(),
      values = new Float32Array(nx * ny),
      { frame } = run,
      { left, bottom, width } = bridgeSite.view,
      perMetre = nx / width;
    for (let s = 0; s < frame.pieces; s++) {
      const p = frame.from[s],
        q = frame.to[s],
        load = Math.min(1, Math.abs(pieceLoad(frame, s))),
        dots = 2 + Math.ceil(frame.rest[s] * perMetre);
      for (let k = 0; k <= dots; k++) {
        const x = frame.x[p] + (k / dots) * (frame.x[q] - frame.x[p]),
          y = frame.y[p] + (k / dots) * (frame.y[q] - frame.y[p]),
          i = Math.floor((x - left) * perMetre),
          j = ny - 1 - Math.floor((y - bottom) * perMetre);
        if (i >= 0 && i < nx && j >= 0 && j < ny) {
          values[j * nx + i] = Math.max(values[j * nx + i], load);
        }
      }
    }
    return values;
  };
  const preparePokes: GridAdapter['preparePokes'] = () => {
    alive();
    return () => undefined;
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: bridgeStep,
    get time() {
      return steps * bridgeStep;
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
    get bridge() {
      const { frame, truck, state, tonnes, best } = run,
        cause: BridgeCrossing['cause'] =
          frame.broken.length && frame.road[frame.broken[0]] ? 'road' : frame.cause;
      return {
        frame,
        truck,
        time,
        river,
        sounds,
        crossing: {
          state,
          tonnes,
          best,
          cause,
          sag: frame.broken.length || state === 'gap' ? undefined : sagOf(frame),
          truck: { x: truck.x, y: truck.y },
        },
      };
    },
    hearFrom(at) {
      listener = (at && placeInPicture(at, current.frame, bridgeHeard)) ?? bridgeListener;
    },
    fits: (next) => next.grid.solver === 'bridge',
    update(next) {
      alive();
      const { beams = [] } = current.grid,
        drawn = next.grid.beams ?? [];
      current = next;
      if (beams !== drawn && JSON.stringify(beams) !== JSON.stringify(drawn)) {
        run.draw(drawn);
      }
    },
    reserve: async () => alive(),
    release: () => undefined,
    prepareMedium: async () => alive(),
    mediumReady: () => true,
    planHeat: () => ({ apply: false, remap: false }),
    prepareAdvance: async () => alive(),
    preparePokes,
    poke: () => undefined,
    restart() {
      alive();
      run.draw(current.grid.beams ?? []);
      steps = 0;
    },
    trigger() {
      alive();
      run.drive();
    },
    advance(seconds, outputs, offset) {
      alive();
      time += seconds;
      const taken = run.advance(seconds * current.grid.params.pace);
      steps += taken;
      river.advance(run.frame, run.truck, Math.min(0.05, seconds) * current.grid.params.pace);
      sounds = listen(
        run.frame,
        hearBridge(run.frame).map((knock) => ({ ...knock, ago: knock.ago / current.grid.params.pace })),
        time,
        listener,
      );
      gpu.queue.writeBuffer(outputs, 4 * offset, publish());
      return taken;
    },
    body: () => undefined,
    inspect() {
      throw Error('A bridge keeps no state on the GPU');
    },
    dispose() {
      disposed = true;
    },
  };
}
