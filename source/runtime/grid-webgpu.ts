import { bind, createBindGroupLayout, type Buffer as VgpuBuffer } from 'vgpu/core';

import type { CompositionFrame } from '../composition';
import gridCommonWgsl from '../fields/grid-common.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import {
  gridCellTransform,
  gridLattice,
  gridSolverRows,
  type GridDefinition,
  type GridEdges,
  type GridSolver,
} from '../model/grid-field';
import { takeFixedSteps } from './fixed-steps';
import { waveSolver } from './grid-solvers/wave';
import type { WebGpuContext } from './webgpu-context';

/** What the GPU needs of a solver; the document meaning is its row in `model/grid-field.ts`. */
export type GridSolverRecord = Readonly<{
  /**
   * Kernels composed after `fields/grid-common.wgsl`, with the bindings `grid-wave.wgsl` declares: one read-only
   * medium buffer per role from binding 4 on.
   */
  wgsl: string;
  /** f32 per node in each of the two state levels. */
  components: number;
  /** Scene seconds per slice, from authored values only (fx-yino). */
  slice(definition: GridDefinition): number;
  /** Four floats of solver parameters after the shape. */
  pack(definition: GridDefinition): Float32Array;
  /**
   * Per role of the solver's row, in order: a WGSL f32 expression of the input value `v` and the role's mapping
   * values `m` (a vec4f in the row's order), which the medium pass writes where the input has a value; 0 elsewhere
   * and for an unbound role, so 0 must mean no effect.
   */
  medium: readonly string[];
  /** `output` writes the published value, the two levels blended by the leftover slice fraction. */
  entries: Readonly<{ step: string; poke: string; output: string }>;
  /** One poke item for the poke entry, from its centre in cells. */
  poke(
    definition: GridDefinition,
    cell: Readonly<{ x: number; y: number }>,
    amplitude: number,
  ): readonly [number, number, number, number];
}>;

function solverOf(solver: GridSolver): GridSolverRecord {
  switch (solver) {
    case 'wave':
      return waveSolver;
  }
}

/** f32 per node of the published value in `gridOutputs`, the one storage binding every field reader shares. */
export function gridOutputWords(node: GridFieldObject): number {
  const lattice = gridLattice(node.grid, node.frame);
  return lattice.nx * lattice.ny;
}

/** A drop at a world position; its meaning (shape, width) is the solver's poke entry. */
export type GridPoke = Readonly<{ x: number; y: number; amplitude: number }>;

/** What the medium pass reads in one advance. */
export type GridMedium = Readonly<{
  /**
   * Per role of the solver's row, in order: the bound entry's library from `prepareFieldWgsl` (defining
   * `fp_bound(world)`), or undefined where the role is unbound or its object disabled.
   */
  roles: readonly (string | undefined)[];
  /** The field program's parameter words, which the libraries read as `fieldParams`. */
  params: Uint32Array;
  /** The resident inputs the libraries read as `fieldInputs`; undefined when the program has none. */
  inputs: GPUBuffer | undefined;
  /** The grid's world frame now, which places its nodes. */
  world: CompositionFrame;
}>;

export type GridAdapter = {
  readonly id: string;
  readonly definition: GridDefinition;
  /** Scene seconds per slice. */
  readonly slice: number;
  /** The grid's own continuous time: it advances only by the slices this adapter takes. */
  readonly time: number;
  readonly nodes: readonly [number, number];
  /** Whether `node` keeps this adapter's solver, spacing and node counts, so `update` can take it. */
  fits(node: GridFieldObject): boolean;
  /** New settings that `fits`; owed time carries over in seconds. */
  update(node: GridFieldObject): void;
  /**
   * Compiles the medium pass for these role libraries (`GridMedium.roles`) ahead of the `advance` that reads them, so
   * a compile failure refuses before anything is written. The last two calls' passes stay cached.
   */
  prepareMedium(roles: GridMedium['roles']): Promise<void>;
  /** Queued until the next `advance`, which applies them before its slices. */
  poke(pokes: readonly GridPoke[], world: CompositionFrame): void;
  /** Rest state, nothing owed, grid time at scene time plus one slice (fx-9g3nm); the clear lands at `advance`. */
  restart(sceneTime: number): void;
  /**
   * Submits queued input, then the whole slices `seconds` of scene time owe, then the output pass, which writes the
   * published value at word `offset` of `outputs`. Before pokes or slices the medium pass evaluates each bound role
   * at every node (none bound without `medium`). Slices go out in submits of about 1e9 node-slices, so a large grid
   * at high Speed stays clear of GPU watchdogs. Returns how many slices it took.
   */
  advance(seconds: number, outputs: GPUBuffer, offset: number, medium?: GridMedium): number;
  /**
   * Borrowed until the next `advance`: the latest state, the one before it and each role's mapped medium. A role's
   * medium is cleared when its binding goes away, so a write to an unbound role's buffer stays until one binds it.
   */
  inspect(): Readonly<{ current: GPUBuffer; previous: GPUBuffer; medium: readonly GPUBuffer[] }>;
  dispose(): void;
};

