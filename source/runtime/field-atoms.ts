import { bind, createBindGroupLayout } from 'vgpu/core';

import atomsWgsl from '../fields/field-atoms.wgsl?raw';
import type { FieldRef } from '../model/field-output';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** A grid's particles to draw (`GridAdapter.atoms`); lengths in its cells. Borrowed until the grid's next advance. */
export type FieldAtoms = Readonly<{
  buffer: GPUBuffer;
  count: number;
  /** The grid's nodes per axis, whose first and last are the box's walls. */
  nodes: readonly [number, number];
  radius: number;
  /** How far the picture lags the state, in cells per unit of particle velocity. */
  behind: number;
  /** The kinetic energy of a middling atom where they show their own (`shown` colours them otherwise). */
  warmth?: number;
  /** World position to cells, as `gridCellTransform` gives it. */
  toCells: readonly number[];
}>;

export type DrawFieldAtoms = Readonly<{
  /** Draws into the open pass over the linear scene frame, where the view's group 0 is set, coloured by `shown`. */
  draw(pass: GPURenderPassEncoder, atoms: FieldAtoms, shown: FieldRef): void;
  dispose(): void;
}>;

/** Built on first use: `commonLayout` is the view's group 0, and `viewWgsl` the module the shader appends to. */
export async function createFieldAtoms(
  shared: WebGpuContext,
  commonLayout: GPUBindGroupLayout,
  viewWgsl: string,
): Promise<DrawFieldAtoms> {
  const gpu = shared.device.gpu,
    uniformBytes = 64;
  const layout = createBindGroupLayout(shared.device, {
    entries: [
      bind.uniform(0, 'vertex|fragment', { minBindingSize: uniformBytes }),
      bind.readonlyStorage(1, 'vertex', { minBindingSize: 32 }),
    ],
  });
  const module = shared.device.createShader(`${viewWgsl}\n${atomsWgsl}`).gpu;
  const pipeline = await gpu.createRenderPipelineAsync({
    layout: gpu.createPipelineLayout({ bindGroupLayouts: [commonLayout, layout] }),
    vertex: { module, entryPoint: 'field_atoms_vertex' },
    fragment: {
      module,
      entryPoint: 'field_atoms_fragment',
      targets: [
        {
          format: composeSceneFormat,
          blend: {
            color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            // Scene alpha is line emission, which atoms cover and do not add to.
            alpha: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        },
      ],
    },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
  });
  const params = shared.device.createBuffer({ size: uniformBytes, usage: ['uniform', 'copy_dst'] });
  let bound: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  return {
    draw(pass, atoms, shown) {
      const [a, b, c, d, e, f] = atoms.toCells,
        det = a * e - b * d,
        words = new ArrayBuffer(uniformBytes);
      new Float32Array(words, 0, 12).set([
        e / det,
        -b / det,
        (b * f - e * c) / det,
        0,
        -d / det,
        a / det,
        (d * c - a * f) / det,
        0,
        ...atoms.nodes,
        atoms.radius,
        atoms.behind,
      ]);
      new Uint32Array(words, 48, 2).set([
        atoms.count,
        atoms.warmth ? 2 : shown.output === 'amplitude' ? 0 : 1,
      ]);
      new Float32Array(words, 56, 1)[0] = atoms.warmth ?? 1;
      gpu.queue.writeBuffer(params.gpu, 0, words);
      if (bound?.buffer !== atoms.buffer) {
        bound = {
          buffer: atoms.buffer,
          group: gpu.createBindGroup({
            layout,
            entries: [
              { binding: 0, resource: { buffer: params.gpu } },
              { binding: 1, resource: { buffer: atoms.buffer } },
            ],
          }),
        };
      }
      pass.setPipeline(pipeline);
      pass.setBindGroup(1, bound.group);
      pass.draw(6, 1 + 2 * atoms.count);
    },
    dispose() {
      params.destroy();
    },
  };
}
