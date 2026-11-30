import { bind, createBindGroupLayout, type Buffer as VgpuBuffer, type BufferUsageName } from 'vgpu/core';

import ringArtWgsl from '../fields/offset-rings-art.wgsl?raw';
import ringFloodWgsl from '../fields/offset-rings-flood.wgsl?raw';
import ringWgsl from '../fields/offset-rings.wgsl?raw';
import type { OffsetRingLook } from '../looks';
import type { Lattice } from '../model/lattice';
import type { WebGpuContext } from './webgpu-context';

/** Art composes this and calls `offset_rings`; its bindings sit at group 1 under `OffsetRings.layout`. */
export const offsetRingsArtWgsl = `${ringWgsl}\n${ringArtWgsl}`;

/** Jumps of the flood over a grid of `cells`: halving to 1, then 1 again, which mends the plain halving's rare misses. */
export function offsetRingSteps(cells: readonly [number, number]): number[] {
  const steps: number[] = [];
  for (let step = 2 ** Math.ceil(Math.log2(Math.max(cells[0], cells[1], 2)) - 1); step >= 1; step /= 2) {
    steps.push(step);
  }
  return [...steps, 1];
}

/**
 * The distance field of the Threshold outline for offset rings, as view state: jump flooding over the analysis grid's
 * cells from the contour pass's segments leaves each cell the index of its nearest segment, so art measures the exact
 * distance to it per pixel.
 */
export type OffsetRings = Readonly<{
  /** Art's group 1. */
  layout: GPUBindGroupLayout;
  /** Floods from segments the contour pass wrote into `segments` and counted in `indirect`; run only when it reran. */
  flood(
    encoder: GPUCommandEncoder,
    segments: GPUBuffer,
    indirect: GPUBuffer,
    lattice: Lattice,
    timestampWrites?: GPUComputePassTimestampWrites,
  ): void;
  /** Art's group for this frame. Native Shape rings use the Look without a flood grid. */
  group(look: OffsetRingLook | undefined, exactShape?: boolean): GPUBindGroup;
  /** Borrowed until the next flood: seeds per cell, as segment index + 1, then the segment count. */
  inspect(): Readonly<{ seeds: GPUBuffer; cells: readonly [number, number] }> | undefined;
  readonly stats: Readonly<{ floods: number }>;
  dispose(): void;
}>;

const gridBytes = 32,
  artBytes = gridBytes + 16;

