import glassWgsl from '../fields/glass.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import {
  coolingSpots,
  glass,
  glassBlow,
  glassPane,
  glassView,
  paneCells,
  soundness,
} from '../model/glass-pane';
import { createGlassListener, glassListener, glassStrips } from '../model/glass-sound';
import { gridLattice } from '../model/grid-field';
import type { SceneSounding } from '../model/scene-hearing';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** What draws a pane (runtime/field-glass.ts). Borrowed until the grid's next advance. */
export type GlassPicture = Readonly<{
  places: GPUBuffer;
  sides: GPUBuffer;
  joints: GPUBuffer;
  cells: GPUBuffer;
  bonds: GPUBuffer;
  stress: GPUBuffer;
  /** How many sides the cells have in all. */
  count: number;
  sounds: readonly SceneSounding[];
  /** The last blow in millimetres, when it fell on the pane's clock, and the microseconds since. */
  blow: Readonly<{ x: number; y: number; start: number; since: number }> | undefined;
}>;

/** Microseconds a step, with cells of 0.34 mm; at 0.018 the smallest ones fly apart. */
export const glassStep = 0.007;
const slotsPerSubmit = 128,
  slotStride = 256,
  /** Microseconds in which the pane comes to rest before the clock starts. */
  settles = 12,
  /** A frame never owes more: a slow machine shows a slower crack, not another one. */
  mostSteps = slotsPerSubmit,
  /** The parabola's weight over the round spot a blow lands on. */
  spot = (Math.PI * glassBlow.radius ** 2) / 2,
  constants = Object.entries({
    ...glass,
    blow: glassBlow.radius,
    wide: glassPane.wide,
    strips: glassStrips,
  })
    .map(([name, value]) => `const ${name.toUpperCase()} = ${value.toFixed(5)};`)
    .join('\n'),
  kernels = ['joints', 'cells', 'stress', 'publish'] as const,
  /** Scene seconds between two looks at how much has torn. */
  lookSeconds = 0.05;

async function buildGlassKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
    entry = (
      binding: number,
      type: GPUBufferBindingType,
      rest: GPUBufferBindingLayout = {},
    ): GPUBindGroupLayoutEntry => ({ binding, visibility: 4, buffer: { type, ...rest } }),
    layout = gpu.createBindGroupLayout({
      entries: [
        entry(0, 'uniform'),
        entry(1, 'uniform', { hasDynamicOffset: true, minBindingSize: 16 }),
        ...[2, 3, 4, 8].map((k) => entry(k, 'read-only-storage')),
        ...[5, 6, 7].map((k) => entry(k, 'storage')),
      ],
    }),
    outputLayout = gpu.createBindGroupLayout({ entries: [entry(0, 'storage')] }),
    // It has a layout of its own: the others are at the limit of what a pass can hold.
    tornLayout = gpu.createBindGroupLayout({
      entries: [entry(0, 'uniform'), entry(4, 'read-only-storage'), entry(6, 'storage'), entry(9, 'storage')],
    }),
    { gpu: module } = context.device.createShader(`${constants}\n${glassWgsl}`),
    shared = gpu.createPipelineLayout({ bindGroupLayouts: [layout, outputLayout] }),
    torn = gpu.createComputePipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [tornLayout] }),
      compute: { module, entryPoint: 'glass_torn' },
    }),
    [joints, cells, stress, publish] = await Promise.all(
      kernels.map((name) =>
        gpu.createComputePipelineAsync({ layout: shared, compute: { module, entryPoint: `glass_${name}` } }),
      ),
    );
  return { layout, outputLayout, tornLayout, torn: await torn, joints, cells, stress, publish };
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildGlassKernels> }
>();
/** The pane's pipelines, built once a context. */
export function glassKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildGlassKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

