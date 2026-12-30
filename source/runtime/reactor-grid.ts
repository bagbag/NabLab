import type { ReadonlySignal } from '@preact/signals';

import { coreShown, type CoreShown } from '../model/core-shown';
import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { assemblies } from '../model/reactor-nodes';
import { plays, type Play, type ReactorMoment, type ReactorOrder } from '../model/reactor-run';
import { reactorState, stateHeights } from '../model/reactor-state';
import type { GridAdapter } from './grid-webgpu';
import { createReactorLink } from './reactor-link';
import type { WebGpuContext } from './webgpu-context';

/** What draws the reactor (runtime/field-reactor.ts) and its readings. */
export type ReactorPicture = Readonly<{
  /** The last moment the worker sent, and its core as the picture shows it: another object for every moment. */
  moment: ReactorMoment;
  core: CoreShown;
  /** Seen over the whole plant, not at the core. */
  plant: boolean;
  /** Scene seconds, for what is only drawn. */
  time: number;
  /** The same moments as they come, also while the scene stands still. */
  live: ReadonlySignal<ReactorMoment | undefined>;
}>;

const slice = 1 / 30,
  /** s that the reactor may be behind before the scene waits for it. */
  mostLate = 0.4,
  playNames = Object.keys(plays) as Play[];

/** The order a scene event stands for. */
function orderOf(event: string): ReactorOrder | undefined {
  const [what, value, group] = event.split(' '),
    to = Number(value);
  switch (what) {
    case 'rods':
      return group === undefined ? { lever: to } : { group: [Number(group), to] };
    case 'drop':
      return { drop: true };
    case 'pumps':
      return { pumps: to > 0 };
    case 'water':
      return { water: to > 0 };
    case 'blackout':
      return { drop: true, pumps: false, water: false };
    case 'guarded':
      return { guarded: to > 0 };
    case 'pace':
      return { pace: to };
    case 'dusk':
      return { dusk: true };
    default:
      return undefined;
  }
}

/**
 * The whole core of a reactor as a grid. A worker runs it (model/reactor-run.ts), so that the page never waits for a step.
 * The grid's nodes publish how hot the cladding is in an upright cut through the middle of the core. Events: `rods <depth>`
 * sends all rods to a depth (0 out, 1 in), `rods <depth> <group>` one group of them, `drop` lets all fall; `pumps`,
 * `water` and `guarded` with 0 or 1, `blackout`, `pace <seconds a second>` and `dusk` (see `ReactorOrder`).
 */
export async function createReactorAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  const { gpu } = context.device,
    link = createReactorLink(),
    playOf = ({ grid }: GridFieldObject) => playNames[grid.params.situation];
  let current = node,
    time = 0,
    disposed = false,
    seen: Readonly<{ moment: ReactorMoment; core: CoreShown }> | undefined,
    published: Readonly<{ moment: ReactorMoment; values: Float32Array<ArrayBuffer> }> | undefined;
  const start = () => {
    time = 0;
    link.start(playOf(current));
  };
  await link.open(playOf(node)).catch((error: unknown) => {
    link.dispose();
    throw error;
  });
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const picture = () => {
    const moment = link.moment.peek()!;
    if (seen?.moment !== moment) {
      seen = { moment, core: coreShown(reactorState(moment.block)) };
    }
    return seen;
  };
  /** The assemblies of the middle row, from left to right. */
  const row = assemblies.flatMap(({ y }, k) => (y === 7 ? [k] : []));
  const publish = () => {
    const moment = link.moment.peek()!,
      [nx, ny] = nodes();
    if (published?.moment !== moment || published.values.length !== nx * ny) {
      const state = reactorState(moment.block),
        values = new Float32Array(nx * ny).fill(state.plant('cold')),
        // The core in the middle of the grid, two nodes to a height and three to an assembly.
        high = 2,
        wide = 3,
        left = Math.floor((nx - wide * row.length) / 2),
        top = Math.floor((ny - high * stateHeights) / 2);
      for (let j = 0; j < high * stateHeights; j++) {
        for (let i = 0; i < wide * row.length; i++) {
          const box = row[Math.floor(i / wide)] * stateHeights + stateHeights - 1 - Math.floor(j / high);
          values[(top + j) * nx + left + i] = state.boxes.clad[box];
        }
      }
      published = { moment, values };
    }
    return published.values;
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice,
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
    get reactor(): ReactorPicture {
      return { ...picture(), plant: current.grid.params.plant > 0, time, live: link.moment };
    },
    fits: ({ grid }) => grid.solver === 'reactor',
    update(next) {
      alive();
      const { situation } = current.grid.params;
      current = next;
      if (next.grid.params.situation !== situation) {
        start();
      }
    },
    reserve: async () => alive(),
    release: () => undefined,
    prepareMedium: async () => alive(),
    mediumReady: () => true,
    planHeat: () => ({ apply: false, remap: false }),
    prepareAdvance: async () => alive(),
    preparePokes: () => () => undefined,
    poke: () => undefined,
    trigger(event) {
      alive();
      const order = orderOf(event);
      if (order) {
        link.order(order);
      }
    },
    restart() {
      alive();
      start();
    },
    advance(seconds, outputs, offset) {
      alive();
      // A worker that falls behind slows the scene down.
      const taken = link.late < mostLate ? seconds : 0;
      link.advance(taken);
      time += taken;
      gpu.queue.writeBuffer(outputs, 4 * offset, publish());
      return taken ? 1 : 0;
    },
    body: () => undefined,
    inspect() {
      throw Error('A reactor keeps no state on the GPU');
    },
    dispose() {
      disposed = true;
      link.dispose();
    },
  };
}
