import { fireCells, fireStep } from '../model/loco-firebox';
import { stepFraction, takeFixedSteps } from './fixed-steps';
import type { WebGpuContext } from './webgpu-context';

/** Sweeps over the pressure: in a step, which starts from the last one's, and once for the way of the draught alone. */
const sweeps = { step: 7, first: 150, calm: 2 },
  /** Steps before the first picture, so that the fire burns already, and in a picture at most: beyond, it falls behind. */
  steps = { first: 90, most: 4 },
  entries = [
    'begin',
    'draw',
    'carry',
    'lack',
    'even_cells',
    'odd_cells',
    'even_calm',
    'odd_calm',
    'burn',
  ] as const;
type Entry = (typeof entries)[number];

/** The fire in the locomotive's box (fields/loco-fire.wgsl), of the scene's own shader; `chances` are those of its `noise3`. */
export async function createLocoFire(shared: WebGpuContext, module: GPUShaderModule, chances: GPUTexture) {
  const { gpu } = shared.device,
    kernels = Object.fromEntries(
      await Promise.all(
        entries.map(async (name) => [
          name,
          await gpu.createComputePipelineAsync({
            layout: 'auto',
            compute: { module, entryPoint: `fire_${name}` },
          }),
        ]),
      ),
    ) as Record<Entry, GPUComputePipeline>,
    cells = fireCells[0] * fireCells[1] * fireCells[2],
    // GPUTextureUsage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    textures = Array.from({ length: 5 }, () =>
      gpu.createTexture({
        size: [...fireCells],
        dimension: '3d',
        format: 'rgba16float',
        usage: 0x08 | 0x04 | 0x02 | 0x01,
      }),
    ),
    [speed, load, nextSpeed, nextLoad, drawn] = textures,
    buffers = [24, 4 * cells, 4 * cells, 4 * cells].map((size) =>
      gpu.createBuffer({ size, usage: 0x80 | 0x08 }),
    ),
    [now, pressure, lacks, ways] = buffers,
    groups = (machine: GPUBuffer) => {
      const group = (name: Entry, own: Readonly<Record<number, GPUBuffer | GPUTexture | GPUSampler>>) =>
          gpu.createBindGroup({
            layout: kernels[name].getBindGroupLayout(0),
            entries: Object.entries(own).map(([binding, it]) => ({
              binding: +binding,
              resource:
                it instanceof GPUBuffer ? { buffer: it } : it instanceof GPUTexture ? it.createView() : it,
            })),
          }),
        press = { 23: pressure, 24: lacks, 25: ways };
      return {
        begin: group('begin', { 1: machine, 20: now }),
        draw: group('draw', { 21: nextSpeed, 22: nextLoad, 23: pressure, 25: ways }),
        carry: group('carry', {
          1: machine,
          17: speed,
          18: load,
          20: now,
          21: nextSpeed,
          22: nextLoad,
          25: ways,
          26: drawn,
          27: gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
        }),
        lack: group('lack', { 17: nextSpeed, 24: lacks }),
        even_cells: group('even_cells', press),
        odd_cells: group('odd_cells', press),
        even_calm: group('even_calm', press),
        odd_calm: group('odd_calm', press),
        burn: group('burn', {
          1: machine,
          17: nextSpeed,
          18: nextLoad,
          20: now,
          21: speed,
          22: load,
          23: pressure,
          25: ways,
        }),
      } satisfies Record<Entry, GPUBindGroup>;
    },
    noise = (['carry', 'burn'] as const).map((name) =>
      gpu.createBindGroup({
        layout: kernels[name].getBindGroupLayout(1),
        entries: [{ binding: 1, resource: chances.createView() }],
      }),
    );
  shared.assertAlive();
  let bound: Readonly<{ machine: GPUBuffer; groups: Record<Entry, GPUBindGroup> }> | undefined,
    last = Infinity,
    owed = 0;
  return {
    /** Entries of the scene's group 0. */
    entries: [
      { binding: 17, resource: speed.createView() },
      { binding: 18, resource: load.createView() },
      { binding: 19, resource: { buffer: now } },
    ],
    /** Burns on to `since` scene seconds, from the start where that is earlier than before. Gives the seconds since its last step. */
    run(encoder: GPUCommandEncoder, machine: GPUBuffer, since: number) {
      const afresh = bound?.machine !== machine || since < last;
      if (bound?.machine !== machine) {
        bound = { machine, groups: groups(machine) };
      }
      const by = bound.groups,
        go = (pass: GPUComputePassEncoder, name: Entry, [x, y, z]: readonly number[] = fireCells) => {
          pass.setPipeline(kernels[name]);
          pass.setBindGroup(0, by[name]);
          if (name === 'carry' || name === 'burn') {
            pass.setBindGroup(1, noise[+(name === 'burn')]);
          }
          pass.dispatchWorkgroups(Math.ceil(x / 4), Math.ceil(y / 4), Math.ceil(z / 4));
        },
        settle = (pass: GPUComputePassEncoder, count: number) => {
          go(pass, 'lack');
          const [x, y, z] = fireCells;
          for (let k = 0; k < count + sweeps.calm; k++) {
            const how = k < count ? 'cells' : 'calm';
            go(pass, `even_${how}`, [x / 2, y, z]);
            go(pass, `odd_${how}`, [x / 2, y, z]);
          }
          go(pass, 'burn');
        };
      owed = afresh ? steps.first : owed + (since - last) / fireStep;
      const count = Math.min(afresh ? steps.first : steps.most, takeFixedSteps(owed));
      last = since;
      if (afresh) {
        gpu.queue.writeBuffer(now, 0, new Float32Array([0, 1, 0, 0, 0, 1]));
        const pass = encoder.beginComputePass();
        go(pass, 'draw');
        settle(pass, sweeps.first);
        pass.end();
        encoder.copyTextureToTexture({ texture: speed }, { texture: drawn }, [...fireCells]);
        encoder.clearBuffer(pressure);
      }
      if (count > 0) {
        const pass = encoder.beginComputePass();
        for (let k = 0; k < count; k++) {
          go(pass, 'begin', [1, 1, 1]);
          go(pass, 'carry');
          settle(pass, sweeps.step);
        }
        pass.end();
      }
      owed = Math.min(1, owed - count);
      return stepFraction(owed) * fireStep;
    },
    dispose() {
      [...textures, ...buffers].forEach((one) => one.destroy());
    },
  };
}