/** What never changes: the cells where they were cut, their sides and their joints. */
function packPane() {
  const { count, x, y, area, first, sides, joints } = paneCells(),
    places = new ArrayBuffer(16 * (count + 1)),
    placeWords = new Uint32Array(places),
    corners = new ArrayBuffer(16 * sides.length),
    cornerWords = new Int32Array(corners),
    links = new ArrayBuffer(40 * joints.length),
    linkWords = new Uint32Array(links);
  for (let i = 0; i <= count; i++) {
    if (i < count) {
      new Float32Array(places, 16 * i).set([x[i], y[i], area[i]]);
    }
    placeWords[4 * i + 3] = first[i];
    for (let s = first[i]; s < (first[i + 1] ?? 0); s++) {
      new Float32Array(corners, 16 * s).set([sides[s].x, sides[s].y]);
      cornerWords.set([sides[s].joint, i], 4 * s + 2);
    }
  }
  joints.forEach(({ a, b, ends: [x1, y1, x2, y2] }, k) => {
    const middle = [(x1 + x2) / 2, (y1 + y2) / 2] as const,
      dx = x[b] - x[a],
      dy = y[b] - y[a],
      long = Math.hypot(dx, dy);
    linkWords.set([a, b], 10 * k);
    new Float32Array(links, 40 * k).set(
      [
        ...middle,
        dx / long,
        dy / long,
        long,
        Math.hypot(x2 - x1, y2 - y1),
        soundness(k),
        coolingSpots(...middle),
      ],
      2,
    );
  });
  return { count, sides: sides.length, joints: joints.length, places, corners, links };
}

/** Per node of the grid the cell nearest to it, or -1 beside the pane. */
function nearestCells(nx: number, ny: number) {
  const { count, x, y } = paneCells(),
    owners = new Int32Array(nx * ny).fill(-1),
    far = new Float32Array(nx * ny).fill(Infinity),
    step = glassView.width / nx,
    reach = Math.ceil(0.4 / step);
  for (let i = 0; i < count; i++) {
    const c = Math.floor((x[i] + glassView.width / 2) / step),
      r = Math.floor((glassView.height / 2 - y[i]) / step);
    for (let j = Math.max(0, r - reach); j <= Math.min(ny - 1, r + reach); j++) {
      for (let k = Math.max(0, c - reach); k <= Math.min(nx - 1, c + reach); k++) {
        const away = Math.hypot(
          (k + 0.5) * step - glassView.width / 2 - x[i],
          glassView.height / 2 - (j + 0.5) * step - y[i],
        );
        if (away < 0.4 && away < far[j * nx + k]) {
          far[j * nx + k] = away;
          owners[j * nx + k] = i;
        }
      }
    }
  }
  return owners;
}

/**
 * A pane of glass as a grid: its cells run in passes of their own, and the grid's nodes publish the stress. It keeps a
 * clock of its own in microseconds, which stands still until a blow and runs `pace` of them a scene second.
 */
