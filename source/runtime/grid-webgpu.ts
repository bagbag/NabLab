import { bind, createBindGroupLayout, type Buffer as VgpuBuffer } from 'vgpu/core';

import type { CompositionFrame } from '../composition';
import gridCommonWgsl from '../fields/grid-common.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import {
  gridBandCells,
  gridCellTransform,
  gridLattice,
  gridSolverRows,
  type GridDefinition,
  type GridEdges,
  type GridSolver,
} from '../model/grid-field';
import { stepFraction, takeFixedSteps } from './fixed-steps';
import { waveSolver } from './grid-solvers/wave';
import type { WebGpuContext } from './webgpu-context';

/** What the GPU needs of a solver; the document meaning is its row in `model/grid-field.ts`. */
export type GridSolverRecord = Readonly<{
  /**
   * Kernels composed after `fields/grid-common.wgsl`, with the bindings `grid-wave.wgsl` declares: one read-only
   * medium buffer per role from binding 4 on, then the status word (an atomic u32 the kernels OR on a runaway value).
   */
  wgsl: string;
  /**
   * f32 per node in each of the two state levels. The second level is the state one slice back, so a slice change
   * rescales its difference from the first (Refine, a time-step edit).
   */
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
  /** The grid's own continuous time: it advances only by the slices this adapter takes; frozen while halted. */
  readonly time: number;
  /** State nodes per axis, the open band included; `inspect`'s buffers hold this many. */
  readonly nodes: readonly [number, number];
  /** Open-band cells beyond each side of the extent. */
  readonly band: number;
  /** A value ran away (|x| ≥ 2^64): the grid takes no slices until Restart. */
  readonly halted: boolean;
  /** Whether `node` keeps this adapter's solver, so `update` can take it once `checkGridLimits` admits it. */
  fits(node: GridFieldObject): boolean;
  /**
   * New settings that `fits`. Grid time stays scene time plus one slice at the new slice. When the nodes move in the parent frame (a frame
   * move, Refine, Expand, a band change) the running state is resampled onto them, bilinear, with nodes outside the
   * old extent at rest; a new slice rescales the velocity. Only Restart restarts.
   */
  update(node: GridFieldObject): void;
  /**
   * Compiles the medium pass for these role libraries (`GridMedium.roles`) ahead of the `advance` that reads them, so
   * a compile failure refuses before anything is written. The last two calls' passes stay cached.
   */
  prepareMedium(roles: GridMedium['roles']): Promise<void>;
  /** Queued until the next `advance`, which applies them before its slices. */
  poke(pokes: readonly GridPoke[], world: CompositionFrame): void;
  /**
   * Rest state, nothing owed, grid time at scene time plus one slice (fx-9g3nm), the halt and status cleared; the clear
   * lands at `advance`.
   */
  restart(sceneTime: number): void;
  /**
   * Submits queued input, then the whole slices `seconds` of scene time owe, then the output pass, which writes the
   * published value at word `offset` of `outputs`. Before pokes or slices the medium pass evaluates each bound role
   * at every node (none bound without `medium`). Slices go out in submits of about 1e9 node-slices, so a large grid
   * at high Speed stays clear of GPU watchdogs. After them the status word is copied for a read nobody waits for;
   * a nonzero word halts the grid and calls `onHalt`. Returns how many slices it took.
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
  resampleBytes = 64,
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

// The resample pass: each new state node's position in the old state's cells, bilinear between the old nodes where
// it lies inside the old extent (up to half a cell past its end nodes, taps beyond them by the edge rule), rest
// elsewhere; the second level keeps the velocity at the new slice.
const resampleWgsl = /* wgsl */ `
fn grid_value(index: u32) -> f32 { return 0.0; }
fn grid_wall(index: u32) -> bool { return false; }
struct GridResample { source: GridShape, nodes: vec2u, pad0: vec2u, scale: vec2f, offset: vec2f, ratio: f32, }
@group(0) @binding(0) var<uniform> resample: GridResample;
@group(0) @binding(1) var<storage, read> oldCurrent: array<f32>;
@group(0) @binding(2) var<storage, read> oldPrevious: array<f32>;
@group(0) @binding(3) var<storage, read_write> newCurrent: array<f32>;
@group(0) @binding(4) var<storage, read_write> newPrevious: array<f32>;
@compute @workgroup_size(8, 8)
fn grid_resample(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= resample.nodes)) { return; }
  let index = id.y * resample.nodes.x + id.x;
  let x = resample.scale * vec2f(id.xy) + resample.offset;
  let band = f32(resample.source.band);
  let extent = vec2f(resample.source.nodes) - 2.0 * band;
  if (any(x - band < vec2f(-0.5)) || any(x - band > extent - 0.5)) {
    newCurrent[index] = 0.0;
    newPrevious[index] = 0.0;
    return;
  }
  let corner = floor(x);
  let t = x - corner;
  let p = vec2i(corner);
  var c = 0.0;
  var q = 0.0;
  for (var k = 0; k < 4; k++) {
    let tap = vec2i(k & 1, k >> 1u);
    let w = mix(1.0 - t.x, t.x, f32(tap.x)) * mix(1.0 - t.y, t.y, f32(tap.y));
    let at = grid_index(resample.source, p + tap);
    c += w * oldCurrent[at];
    q += w * oldPrevious[at];
  }
  newCurrent[index] = c;
  // c − ratio·(c − q): the backward difference at the new slice; exactly q at ratio 1.
  newPrevious[index] = mix(c, q, resample.ratio);
}`;

/**
 * How taps past the state's end nodes read, in the solver's shape and in `grid-sample`: wrap, else reflect. Open edges
 * reflect behind their band, and `grid-sample`, which reads only the extent, mirrors the last half cell.
 */
export function gridEdgeCode(edges: GridEdges): number {
  return edges === 'wrap' ? 1 : 0;
}

/** The state's node counts and where its node 0 sits in the parent frame's 1/size lattice. */
function stateLattice(node: GridFieldObject) {
  const lattice = gridLattice(node.grid, node.frame),
    band = gridBandCells(node.grid);
  return {
    band,
    nodes: [lattice.nx + 2 * band, lattice.ny + 2 * band] as const,
    origin: [lattice.i0 - band, lattice.j0 - band] as const,
    size: node.grid.size,
  };
}

/**
 * Throws when `node`'s state, its open band included, exceeds the device's storage or dispatch limits, so planning can
 * refuse an edit before the update writes anything.
 */
export function checkGridLimits(context: WebGpuContext, node: GridFieldObject): void {
  const limits = context.capabilities.limits,
    { nodes, band } = stateLattice(node);
  if (
    nodes[0] * nodes[1] * 4 * solverOf(node.grid.solver).components >
    Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize)
  ) {
    throw Error(
      `Grid '${node.id}' needs ${nodes[0]}×${nodes[1]} nodes${band ? ' with its open band' : ''}, more than the device holds; lower its size or extent${band ? ', or its band or drop width' : ''}`,
    );
  }
  if (Math.ceil(Math.max(...nodes) / 8) > limits.maxComputeWorkgroupsPerDimension) {
    throw Error(`Grid '${node.id}' exceeds the device's dispatch size`);
  }
}

