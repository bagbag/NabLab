import gridCommonWgsl from '../fields/grid-common.wgsl?raw';
import lbmWgsl from '../fields/grid-lbm.wgsl?raw';
import nacaWgsl from '../fields/naca-wing.wgsl?raw';
import treeAirWgsl from '../fields/tree-air.wgsl?raw';
import { leafFolds, spreadCrown, treeStep, type Tree, type WindField } from '../model/tree';
import type { WebGpuContext } from './webgpu-context';

/** The air's cells: their side in metres, how far the first lie before the trunk, and how many there are. */
export const treeAir = { cell: 0.25, left: -26, across: 320, up: 184 } as const;
/**
 * Steps of the air in one of the tree. A cell a step is 480 m/s, so that the fastest gust over the crown, some 95 m/s, stays
 * at a third of the scheme's own sound.
 */
const stepsEach = 16;

const cells = treeAir.across * treeAir.up,
  perSecond = stepsEach / treeStep,
  /** Metres a second of a cell a step. */
  metres = treeAir.cell * perSecond;

async function buildKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    layout = gpu.createBindGroupLayout({
      entries: (
        [
          [0, 'uniform'],
          [1, 'storage'],
          [4, 'read-only-storage'],
          [5, 'storage'],
          [6, 'storage'],
          [7, 'storage'],
          [9, 'uniform'],
        ] as const
      ).map(([binding, type]) => ({ binding, visibility: 4, buffer: { type } })),
    }),
    { gpu: module } = context.device.createShader(
      [
        'const LBM_VESSEL = false;\nconst LBM_AIR = false;\nconst LBM_CROWN = true;',
        gridCommonWgsl,
        nacaWgsl,
        lbmWgsl,
        treeAirWgsl,
      ].join('\n'),
    ),
    made = (entryPoint: string) =>
      gpu.createComputePipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        compute: { module, entryPoint },
      }),
    [step, wind] = await Promise.all([made('lbm_step'), made('tree_wind')]);
  return { layout, step, wind };
}
const compiled = new WeakMap<WebGpuContext, { ready: boolean; kernels: ReturnType<typeof buildKernels> }>();
/** The air's pipelines, built once a context. */
export function treeKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

/** The air round a tree: the crown slows it, and what it does a frame or two ago is what the tree feels. */
export async function createTreeAir(context: WebGpuContext) {
  const { gpu } = context.device,
    set = await treeKernelsOf(context).kernels,
    { across, up, cell, left } = treeAir,
    buffer = (size: number, usage: number) => gpu.createBuffer({ size, usage }),
    // Uniform 0x40, storage 0x80, to copy into 0x08, from 0x04, to read 0x01: the globals are not in this build's types.
    params = buffer(96, 0x40 | 0x08),
    slice = buffer(16, 0x40),
    states = [0, 1].map(() => buffer(36 * cells, 0x80 | 0x08)),
    medium = buffer(16 * cells + 4 * up, 0x80 | 0x08),
    wind = buffer(8 * cells, 0x80 | 0x04),
    status = buffer(4, 0x80),
    staging = buffer(8 * cells, 0x01 | 0x08),
    groups = states.map((state, k) =>
      gpu.createBindGroup({
        layout: set.layout,
        entries: (
          [
            [0, params],
            [1, state],
            [4, medium],
            [5, states[1 - k]],
            [6, wind],
            [7, status],
            [9, slice],
          ] as const
        ).map(([binding, of]) => ({ binding, resource: { buffer: of } })),
      }),
    ),
    crown = new Float32Array(4 * cells),
    inflow = new Float32Array(up),
    field: WindField = { left, cell, across, up, speed: new Float32Array(2 * cells) };
  const bytes = new ArrayBuffer(96);
  new Uint32Array(bytes).set([across, up]);
  new Float32Array(bytes, 16).set([
    // Nearly no viscosity of its own, and the eddies' (18 √2 C², C = 0.12).
    0.5005,
    18 * Math.SQRT2 * 0.12 ** 2,
    0,
    metres,
    perSecond,
    0,
    0,
    leafFolds,
  ]);
  gpu.queue.writeBuffer(params, 0, bytes);
  let now = 0,
    fills = 0,
    reading = false,
    disposed = false;
  /** Takes what the chip tells, a frame or two late. */
  const read = () => {
    const issued = fills;
    reading = true;
    staging.mapAsync(0x01).then(
      () => {
        reading = false;
        if (disposed) {
          return;
        }
        if (issued === fills) {
          field.speed.set(new Float32Array(staging.getMappedRange()));
        }
        staging.unmap();
      },
      // Disposal destroys the staging buffer under a pending read.
      () => (reading = false),
    );
  };
  return {
    field,
    wind,
    /** All the air at the speeds of `at`, by the height. */
    fill(at: (y: number) => number) {
      const weights = [4 / 9, ...Array<number>(4).fill(1 / 9), ...Array<number>(4).fill(1 / 36)],
        ways = [0, 1, 0, -1, 0, 1, -1, -1, 1],
        all = new Float32Array(9 * cells);
      for (let j = 0; j < up; j++) {
        const speed = at((j + 0.5) * cell),
          u = speed / metres;
        for (let i = 0; i < across; i++) {
          const k = j * across + i;
          field.speed[2 * k] = speed;
          field.speed[2 * k + 1] = 0;
          for (let q = 0; q < 9; q++) {
            const along = 3 * ways[q] * u;
            all[9 * k + q] = weights[q] * (along + 0.5 * along * along - 1.5 * u * u);
          }
        }
      }
      states.forEach((state) => gpu.queue.writeBuffer(state, 0, all));
      fills++;
    },
    /** The time of so many steps of the tree, with the wind that comes in at every height. */
    run(tree: Tree, steps: number, at: (y: number) => number) {
      spreadCrown(tree, field, crown);
      for (let j = 0; j < up; j++) {
        inflow[j] = at((j + 0.5) * cell) / metres;
      }
      gpu.queue.writeBuffer(medium, 0, crown);
      gpu.queue.writeBuffer(medium, 16 * cells, inflow);
      const encoder = gpu.createCommandEncoder(),
        pass = encoder.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
        });
      pass.setPipeline(set.step);
      for (let k = steps * stepsEach; k > 0; k--) {
        pass.setBindGroup(0, groups[now]);
        pass.dispatchWorkgroups(across / 8, up / 8);
        now = 1 - now;
      }
      pass.setPipeline(set.wind);
      pass.setBindGroup(0, groups[now]);
      pass.dispatchWorkgroups(across / 8, up / 8);
      pass.end();
      const reads = !reading;
      if (reads) {
        encoder.copyBufferToBuffer(wind, 0, staging, 0, 8 * cells);
      }
      context.submit(encoder);
      if (reads) {
        read();
      }
    },
    dispose() {
      disposed = true;
      context.deferCleanup(() =>
        [params, slice, ...states, medium, wind, status, staging].forEach((one) => one.destroy()),
      );
    },
  };
}
export type TreeAir = Awaited<ReturnType<typeof createTreeAir>>;