const shapeBytes = 16,
  paramBytes = shapeBytes + 16,
  maxPokes = 64,
  pokeBytes = 16 + maxPokes * 16,
  outputBytes = 16,
  placeBytes = 64,
  nodeSlicesPerSubmit = 1e9;

// The medium pass composed after a bound entry's library: the node's world position through the inverse of
// `gridCellTransform`, the entry's value there, the role's mapping.
const mediumWgsl = (map: string) => /* wgsl */ `
@group(0) @binding(0) var<storage,read> fieldParams: FpWords;
@group(0) @binding(1) var<storage,read> fieldInputs: FpWords;
struct GridPlace { nodes: vec2u, pad0: u32, pad1: u32, x: vec4f, y: vec4f, m: vec4f, }
@group(0) @binding(2) var<uniform> place: GridPlace;
@group(0) @binding(3) var<storage,read_write> medium: array<f32>;
@compute @workgroup_size(8, 8)
fn grid_medium(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= place.nodes)) { return; }
  let cell = vec3f(vec2f(id.xy), 1.0);
  let input = fp_bound(vec2f(dot(place.x.xyz, cell), dot(place.y.xyz, cell)));
  let v = input.components.x;
  let m = place.m;
  medium[id.y * place.nodes.x + id.x] = select(0.0, ${map}, input.valid != 0u);
}`;

export function gridEdgeCode(edges: GridEdges): number {
  if (edges === 'open') {
    throw Error('Open grid edges are not built yet');
  }
  return edges === 'wrap' ? 1 : 0;
}

/**
 * Creates the adapter and its state at rest, as Restart leaves it. Throws before allocating when the grid exceeds the
 * device's storage or dispatch limits, so a refused update writes nothing.
 */