/**
 * Creates the adapter and its state at rest, as Restart leaves it. Throws before allocating when the grid exceeds the
 * device's storage or dispatch limits, so a refused update writes nothing. `onHalt` is called once a status read finds
 * a runaway value, after the advance that copied it.
 */
export async function createGridAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
  sceneTime: number,
  onHalt?: () => void,
): Promise<GridAdapter> {
  checkGridLimits(context, node);
  const gpu = context.device.gpu,
    solver = solverOf(node.grid.solver),
    roles = gridSolverRows[node.grid.solver].roles,
    statusBinding = 4 + roles.length;
  let current = node,
    lattice = stateLattice(node);
  const layout = createBindGroupLayout(context.device, {
    entries: [
      bind.uniform(0, 'compute', { minBindingSize: paramBytes }),
      bind.storage(1, 'compute', { minBindingSize: 4 }),
      bind.storage(2, 'compute', { minBindingSize: 4 }),
      bind.uniform(3, 'compute', { minBindingSize: pokeBytes }),
      ...roles.map((_, k) => bind.readonlyStorage(4 + k, 'compute', { minBindingSize: 4 })),
      bind.storage(statusBinding, 'compute', { minBindingSize: 4 }),
    ],
  });
  const resampleLayout = createBindGroupLayout(context.device, {
    entries: [
      bind.uniform(0, 'compute', { minBindingSize: resampleBytes }),
      bind.readonlyStorage(1, 'compute', { minBindingSize: 4 }),
      bind.readonlyStorage(2, 'compute', { minBindingSize: 4 }),
      bind.storage(3, 'compute', { minBindingSize: 4 }),
      bind.storage(4, 'compute', { minBindingSize: 4 }),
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
  const [stepPipeline, pokePipeline, outputPipeline, resamplePipeline] = await Promise.all([
    ...[solver.entries.step, solver.entries.poke].map((entryPoint) =>
      gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
    ),
    gpu.createComputePipelineAsync({
      layout: outputPipelineLayout,
      compute: { module, entryPoint: solver.entries.output },
    }),
    gpu.createComputePipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [resampleLayout] }),
      compute: {
        module: context.device.createShader(`${gridCommonWgsl}\n${resampleWgsl}`).gpu,
        entryPoint: 'grid_resample',
      },
    }),
  ]);
  const owned: VgpuBuffer[] = [];
  const buffer = (size: number, usage: Parameters<typeof context.device.createBuffer>[0]['usage']) => {
    const result = context.device.createBuffer({ size, usage });
    owned.push(result);
    return result;
  };
  const retire = (items: readonly VgpuBuffer[]) => {
    items.forEach((item) => owned.splice(owned.indexOf(item), 1));
    context.deferCleanup(() => items.forEach((item) => item.destroy()));
  };
  const params = buffer(paramBytes, ['uniform', 'copy_dst']),
    pokeBuffer = buffer(pokeBytes, ['uniform', 'copy_dst']),
    outputUniform = buffer(outputBytes, ['uniform', 'copy_dst']),
    resampleUniform = buffer(resampleBytes, ['uniform', 'copy_dst']),
    status = buffer(4, ['storage', 'copy_src', 'copy_dst']),
    places = roles.map(() => buffer(placeBytes, ['uniform', 'copy_dst']));
  // GPUBufferUsage MAP_READ | COPY_DST, as numbers: the globals are not in this build's types.
  const staging = gpu.createBuffer({ size: 4, usage: 0x01 | 0x08 });
  // Everything sized by the state's nodes. New buffers are zero: the state starts at rest, and a zero medium is no
  // wall, index 1 and no loss.
  const allocate = (nodes: readonly [number, number]) => {
    const stateBytes = nodes[0] * nodes[1] * 4 * solver.components,
      state = [0, 1].map(() => buffer(stateBytes, ['storage', 'copy_dst', 'copy_src'])),
      medium = roles.map(() => buffer(nodes[0] * nodes[1] * 4, ['storage', 'copy_dst', 'copy_src']));
    return {
      nodes,
      groups: [Math.ceil(nodes[0] / 8), Math.ceil(nodes[1] / 8)] as const,
      slicesPerSubmit: Math.max(1, Math.floor(nodeSlicesPerSubmit / (nodes[0] * nodes[1]))),
      state,
      medium,
      // Group k reads state k as the current level and overwrites the other.
      bindGroups: [0, 1].map((k) =>
        gpu.createBindGroup({
          layout,
          entries: [
            { binding: 0, resource: { buffer: params.gpu } },
            { binding: 1, resource: { buffer: state[k].gpu } },
            { binding: 2, resource: { buffer: state[1 - k].gpu } },
            { binding: 3, resource: { buffer: pokeBuffer.gpu } },
            ...medium.map((item, role) => ({ binding: 4 + role, resource: { buffer: item.gpu } })),
            { binding: statusBinding, resource: { buffer: status.gpu } },
          ],
        }),
      ),
      zeroMedium: roles.map(() => true),
    };
  };
  let sized = allocate(lattice.nodes);
  const writeParams = () => {
    const bytes = new ArrayBuffer(paramBytes);
    new Uint32Array(bytes, 0, 4).set([...sized.nodes, gridEdgeCode(current.grid.edges), lattice.band]);
    new Float32Array(bytes, shapeBytes, 4).set(solver.pack(current.grid));
    gpu.queue.writeBuffer(params.gpu, 0, bytes);
  };
  writeParams();
  let slice = solver.slice(node.grid),
    time = sceneTime + slice,
    owed = 0,
    latest = 0,
    clear = false,
    disposed = false,
    halted = false,
    reading = false,
    // Restarts so far: a status read issued before the latest one must not halt the fresh state.
    restarts = 0;
  let pending: (readonly [number, number, number, number])[] = [];
  // The output pass's bind group, kept while the session's output buffer stays the same.
  let outputGroup: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  // Medium pass pipelines by their composed code and the field program's words they read.
  const mediumPipelines = new Map<string, Promise<GPUComputePipeline>>(),
    readyPipelines = new Map<string, GPUComputePipeline>();
  let preparedCodes: readonly string[] = [],
    fieldWords: VgpuBuffer | undefined,
    mediumGroups:
      | Readonly<{
          words: GPUBuffer;
          inputs: GPUBuffer;
          medium: readonly VgpuBuffer[];
          groups: readonly GPUBindGroup[];
        }>
      | undefined;
  const mediumCode = (library: string, role: number) => `${library}\n${mediumWgsl(solver.medium[role])}`;
  const runMedium = (encoder: GPUCommandEncoder, input: GridMedium | undefined) => {
    if (input && input.roles.length !== roles.length) {
      throw Error(`Grid '${node.id}' medium has ${input.roles.length} roles, not ${roles.length}`);
    }
    const bound = roles.map((_, k) => input?.roles[k]),
      { medium, zeroMedium, nodes, groups } = sized;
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
        retire([fieldWords]);
      }
      fieldWords = buffer(bytes, ['storage', 'copy_dst']);
    }
    gpu.queue.writeBuffer(fieldWords.gpu, 0, input.params);
    const inputs = input.inputs ?? fieldWords.gpu;
    if (
      mediumGroups?.words !== fieldWords.gpu ||
      mediumGroups.inputs !== inputs ||
      mediumGroups.medium !== medium
    ) {
      mediumGroups = {
        words: fieldWords.gpu,
        inputs,
        medium,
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
    // State node (i, j) to world: the inverse of the world-to-cell map pokes and `grid-sample` use, whose cells
    // start at the extent, `band` nodes in.
    const [a, b, c, d, e, f] = gridCellTransform(current, input.world),
      det = a * e - b * d,
      band = lattice.band;
    const place = new ArrayBuffer(placeBytes);
    new Uint32Array(place, 0, 2).set(nodes);
    new Float32Array(place, 16, 8).set([
      e / det,
      -b / det,
      (b * f - e * c) / det - (band * (e - b)) / det,
      0,
      -d / det,
      a / det,
      (d * c - a * f) / det - (band * (a - d)) / det,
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
  const fits = (next: GridFieldObject) => next.grid.solver === current.grid.solver;
  // Writes the running state onto `next`'s nodes, each at its own position in the parent frame, and the second level
  // at the new slice.
  const resample = (next: ReturnType<typeof stateLattice>, ratio: number) => {
    const old = sized;
    sized = allocate(next.nodes);
    const scale = lattice.size / next.size;
    const words = new ArrayBuffer(resampleBytes);
    new Uint32Array(words, 0, 6).set([
      ...old.nodes,
      gridEdgeCode(current.grid.edges),
      lattice.band,
      ...next.nodes,
    ]);
    new Float32Array(words, 32, 5).set([
      scale,
      scale,
      scale * next.origin[0] - lattice.origin[0],
      scale * next.origin[1] - lattice.origin[1],
      ratio,
    ]);
    gpu.queue.writeBuffer(resampleUniform.gpu, 0, words);
    const encoder = gpu.createCommandEncoder(),
      pass = encoder.beginComputePass();
    pass.setPipeline(resamplePipeline);
    pass.setBindGroup(
      0,
      gpu.createBindGroup({
        layout: resampleLayout,
        entries: [
          { binding: 0, resource: { buffer: resampleUniform.gpu } },
          { binding: 1, resource: { buffer: old.state[latest].gpu } },
          { binding: 2, resource: { buffer: old.state[1 - latest].gpu } },
          { binding: 3, resource: { buffer: sized.state[0].gpu } },
          { binding: 4, resource: { buffer: sized.state[1].gpu } },
        ],
      }),
    );
    pass.dispatchWorkgroups(sized.groups[0], sized.groups[1]);
    pass.end();
    context.submit(encoder);
    latest = 0;
    retire([...old.state, ...old.medium]);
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
    get nodes() {
      return sized.nodes;
    },
    get band() {
      return lattice.band;
    },
    get halted() {
      return halted;
    },
    fits,
    update(next) {
      alive();
      if (next === current) {
        return;
      }
      if (!fits(next)) {
        throw Error(`Grid '${node.id}' changed its solver`);
      }
      const nextSlice = solver.slice(next.grid),
        nextLattice = stateLattice(next);
      if (
        nextSlice !== slice ||
        nextLattice.size !== lattice.size ||
        nextLattice.band !== lattice.band ||
        nextLattice.nodes.some((count, axis) => count !== sized.nodes[axis]) ||
        nextLattice.origin.some((index, axis) => index !== lattice.origin[axis])
      ) {
        resample(nextLattice, nextSlice / slice);
      }
      // Grid time leads scene time by slice·(1 − owed); keep that lead at one new slice (fx-9g3nm). Owed may go
      // below 0 (down to 1 − slice/nextSlice), and then no slices are taken until scene time catches up.
      owed = (owed * slice + nextSlice - slice) / nextSlice;
      slice = nextSlice;
      current = next;
      lattice = nextLattice;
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
      const [a, b, c, d, e, f] = gridCellTransform(current, world),
        band = lattice.band;
      for (const item of pokes) {
        const cell = { x: a * item.x + b * item.y + c + band, y: d * item.x + e * item.y + f + band };
        pending.push(solver.poke(current.grid, cell, item.amplitude));
      }
    },
    restart(at) {
      alive();
      clear = true;
      halted = false;
      restarts++;
      pending = [];
      owed = 0;
      time = at + slice;
    },
    advance(seconds, outputs, offset, input) {
      alive();
      const { state, groups, bindGroups, slicesPerSubmit } = sized;
      let encoder = gpu.createCommandEncoder();
      if (clear) {
        state.forEach((item) => encoder.clearBuffer(item.gpu));
        encoder.clearBuffer(status.gpu);
        clear = false;
      }
      // A halted grid freezes: no slices, nothing owed, grid time stopped.
      owed = halted ? 0 : owed + seconds / slice;
      const slices = Math.max(0, takeFixedSteps(owed)),
        poked = pending.length > 0;
      owed -= slices;
      if (poked || slices) {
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
      // grid time (fx-obwle). A slice change can leave owed outside 0..1 until the next advance.
      const words = new ArrayBuffer(outputBytes);
      new Uint32Array(words, 0, 1)[0] = offset;
      new Float32Array(words, 4, 1)[0] = stepFraction(owed);
      gpu.queue.writeBuffer(outputUniform.gpu, 0, words);
      const pass = encoder.beginComputePass();
      pass.setPipeline(outputPipeline);
      pass.setBindGroup(0, bindGroups[latest]);
      pass.setBindGroup(1, outputGroup.group);
      pass.dispatchWorkgroups(groups[0], groups[1]);
      pass.end();
      const check = (poked || slices > 0) && !reading && !halted;
      if (check) {
        encoder.copyBufferToBuffer(status.gpu, 0, staging, 0, 4);
      }
      context.submit(encoder);
      if (check) {
        reading = true;
        const issued = restarts;
        staging.mapAsync(0x01).then(
          () => {
            reading = false;
            if (disposed) {
              return;
            }
            const word = new Uint32Array(staging.getMappedRange())[0];
            staging.unmap();
            if (word !== 0 && issued === restarts && !halted) {
              halted = true;
              onHalt?.();
            }
          },
          // Disposal destroys the staging buffer under a pending read.
          () => (reading = false),
        );
      }
      return slices;
    },
    inspect() {
      alive();
      return {
        current: sized.state[latest].gpu,
        previous: sized.state[1 - latest].gpu,
        medium: sized.medium.map((item) => item.gpu),
      };
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      const retired = owned.splice(0);
      context.deferCleanup(() => {
        retired.forEach((item) => item.destroy());
        staging.destroy();
      });
    },
  };
}