export async function createOffsetRings(shared: WebGpuContext): Promise<OffsetRings> {
  const gpu = shared.device.gpu,
    limits = shared.capabilities.limits,
    owned: VgpuBuffer[] = [];
  const buffer = (size: number, usage: readonly BufferUsageName[]) => {
    if (size > limits.maxStorageBufferBindingSize) {
      throw Error('Offset ring seeds exceed the Device storage binding size');
    }
    const result = shared.device.createBuffer({ size, usage });
    owned.push(result);
    return result;
  };
  const drop = (resource: VgpuBuffer) => {
    owned.splice(owned.indexOf(resource), 1);
    resource.destroy();
  };
  const floodLayout = createBindGroupLayout(shared.device, {
    entries: [
      bind.readonlyStorage(0, 'compute', { minBindingSize: 16 }),
      bind.readonlyStorage(1, 'compute', { minBindingSize: 16 }),
      bind.uniform(2, 'compute', { minBindingSize: gridBytes, hasDynamicOffset: true }),
      bind.readonlyStorage(3, 'compute', { minBindingSize: 4 }),
      bind.storage(4, 'compute', { minBindingSize: 4 }),
    ],
  });
  const layout = createBindGroupLayout(shared.device, {
    entries: [
      bind.readonlyStorage(0, 'fragment', { minBindingSize: 16 }),
      bind.readonlyStorage(1, 'fragment', { minBindingSize: 4 }),
      bind.uniform(2, 'fragment', { minBindingSize: artBytes }),
    ],
  });
  const module = shared.device.createShader(`${ringWgsl}\n${ringFloodWgsl}`).gpu;
  const pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [floodLayout] });
  const [seedPipeline, floodPipeline] = await Promise.all(
    ['offset_rings_seed', 'offset_rings_flood'].map((entryPoint) =>
      gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
    ),
  );
  // One grid record per pass, at dynamic offsets: slot 0 seeds, the rest are the jumps.
  const slot = Math.max(gridBytes, limits.minUniformBufferOffsetAlignment),
    slots = 34,
    passGrids = buffer(slot * slots, ['uniform', 'copy_dst']),
    artUniform = buffer(artBytes, ['uniform', 'copy_dst']),
    // Zero cells and a zero count: art draws nothing until the first flood.
    idleSegments = buffer(16, ['storage']),
    idleSeeds = buffer(16, ['storage']);
  let state:
    | {
        cells: [number, number];
        grid: ArrayBuffer;
        seeds: [VgpuBuffer, VgpuBuffer];
        final: VgpuBuffer;
        art: GPUBindGroup;
      }
    | undefined;
  const idle = gpu.createBindGroup({
    layout,
    entries: [
      { binding: 0, resource: { buffer: idleSegments.gpu } },
      { binding: 1, resource: { buffer: idleSeeds.gpu } },
      { binding: 2, resource: { buffer: artUniform.gpu } },
    ],
  });
  let floods = 0;
  const gridRecord = (lattice: Lattice, step: number) => {
    const record = new ArrayBuffer(gridBytes),
      f = new Float32Array(record),
      u = new Uint32Array(record);
    f.set([lattice.i0 * lattice.h, lattice.j0 * lattice.h, lattice.h]);
    u.set([lattice.nx - 1, lattice.ny - 1, step], 4);
    return record;
  };
  return {
    layout,
    flood(encoder, segments, indirect, lattice, timestampWrites) {
      const cells: [number, number] = [lattice.nx - 1, lattice.ny - 1],
        steps = offsetRingSteps(cells);
      if (steps.length + 1 > slots) {
        throw Error('Offset ring flood needs more passes than its uniform slots');
      }
      const groups = [cells[0] / 8, cells[1] / 8].map(Math.ceil);
      if (groups.some((count) => count > limits.maxComputeWorkgroupsPerDimension)) {
        throw Error('Offset ring flood exceeds the Device workgroup budget');
      }
      if (!state || state.cells[0] !== cells[0] || state.cells[1] !== cells[1]) {
        const bytes = (cells[0] * cells[1] + 1) * 4;
        const seeds: [VgpuBuffer, VgpuBuffer] = [
          buffer(bytes, ['storage', 'copy_dst', 'copy_src']),
          buffer(bytes, ['storage', 'copy_dst', 'copy_src']),
        ];
        if (state) {
          state.seeds.forEach(drop);
        }
        state = { cells, grid: new ArrayBuffer(0), seeds, final: seeds[0], art: idle };
      }
      const words = new Uint8Array(slot * (steps.length + 1));
      [0, ...steps].forEach((step, index) =>
        words.set(new Uint8Array(gridRecord(lattice, step)), index * slot),
      );
      gpu.queue.writeBuffer(passGrids.gpu, 0, words);
      const [a, b] = state.seeds;
      const group = (from: VgpuBuffer, to: VgpuBuffer) =>
        gpu.createBindGroup({
          layout: floodLayout,
          entries: [
            { binding: 0, resource: { buffer: segments } },
            { binding: 1, resource: { buffer: indirect } },
            { binding: 2, resource: { buffer: passGrids.gpu, size: gridBytes } },
            { binding: 3, resource: { buffer: from.gpu } },
            { binding: 4, resource: { buffer: to.gpu } },
          ],
        });
      const toA = group(b, a),
        toB = group(a, b);
      encoder.clearBuffer(a.gpu);
      const pass = encoder.beginComputePass({ timestampWrites });
      pass.setPipeline(seedPipeline);
      pass.setBindGroup(0, toA, [0]);
      pass.dispatchWorkgroups(groups[0], groups[1]);
      pass.setPipeline(floodPipeline);
      let final = a;
      steps.forEach((_, index) => {
        pass.setBindGroup(0, final === a ? toB : toA, [(index + 1) * slot]);
        pass.dispatchWorkgroups(groups[0], groups[1]);
        final = final === a ? b : a;
      });
      pass.end();
      state.final = final;
      state.grid = gridRecord(lattice, 0);
      state.art = gpu.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer: segments } },
          { binding: 1, resource: { buffer: final.gpu } },
          { binding: 2, resource: { buffer: artUniform.gpu } },
        ],
      });
      floods++;
    },
    group(look, exactShape) {
      const flooded = exactShape ? undefined : state;
      const words = new ArrayBuffer(artBytes),
        f = new Float32Array(words),
        u = new Uint32Array(words);
      if (look && (exactShape || flooded)) {
        if (flooded) {
          new Uint8Array(words).set(new Uint8Array(flooded.grid));
        }
        f.set([look.spacing, 0, look.width, look.glow], 8);
        u[9] = look.count;
      }
      gpu.queue.writeBuffer(artUniform.gpu, 0, words);
      return look && flooded ? flooded.art : idle;
    },
    inspect() {
      return state && { seeds: state.final.gpu, cells: state.cells };
    },
    get stats() {
      return { floods };
    },
    dispose() {
      for (const resource of owned.splice(0)) {
        resource.destroy();
      }
      state = undefined;
    },
  };
}