export async function createGridAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
  sceneTime: number,
): Promise<GridAdapter> {
  const gpu = context.device.gpu,
    limits = context.capabilities.limits,
    solver = solverOf(node.grid.solver),
    roles = gridSolverRows[node.grid.solver].roles;
  let current = node;
  const lattice = gridLattice(node.grid, node.frame),
    nodes = [lattice.nx, lattice.ny] as const,
    stateBytes = nodes[0] * nodes[1] * 4 * solver.components,
    mediumBytes = nodes[0] * nodes[1] * 4;
  if (stateBytes > Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize)) {
    throw Error(
      `Grid '${node.id}' needs ${nodes[0]}×${nodes[1]} nodes, more than the device holds; lower its size or extent`,
    );
  }
  const groups = [Math.ceil(nodes[0] / 8), Math.ceil(nodes[1] / 8)] as const,
    slicesPerSubmit = Math.max(1, Math.floor(nodeSlicesPerSubmit / (nodes[0] * nodes[1])));
  if (Math.max(...groups) > limits.maxComputeWorkgroupsPerDimension) {
    throw Error(`Grid '${node.id}' exceeds the device's dispatch size`);
  }
  const layout = createBindGroupLayout(context.device, {
    entries: [
      bind.uniform(0, 'compute', { minBindingSize: paramBytes }),
      bind.storage(1, 'compute', { minBindingSize: 4 }),
      bind.storage(2, 'compute', { minBindingSize: 4 }),
      bind.uniform(3, 'compute', { minBindingSize: pokeBytes }),
      ...roles.map((_, k) => bind.readonlyStorage(4 + k, 'compute', { minBindingSize: 4 })),
    ],
  });
  const outputLayout = createBindGroupLayout(context.device, {
    entries: [
      bind.uniform(0, 'compute', { minBindingSize: outputBytes }),
      bind.storage(1, 'compute', { minBindingSize: 4 }),
    ],
  });
  const mediumLayout = createBindGroupLayout(context.device, {
    entries: [
      bind.readonlyStorage(0, 'compute', { minBindingSize: 4 }),
      bind.readonlyStorage(1, 'compute', { minBindingSize: 4 }),
      bind.uniform(2, 'compute', { minBindingSize: placeBytes }),
      bind.storage(3, 'compute', { minBindingSize: 4 }),
    ],
  });
  const module = context.device.createShader(`${gridCommonWgsl}\n${solver.wgsl}`).gpu,
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    outputPipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout, outputLayout] }),
    mediumPipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [mediumLayout] });
  const [stepPipeline, pokePipeline, outputPipeline] = await Promise.all([
    ...[solver.entries.step, solver.entries.poke].map((entryPoint) =>
      gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
    ),
    gpu.createComputePipelineAsync({
      layout: outputPipelineLayout,
      compute: { module, entryPoint: solver.entries.output },
    }),
  ]);
  const owned: VgpuBuffer[] = [];
  const buffer = (size: number, usage: Parameters<typeof context.device.createBuffer>[0]['usage']) => {
    const result = context.device.createBuffer({ size, usage });
    owned.push(result);
    return result;
  };
  const params = buffer(paramBytes, ['uniform', 'copy_dst']),
    pokeBuffer = buffer(pokeBytes, ['uniform', 'copy_dst']),
    outputUniform = buffer(outputBytes, ['uniform', 'copy_dst']),
    // New buffers are zero: the state starts at rest, and a zero medium is no wall, index 1 and no loss.
    state = [0, 1].map(() => buffer(stateBytes, ['storage', 'copy_dst', 'copy_src'])),
    medium = roles.map(() => buffer(mediumBytes, ['storage', 'copy_dst', 'copy_src'])),
    places = roles.map(() => buffer(placeBytes, ['uniform', 'copy_dst'])),
    // Group k reads state k as the current level and overwrites the other.
    bindGroups = [0, 1].map((k) =>
      gpu.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer: params.gpu } },
          { binding: 1, resource: { buffer: state[k].gpu } },
          { binding: 2, resource: { buffer: state[1 - k].gpu } },
          { binding: 3, resource: { buffer: pokeBuffer.gpu } },
          ...medium.map((item, role) => ({ binding: 4 + role, resource: { buffer: item.gpu } })),
        ],
      }),
    );
  const writeParams = () => {
    const bytes = new ArrayBuffer(paramBytes);
    new Uint32Array(bytes, 0, 3).set([nodes[0], nodes[1], gridEdgeCode(current.grid.edges)]);
    new Float32Array(bytes, shapeBytes, 4).set(solver.pack(current.grid));
    gpu.queue.writeBuffer(params.gpu, 0, bytes);
  };
  writeParams();
  let slice = solver.slice(node.grid),
    time = sceneTime + slice,
    owed = 0,
    latest = 0,
    clear = false,
    disposed = false;
  let pending: (readonly [number, number, number, number])[] = [];
  // The output pass's bind group, kept while the session's output buffer stays the same.
  let outputGroup: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  // Medium pass pipelines by their composed code, the field program's words they read, and per role whether its
  // buffer already holds zero.
  const mediumPipelines = new Map<string, Promise<GPUComputePipeline>>(),
    readyPipelines = new Map<string, GPUComputePipeline>(),
    zeroMedium = roles.map(() => true);
  let preparedCodes: readonly string[] = [],
    fieldWords: VgpuBuffer | undefined,
    mediumGroups:
      | Readonly<{ words: GPUBuffer; inputs: GPUBuffer; groups: readonly GPUBindGroup[] }>
      | undefined;
  const mediumCode = (library: string, role: number) => `${library}\n${mediumWgsl(solver.medium[role])}`;
  const runMedium = (encoder: GPUCommandEncoder, input: GridMedium | undefined) => {
    if (input && input.roles.length !== roles.length) {
      throw Error(`Grid '${node.id}' medium has ${input.roles.length} roles, not ${roles.length}`);
    }
    const bound = roles.map((_, k) => input?.roles[k]);
    roles.forEach((_, k) => {
      if (bound[k] === undefined && !zeroMedium[k]) {
        encoder.clearBuffer(medium[k].gpu);
        zeroMedium[k] = true;
      }
    });
    if (!input || bound.every((library) => library === undefined)) {
      return;
    }
    const bytes = Math.max(4, input.params.byteLength);
    if (!fieldWords || fieldWords.options.size < bytes) {
      if (fieldWords) {
        const retired = fieldWords;
        owned.splice(owned.indexOf(retired), 1);
        context.deferCleanup(() => retired.destroy());
      }
      fieldWords = buffer(bytes, ['storage', 'copy_dst']);
    }
    gpu.queue.writeBuffer(fieldWords.gpu, 0, input.params);
    const inputs = input.inputs ?? fieldWords.gpu;
    if (mediumGroups?.words !== fieldWords.gpu || mediumGroups.inputs !== inputs) {
      mediumGroups = {
        words: fieldWords.gpu,
        inputs,
        groups: roles.map((_, k) =>
          gpu.createBindGroup({
            layout: mediumLayout,
            entries: [
              { binding: 0, resource: { buffer: fieldWords!.gpu } },
              { binding: 1, resource: { buffer: inputs } },
              { binding: 2, resource: { buffer: places[k].gpu } },
              { binding: 3, resource: { buffer: medium[k].gpu } },
            ],
          }),
        ),
      };
    }
    // Node (i, j) to world: the inverse of the world-to-cell map pokes and `grid-sample` use.
    const [a, b, c, d, e, f] = gridCellTransform(current, input.world),
      det = a * e - b * d;
    const place = new ArrayBuffer(placeBytes);
    new Uint32Array(place, 0, 2).set(nodes);
    new Float32Array(place, 16, 8).set([
      e / det,
      -b / det,
      (b * f - e * c) / det,
      0,
      -d / det,
      a / det,
      (d * c - a * f) / det,
      0,
    ]);
    const pass = encoder.beginComputePass();
    roles.forEach((role, k) => {
      const library = bound[k];
      if (library === undefined) {
        return;
      }
      const pipeline = readyPipelines.get(mediumCode(library, k));
      if (!pipeline) {
        throw Error(`Grid '${node.id}' medium pass for ${role.key} was not prepared`);
      }
      const mapping = current.grid.inputs[role.key]?.mapping ?? {};
      new Float32Array(place, 48, 4).set(
        role.mapping.slice(0, 4).map((setting) => mapping[setting.key] ?? 0),
      );
      gpu.queue.writeBuffer(places[k].gpu, 0, place);
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, mediumGroups!.groups[k]);
      pass.dispatchWorkgroups(groups[0], groups[1]);
      zeroMedium[k] = false;
    });
    pass.end();
  };
  const fits = (next: GridFieldObject) => {
    const nextLattice = gridLattice(next.grid, next.frame);
    // The same node count at another spacing would stretch the waves in the world.
    return (
      next.grid.solver === current.grid.solver &&
      next.grid.size === current.grid.size &&
      nextLattice.nx === nodes[0] &&
      nextLattice.ny === nodes[1]
    );
  };
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' adapter is disposed`);
    }
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    get slice() {
      return slice;
    },
    get time() {
      return time;
    },
    nodes,
    fits,
    update(next) {
      alive();
      if (next === current) {
        return;
      }
      if (!fits(next)) {
        throw Error(`Grid '${node.id}' changed its solver, spacing or node counts`);
      }
      const nextSlice = solver.slice(next.grid);
      owed *= slice / nextSlice;
      slice = nextSlice;
      current = next;
      writeParams();
    },
    async prepareMedium(libraries) {
      alive();
      const codes = libraries.flatMap((library, k) =>
        library === undefined ? [] : [mediumCode(library, k)],
      );
      for (const code of codes) {
        if (!mediumPipelines.has(code)) {
          const shader = context.device.createShader(code).gpu;
          mediumPipelines.set(
            code,
            gpu
              .createComputePipelineAsync({
                layout: mediumPipelineLayout,
                compute: { module: shader, entryPoint: 'grid_medium' },
              })
              .then((pipeline) => {
                readyPipelines.set(code, pipeline);
                return pipeline;
              }),
          );
        }
      }
      const kept = new Set([...preparedCodes, ...codes]);
      preparedCodes = codes;
      for (const code of mediumPipelines.keys()) {
        if (!kept.has(code)) {
          mediumPipelines.delete(code);
          readyPipelines.delete(code);
        }
      }
      try {
        await Promise.all(codes.map((code) => mediumPipelines.get(code)));
      } catch (error) {
        codes.forEach((code) => mediumPipelines.delete(code));
        throw error;
      }
    },
    poke(pokes, world) {
      alive();
      if (pending.length + pokes.length > maxPokes) {
        throw Error(`A grid takes at most ${maxPokes} pokes a frame`);
      }
      const [a, b, c, d, e, f] = gridCellTransform(current, world);
      for (const item of pokes) {
        const cell = { x: a * item.x + b * item.y + c, y: d * item.x + e * item.y + f };
        pending.push(solver.poke(current.grid, cell, item.amplitude));
      }
    },
    restart(at) {
      alive();
      clear = true;
      pending = [];
      owed = 0;
      time = at + slice;
    },
    advance(seconds, outputs, offset, input) {
      alive();
      let encoder = gpu.createCommandEncoder();
      if (clear) {
        state.forEach((item) => encoder.clearBuffer(item.gpu));
        clear = false;
      }
      owed += seconds / slice;
      const slices = takeFixedSteps(owed);
      owed -= slices;
      if (pending.length || slices) {
        runMedium(encoder, input);
      }
      if (pending.length) {
        const words = new ArrayBuffer(pokeBytes);
        new Uint32Array(words, 0, 1)[0] = pending.length;
        new Float32Array(words, 16).set(pending.flat());
        gpu.queue.writeBuffer(pokeBuffer.gpu, 0, words);
        pending = [];
        const pass = encoder.beginComputePass();
        pass.setPipeline(pokePipeline);
        pass.setBindGroup(0, bindGroups[latest]);
        pass.dispatchWorkgroups(groups[0], groups[1]);
        pass.end();
      }
      for (let done = 0; done < slices;) {
        if (done > 0) {
          context.submit(encoder);
          encoder = gpu.createCommandEncoder();
        }
        const pass = encoder.beginComputePass(),
          end = Math.min(slices, done + slicesPerSubmit);
        pass.setPipeline(stepPipeline);
        for (; done < end; done++) {
          pass.setBindGroup(0, bindGroups[latest]);
          pass.dispatchWorkgroups(groups[0], groups[1]);
          latest = 1 - latest;
        }
        pass.end();
      }
      time += slices * slice;
      if (outputGroup?.buffer !== outputs) {
        outputGroup = {
          buffer: outputs,
          group: gpu.createBindGroup({
            layout: outputLayout,
            entries: [
              { binding: 0, resource: { buffer: outputUniform.gpu } },
              { binding: 1, resource: { buffer: outputs } },
            ],
          }),
        };
      }
      // The leftover owed fraction places scene time between the two levels: the output runs one slice behind
      // grid time (fx-obwle). A time-step edit can leave more than a slice owed until the next advance takes it.
      const words = new ArrayBuffer(outputBytes);
      new Uint32Array(words, 0, 1)[0] = offset;
      new Float32Array(words, 4, 1)[0] = Math.min(owed, 1);
      gpu.queue.writeBuffer(outputUniform.gpu, 0, words);
      const pass = encoder.beginComputePass();
      pass.setPipeline(outputPipeline);
      pass.setBindGroup(0, bindGroups[latest]);
      pass.setBindGroup(1, outputGroup.group);
      pass.dispatchWorkgroups(groups[0], groups[1]);
      pass.end();
      context.submit(encoder);
      return slices;
    },
    inspect() {
      alive();
      return {
        current: state[latest].gpu,
        previous: state[1 - latest].gpu,
        medium: medium.map((item) => item.gpu),
      };
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      const retired = owned.splice(0);
      context.deferCleanup(() => retired.forEach((item) => item.destroy()));
    },
  };
}