export async function createGlassAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  const { gpu } = context.device,
    set = await glassKernelsOf(context).kernels,
    pane = packPane(),
    owned: GPUBuffer[] = [];
  let current = node,
    disposed = false,
    time = 0,
    since = 0,
    owed = 0,
    /** The kind of glass that has come to rest in `atRest`. */
    rested: number | undefined,
    rewinding = true,
    blow: Readonly<{ x: number; y: number; start: number; strength: number }> | undefined,
    looked = -Infinity,
    looking = false,
    /** Panes so far: what was read of an old one says nothing about the next. */
    panes = 0,
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  const listen = createGlassListener(glassListener);
  const buffer = (size: number, usage: number, data?: ArrayBuffer | Int32Array<ArrayBuffer>) => {
      const made = gpu.createBuffer({ size, usage: usage | 0x08 });
      owned.push(made);
      if (data) {
        gpu.queue.writeBuffer(made, 0, data);
      }
      return made;
    },
    nodes = (): readonly [number, number] => {
      const { nx, ny } = gridLattice(current.grid, current.frame);
      return [nx, ny];
    },
    [nx, ny] = nodes(),
    cellBytes = 64 * pane.count,
    // GPUBufferUsage: 0x80 storage, 0x40 uniform, 0x04 copy source.
    params = buffer(48, 0x40),
    slots = buffer(slotStride * slotsPerSubmit, 0x40),
    places = buffer(pane.places.byteLength, 0x80, pane.places),
    sides = buffer(pane.corners.byteLength, 0x80, pane.corners),
    joints = buffer(pane.links.byteLength, 0x80, pane.links),
    cells = buffer(cellBytes, 0x84),
    atRest = buffer(cellBytes, 0x04),
    bonds = buffer(48 * pane.joints, 0x84),
    stress = buffer(16 * pane.count, 0x80),
    torn = buffer(4 * glassStrips, 0x84),
    tornGroup = gpu.createBindGroup({
      layout: set.tornLayout,
      entries: (
        [
          [0, params],
          [4, joints],
          [6, bonds],
          [9, torn],
        ] as const
      ).map(([binding, item]) => ({
        binding,
        resource: { buffer: item },
      })),
    }),
    group = gpu.createBindGroup({
      layout: set.layout,
      entries: [
        { binding: 0, resource: { buffer: params } },
        { binding: 1, resource: { buffer: slots, size: 16 } },
        ...[places, sides, joints, cells, bonds, stress, buffer(4 * nx * ny, 0x80, nearestCells(nx, ny))].map(
          (item, k) => ({ binding: k + 2, resource: { buffer: item } }),
        ),
      ],
    });
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const write = (settling: boolean, offset = 0) => {
    const bytes = new ArrayBuffer(48),
      f = new Float32Array(bytes),
      words = new Uint32Array(bytes);
    f.set([glassStep, current.grid.params.toughened * glass.tension, settling ? 1 : 0]);
    words.set([pane.count, pane.joints, offset, ...nodes()], 3);
    f.set([blow?.x ?? 0, blow?.y ?? 0], 8);
    gpu.queue.writeBuffer(params, 0, bytes);
    // The push rises and falls once, as a hammer's does.
    const pushes = new Float32Array((slotStride / 4) * slotsPerSubmit);
    for (let k = 0; blow && !settling && k < slotsPerSubmit; k++) {
      const at = time + (k + 1) * glassStep,
        share = (at - blow.start) / glassBlow.lasts;
      pushes.set(
        [share < 1 ? (glassBlow.force * blow.strength * Math.sin(Math.PI * share)) / spot : 0, at],
        (slotStride / 4) * k,
      );
    }
    gpu.queue.writeBuffer(slots, 0, pushes);
  };
  const run = (pass: GPUComputePassEncoder, steps: number) => {
    for (let k = 0; k < steps; k++) {
      pass.setBindGroup(0, group, [slotStride * k]);
      pass.setPipeline(set.joints);
      pass.dispatchWorkgroups(Math.ceil(pane.joints / 64));
      pass.setPipeline(set.cells);
      pass.dispatchWorkgroups(Math.ceil(pane.count / 64));
    }
  };
  const outputGroup = (outputs: GPUBuffer) => {
    if (output?.buffer !== outputs) {
      output = {
        buffer: outputs,
        group: gpu.createBindGroup({
          layout: set.outputLayout,
          entries: [{ binding: 0, resource: { buffer: outputs } }],
        }),
      };
    }
    return output.group;
  };
  const begin = () => {
    time = 0;
    since = 0;
    owed = 0;
    blow = undefined;
    rewinding = true;
    looked = -Infinity;
    panes++;
    listen.begin();
  };
  /** Hears how much has torn by now, without holding up a frame for it. */
  const hear = () => {
    const at = since,
      of = panes;
    looked = since;
    looking = true;
    readWords(context, torn, [{ word: 0, count: glassStrips }])
      .then((read) => {
        if (of === panes && !disposed) {
          listen.tear(since, {
            at,
            // Counted in thousandths of a millimetre.
            torn: Array.from(new Uint32Array(read.buffer), (length) => length / 1000),
          });
        }
      })
      .catch(() => {
        // The pane goes on without a sound.
      })
      .finally(() => (looking = false));
  };
  /** The pane whole and at rest, as nothing has happened to it. */
  const rewind = (outputs: GPUBuffer) => {
    const { toughened } = current.grid.params;
    let encoder = gpu.createCommandEncoder();
    encoder.clearBuffer(bonds);
    if (rested === toughened) {
      encoder.copyBufferToBuffer(atRest, 0, cells, 0, cellBytes);
    } else {
      encoder.clearBuffer(cells);
      write(true);
      for (let left = toughened ? Math.ceil(settles / glassStep) : 0; left > 0; left -= slotsPerSubmit) {
        const pass = encoder.beginComputePass();
        pass.setBindGroup(1, outputGroup(outputs));
        run(pass, Math.min(left, slotsPerSubmit));
        pass.end();
        context.submit(encoder);
        encoder = gpu.createCommandEncoder();
      }
      encoder.copyBufferToBuffer(cells, 0, atRest, 0, cellBytes);
      rested = toughened;
    }
    context.submit(encoder);
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      const poke = pokes.at(-1);
      if (poke) {
        const c = Math.cos(world.rotation),
          s = Math.sin(world.rotation),
          dx = ((poke.x - world.x) / world.size) * glassView.width,
          dy = ((poke.y - world.y) / world.size) * glassView.width;
        blow = {
          x: c * dx + s * dy,
          y: s * dx - c * dy,
          start: time,
          strength: current.grid.params.strength,
        };
        listen.blow(since, blow.strength, blow.x);
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: glassStep,
    get time() {
      return time;
    },
    get nodes() {
      return nodes();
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
    get glass() {
      return {
        places,
        sides,
        joints,
        cells,
        bonds,
        stress,
        count: pane.sides,
        sounds: listen.sounds,
        blow: blow && { x: blow.x, y: blow.y, start: blow.start, since: time - blow.start },
      };
    },
    fits: ({ grid, frame }) => {
      const next = gridLattice(grid, frame);
      return grid.solver === 'glass' && next.nx === nx && next.ny === ny;
    },
    update(next) {
      alive();
      const before = current.grid.params.toughened;
      current = next;
      if (before !== next.grid.params.toughened) {
        begin();
      }
    },
    reserve: async () => alive(),
    release: () => undefined,
    prepareMedium: async () => alive(),
    mediumReady: () => true,
    planHeat: () => ({ apply: false, remap: false }),
    prepareAdvance: async () => alive(),
    preparePokes,
    poke: (pokes, world) => preparePokes(pokes, world)(),
    restart() {
      alive();
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      if (rewinding) {
        rewind(outputs);
        rewinding = false;
      }
      since += seconds;
      owed = blow ? owed + (seconds * current.grid.params.pace) / glassStep : 0;
      const steps = Math.min(mostSteps, Math.floor(owed));
      owed = Math.min(1, owed - steps);
      write(!blow, offset);
      const encoder = gpu.createCommandEncoder(),
        pass = encoder.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
        });
      pass.setBindGroup(1, outputGroup(outputs));
      run(pass, steps);
      pass.setBindGroup(0, group, [0]);
      if (!blow) {
        // Nothing moves, but the picture needs what the joints carry.
        pass.setPipeline(set.joints);
        pass.dispatchWorkgroups(Math.ceil(pane.joints / 64));
      }
      pass.setPipeline(set.stress);
      pass.dispatchWorkgroups(Math.ceil(pane.count / 64));
      pass.setPipeline(set.publish);
      pass.dispatchWorkgroups(Math.ceil(nx / 8), Math.ceil(ny / 8));
      pass.end();
      const look = steps > 0 && !looking && since - looked >= lookSeconds;
      if (look) {
        encoder.clearBuffer(torn);
        const count = encoder.beginComputePass();
        count.setPipeline(set.torn);
        count.setBindGroup(0, tornGroup);
        count.dispatchWorkgroups(Math.ceil(pane.joints / 64));
        count.end();
      }
      context.submit(encoder);
      if (look) {
        hear();
      }
      time += steps * glassStep;
      return steps;
    },
    body: () => undefined,
    inspect() {
      alive();
      return {
        current: cells,
        previous: bonds,
        third: stress,
        meanSquare: stress,
        medium: stress,
        mediumStride: 0,
      };
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        context.deferCleanup(() => owned.forEach((item) => item.destroy()));
      }
    },
  };
}
