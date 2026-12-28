import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { createControls, openedReactor, step, type ControlReading } from '../model/reactor';
import type { GridAdapter } from './grid-webgpu';
import { createReactorCore, type CoreBuffers } from './reactor-core';
import type { WebGpuContext } from './webgpu-context';

/** What draws the reactor (runtime/field-reactor.ts) and its readings. Borrowed until the grid's next advance. */
export type ReactorPicture = CoreBuffers & Readonly<{ reading: ControlReading; time: number }>;

/**
 * A reactor's core as a grid: neutrons, heat and water on the graphics chip, the rods, the gauge and the tasks on the CPU.
 * The nodes publish the heat of every cell. Events: `rods <depth>` sends all rods to a depth (0 out, 1 in),
 * `rods <depth> <rod>` one of them, `drop` lets all fall.
 */
export async function createReactorAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  let current = node,
    controls = createControls(),
    since = 0,
    steps = 0,
    owed = 0,
    disposed = false;
  const core = await createReactorCore(context, (splits, seconds) => controls.count(splits, seconds));
  const open = () => {
    controls = createControls();
    controls.settle(openedReactor().power);
    since = steps = owed = 0;
    core.fill();
  };
  open();
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: step,
    get time() {
      return steps * step;
    },
    get nodes() {
      const { nx, ny } = gridLattice(current.grid, current.frame);
      return [nx, ny] as const;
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
    get reactor() {
      return { ...core.buffers, reading: controls.reading, time: steps * step };
    },
    fits: (next) => next.grid.solver === 'reactor',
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
    preparePokes: () => () => undefined,
    poke: () => undefined,
    trigger(event) {
      alive();
      const [what, depth, rod] = event.split(' ');
      if (what === 'drop') {
        controls.drop();
      } else if (what === 'rods') {
        controls.move(Number(depth), rod === undefined ? undefined : Number(rod));
      }
    },
    restart() {
      alive();
      open();
    },
    advance(seconds, outputs, offset) {
      alive();
      since += seconds;
      owed = Math.min(owed + seconds, core.mostSteps * step);
      const depths: number[][] = [];
      // A hair early, or a frame of exactly one step would take none now and two the next time.
      for (; owed > 0.999 * step; owed -= step) {
        controls.drive();
        depths.push([...controls.rods]);
      }
      core.run(depths, current.grid.params.late > 0, outputs, offset);
      steps += depths.length;
      return depths.length;
    },
    body: () => undefined,
    inspect() {
      throw Error('A reactor shows its state in its picture');
    },
    dispose() {
      disposed = true;
      core.dispose();
    },
  };
}
