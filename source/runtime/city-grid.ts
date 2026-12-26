import dustWgsl from '../fields/city-dust.wgsl?raw';
import cityWgsl from '../fields/city.wgsl?raw';
import {
  cityBlock,
  cityGravity,
  cityKinds,
  cityMaterials,
  cityPiece,
  cityStiffness,
  cityView,
  type CityBlock,
  type CityMaterial,
  paneShards,
} from '../model/city-block';
import type { GridFieldObject } from '../model/field-document';
import { gridLattice, type GridDefinition } from '../model/grid-field';
import type { GridAdapter } from './grid-webgpu';
import type { WebGpuContext } from './webgpu-context';

/** A charge: where it goes off in metres, how hard, and when on the city's clock. */
export type CityCharge = Readonly<{ x: number; y: number; strength: number; start: number }>;
/** Shares of the pieces still where they were built, as last read: of each building and of the whole block. */
export type CityStanding = Readonly<{ each: readonly number[]; all: number }>;
/** What draws a city (runtime/field-city.ts) and its gauge. Borrowed until the grid's next advance. */
export type CityPicture = Readonly<{
  pieces: GPUBuffer;
  fixtures: GPUBuffer;
  bonds: GPUBuffer;
  air: GPUTexture;
  heap: GPUTexture;
  count: number;
  side: number;
  /** Seconds on the city's clock. */
  time: number;
  charge: CityCharge | undefined;
  standing: CityStanding;
}>;

const near = 12,
  /** Slices between two searches for neighbours. */
  rebuild = 8,
  slotsPerSubmit = 128,
  slotStride = 256,
  dust = [480, 240] as const,
  dustCell = 0.25,
  dustLeft = -21,
  sweeps = 14,
  paramBytes = 160;
/** The longest slice in seconds that stays stable with 0.5 m pieces is 0.6 ms in a collapse, and it goes as their side. */
const sliceSeconds = (side: number) => 0.0004 * (side / cityPiece);
/** A frame never owes more: a slow machine shows a slower city, not a frozen one. */
const mostSeconds = 0.02;
const chargeAt = 0.35;
const whole: CityStanding = { each: [], all: 1 };

const list = (name: string, key: keyof CityMaterial) =>
  `const ${name} = array<f32, 5>(${cityKinds.map((kind) => cityMaterials[kind][key].toFixed(5)).join(', ')});`;
/** What every shader of the city shares: the materials and the lattice of its air. */
export const cityConstantsWgsl = [
  list('DENSITY', 'density'),
  list('STIFF', 'stiff'),
  list('PULL', 'pull'),
  list('PUSH', 'push'),
  list('SHEAR', 'shear'),
  list('DUCTILE', 'ductile'),
  list('LOOSE', 'loose'),
  list('DUSTY', 'dusty'),
  `const PANE_SHARDS = ${paneShards}.0;`,
  `const DUST = vec2i(${dust.join(', ')});`,
  `const DUST_CELL = ${dustCell};`,
  `const DUST_LEFT = ${dustLeft}.0;`,
  `const STIR = vec2i(${dust[0] / 2}, ${dust[1] / 2});`,
  `const STIR_CELL = ${2 * dustCell};`,
].join('\n');

const kernels = ['bonds', 'gather', 'move', 'empty', 'bin', 'list', 'knock', 'stir'] as const;
const airKernels = ['carry', 'gap', 'even', 'odd', 'part', 'publish'] as const;

/** The charges the scene offers, at size 1. */
const charges = {
  column: { x: 22.25, y: 1.6, strength: 500 },
  foot: { x: 26.75, y: 2, strength: 6000 },
  air: { x: 46, y: 41, strength: 16_000 },
  hand: 4000,
};

async function buildCityKernels(context: WebGpuContext) {
  const gpu = context.device.gpu;
  // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
  const entry = (binding: number, rest: object): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: 4,
      ...rest,
    }),
    buffer = (binding: number, type: GPUBufferBindingType) => entry(binding, { buffer: { type } });
  const layout = gpu.createBindGroupLayout({
      entries: [
        buffer(0, 'uniform'),
        entry(1, { buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 } }),
        ...[2, 3, 4, 5, 6, 7, 8, 9].map((k) => buffer(k, k === 3 ? 'read-only-storage' : 'storage')),
      ],
    }),
    airLayout = gpu.createBindGroupLayout({
      entries: [
        buffer(0, 'uniform'),
        entry(1, { texture: {} }),
        entry(2, { storageTexture: { format: 'rgba16float' } }),
        buffer(3, 'storage'),
        buffer(4, 'storage'),
        entry(5, { sampler: {} }),
        entry(6, { storageTexture: { format: 'rgba16float' } }),
      ],
    }),
    outputLayout = gpu.createBindGroupLayout({ entries: [buffer(0, 'storage')] });
  const pipelines = async <Name extends string>(
    names: readonly Name[],
    prefix: string,
    code: string,
    bindGroupLayouts: GPUBindGroupLayout[],
  ) => {
    const module = context.device.createShader(`${cityConstantsWgsl}\n${code}`).gpu,
      shared = gpu.createPipelineLayout({ bindGroupLayouts });
    return Object.fromEntries(
      await Promise.all(
        names.map(
          async (name) =>
            [
              name,
              await gpu.createComputePipelineAsync({
                layout: shared,
                compute: { module, entryPoint: `${prefix}_${name}` },
              }),
            ] as const,
        ),
      ),
    ) as Record<Name, GPUComputePipeline>;
  };
  // Bins a little wider than two pieces that touch, over the ground a piece can reach.
  const binned = (split: number) => {
    const cell = (1.3 * cityPiece) / split,
      bins = [Math.ceil(144 / cell), Math.ceil(80 / cell)] as const;
    return { cell, bins };
  };
  const pieces = (split: number) => {
    const { cell, bins } = binned(split);
    return pipelines(
      kernels,
      'city',
      `const BIN = ${cell};\nconst BINS = vec2i(${bins.join(', ')});\n${cityWgsl}`,
      [layout],
    );
  };
  const [coarse, fine, air] = await Promise.all([
    pieces(1),
    pieces(2),
    pipelines(airKernels, 'dust', dustWgsl, [airLayout, outputLayout]),
  ]);
  return { layout, airLayout, outputLayout, city: { 1: coarse, 2: fine }, air, binned };
}
type CityKernels = Awaited<ReturnType<typeof buildCityKernels>>;

const compiled = new WeakMap<WebGpuContext, { ready: boolean; kernels: Promise<CityKernels> }>();
/** The city's pipelines, built once a context. */
export function cityKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildCityKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

/** Everything that depends on the buildings: their pieces at rest, how they are joined, and what acts on them. */
function createCityState(gpu: GPUDevice, set: CityKernels, block: CityBlock, uniforms: Uniforms) {
  const n = block.count,
    split = Math.round(cityPiece / block.side) as 1 | 2,
    { bins } = set.binned(split),
    owned: GPUBuffer[] = [];
  const buffer = (size: number, data?: ArrayBuffer) => {
    const made = gpu.createBuffer({ size, usage: 0x80 | 0x08 | 0x04 });
    owned.push(made);
    if (data) {
      gpu.queue.writeBuffer(made, 0, data);
    }
    return made;
  };
  const pieceData = new ArrayBuffer(32 * n),
    f = new Float32Array(pieceData),
    words = new Int32Array(pieceData),
    fixtureData = new ArrayBuffer(64 * n),
    links = new Int32Array(fixtureData).fill(-1),
    fixture = new Float32Array(fixtureData),
    bondData = new Float32Array(8 * n);
  for (let i = 0; i < n; i++) {
    const cx = Math.round(block.x[i]),
      cy = Math.round(block.y[i]),
      right = block.right[i],
      up = block.up[i];
    f.set([block.x[i] - cx, block.y[i] - cy], 8 * i);
    words[8 * i + 6] = (cx & 0xffff) | (cy << 16);
    words[8 * i + 7] = block.kind[i] | (block.fixed[i] ? 8 : 0);
    links.set([right, up], 16 * i);
    fixture.set(
      [
        block.column[i],
        block.row[i],
        block.building[i],
        block.chunk[i],
        block.x[i],
        block.y[i],
        block.tough[2 * i],
        block.tough[2 * i + 1],
        ...block.pane.subarray(4 * i, 4 * i + 4),
      ],
      16 * i + 4,
    );
    if (right >= 0) {
      links[16 * right + 2] = i;
      bondData[8 * i + 3] = 1;
    }
    if (up >= 0) {
      links[16 * up + 3] = i;
      bondData[8 * i + 7] = 1;
    }
  }
  const touchData = new Uint32Array(4 * n * (near + 1));
  for (let k = 0; k < n * near; k++) {
    touchData[4 * k] = 0xffffffff;
  }
  const pieces = buffer(32 * n, pieceData),
    fixtures = buffer(64 * n, fixtureData),
    bonds = buffer(32 * n, bondData.buffer),
    touches = buffer(touchData.byteLength, touchData.buffer),
    untouched = buffer(touchData.byteLength, touchData.buffer),
    atRest = buffer(64 * n),
    group = gpu.createBindGroup({
      layout: set.layout,
      entries: [
        { binding: 0, resource: { buffer: uniforms.params } },
        { binding: 1, resource: { buffer: uniforms.slots, size: 16 } },
        ...[
          pieces,
          fixtures,
          bonds,
          buffer(48 * n),
          touches,
          buffer(4 * (bins[0] * bins[1] + n)),
          uniforms.stirred,
          uniforms.tally,
        ].map((item, k) => ({ binding: k + 2, resource: { buffer: item } })),
      ],
    });
  return {
    block,
    pieces,
    fixtures,
    bonds,
    slice: sliceSeconds(block.side),
    /** Slices since the start, which times the search for neighbours. */
    taken: 0,
    settled: false,
    run(pass: GPUComputePassEncoder, name: (typeof kernels)[number], slot = 0) {
      pass.setPipeline(set.city[split][name]);
      pass.setBindGroup(0, group, [slotStride * slot]);
      pass.dispatchWorkgroups(
        name === 'empty'
          ? Math.ceil((bins[0] * bins[1]) / 256)
          : Math.ceil(((name === 'bonds' ? 2 : 1) * n) / 64),
      );
    },
    keep(encoder: GPUCommandEncoder) {
      encoder.copyBufferToBuffer(pieces, 0, atRest, 0, 32 * n);
      encoder.copyBufferToBuffer(bonds, 0, atRest, 32 * n, 32 * n);
    },
    rewind(encoder: GPUCommandEncoder) {
      encoder.copyBufferToBuffer(atRest, 0, pieces, 0, 32 * n);
      encoder.copyBufferToBuffer(atRest, 32 * n, bonds, 0, 32 * n);
      encoder.copyBufferToBuffer(untouched, 0, touches, 0, touchData.byteLength);
    },
    free: () => owned.forEach((item) => item.destroy()),
  };
}
type Uniforms = Readonly<Record<'params' | 'slots' | 'stirred' | 'tally', GPUBuffer>>;

const blockOf = ({ params }: GridDefinition) => cityBlock(params.detail, params.frame ? 'steel' : 'concrete');

/**
 * A block of buildings as a grid: its pieces run in passes of their own, and the grid's nodes publish the dust. The city
 * keeps its own clock, which `pace` slows, from 0 when the buildings have settled.
 */
export async function createCityAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
  onHalt?: () => void,
  blocks: (definition: GridDefinition) => CityBlock = blockOf,
): Promise<GridAdapter> {
  const gpu = context.device.gpu,
    set = await cityKernelsOf(context).kernels;
  let current = node,
    disposed = false,
    halted = false,
    reading = false,
    restarts = 0,
    owed = 0,
    time = 0,
    // Scene seconds since Restart, which `pace` does not slow.
    since = 0,
    rewinding = false,
    charge: CityCharge | undefined,
    knocks: (readonly number[])[] = [],
    lastKnock: Readonly<{ x: number; y: number; at: number }> | undefined,
    standing = whole,
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  const owned: (GPUBuffer | GPUTexture)[] = [];
  const own = <T extends GPUBuffer | GPUTexture>(item: T) => {
      owned.push(item);
      return item;
    },
    uniforms: Uniforms = {
      params: own(gpu.createBuffer({ size: paramBytes, usage: 0x40 | 0x08 })),
      slots: own(gpu.createBuffer({ size: slotStride * slotsPerSubmit, usage: 0x40 | 0x08 })),
      stirred: own(gpu.createBuffer({ size: 6 * dust[0] * dust[1], usage: 0x80 | 0x08 })),
      tally: own(gpu.createBuffer({ size: 24, usage: 0x80 | 0x08 | 0x04 })),
    },
    staging = own(gpu.createBuffer({ size: 24, usage: 0x01 | 0x08 })),
    airParams = own(gpu.createBuffer({ size: 32, usage: 0x40 | 0x08 })),
    press = own(gpu.createBuffer({ size: 8 * dust[0] * dust[1], usage: 0x80 | 0x08 })),
    // The air and its next state, then where fallen pieces lie.
    airs = [0, 1, 2].map(() =>
      own(gpu.createTexture({ size: [...dust], format: 'rgba16float', usage: 0x04 | 0x08 | 0x10 })),
    ),
    views = airs.map((item) => item.createView()),
    sampler = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    airGroups = [0, 1].map((k) =>
      gpu.createBindGroup({
        layout: set.airLayout,
        entries: [
          { binding: 0, resource: { buffer: airParams } },
          { binding: 1, resource: views[k] },
          { binding: 2, resource: views[1 - k] },
          { binding: 3, resource: { buffer: uniforms.stirred } },
          { binding: 4, resource: { buffer: press } },
          { binding: 5, resource: sampler },
          { binding: 6, resource: views[2] },
        ],
      }),
    );
  const slotWords = new Uint32Array((slotStride / 4) * slotsPerSubmit);
  for (let k = 0; k < slotsPerSubmit; k++) {
    slotWords[(slotStride / 4) * k] = k;
  }
  gpu.queue.writeBuffer(uniforms.slots, 0, slotWords);
  let state = createCityState(gpu, set, blocks(node.grid), uniforms);

  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  /** Grid units: a metre, and the street's left end at ground height from the grid's middle. */
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const cellMetres = () => cityView.width / nodes()[0];
  const toMetres = (poke: Readonly<{ x: number; y: number }>, world: Parameters<GridAdapter['poke']>[1]) => {
    const c = Math.cos(world.rotation),
      s = Math.sin(world.rotation),
      dx = (poke.x - world.x) / world.size,
      dy = (poke.y - world.y) / world.size,
      metres = cellMetres() * current.grid.size;
    return {
      x: cityView.width / 2 + (c * dx + s * dy) * metres,
      y: (nodes()[1] * cellMetres()) / 2 - cityView.ground - (c * dy - s * dx) * metres,
    };
  };
  const write = (settling: boolean) => {
    const bytes = new ArrayBuffer(paramBytes),
      f = new Float32Array(bytes),
      { slice, block } = state;
    f.set([
      cityStiffness,
      slice,
      cityGravity,
      0.24 * slice,
      settling ? 20 : 0.05,
      settling ? 0 : 1,
      0.6,
      0.15,
      0,
      block.side,
      0,
      time,
      ...(charge ? [charge.x, charge.y, charge.strength, charge.start] : [0, 0, 0, 0]),
    ]);
    new Uint32Array(bytes)[10] = block.count;
    block.buildings.forEach(({ left, right, height }, b) =>
      f.set([left, right, height * (standing.each[b] ?? 1), 0], 20 + 4 * b),
    );
    gpu.queue.writeBuffer(uniforms.params, 0, bytes);
  };
  const begin = () => {
    const { params } = current.grid,
      opening = [undefined, charges.column, charges.foot, charges.air][params.charge];
    time = 0;
    since = 0;
    owed = 0;
    halted = false;
    restarts++;
    standing = whole;
    knocks = [];
    lastKnock = undefined;
    rewinding = true;
    charge = opening && { ...opening, strength: opening.strength * params.strength, start: chargeAt };
  };
  begin();
  /** Submits `slices` slices; the last encoder is left to the caller. */
  const take = (slices: number, encoder: GPUCommandEncoder) => {
    for (let done = 0; done < slices;) {
      if (done) {
        context.submit(encoder);
        time += slotsPerSubmit * state.slice;
        write(!state.settled);
        encoder = gpu.createCommandEncoder();
      }
      const some = Math.min(slotsPerSubmit, slices - done),
        pass = encoder.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
        });
      for (let k = 0; k < some; k++) {
        if (state.taken % rebuild === 0) {
          state.run(pass, 'empty', k);
          state.run(pass, 'bin', k);
          state.run(pass, 'list', k);
        }
        state.run(pass, 'bonds', k);
        state.run(pass, 'gather', k);
        state.run(pass, 'move', k);
        state.taken++;
      }
      pass.end();
      done += some;
    }
    return encoder;
  };
  const clearAir = (encoder: GPUCommandEncoder) => {
    encoder.clearBuffer(uniforms.stirred);
    encoder.clearBuffer(uniforms.tally);
    encoder.clearBuffer(press);
    views.forEach((view) =>
      encoder
        .beginRenderPass({
          colorAttachments: [{ view, loadOp: 'clear', clearValue: [0, 0, 0, 1], storeOp: 'store' }],
        })
        .end(),
    );
  };

  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      for (const poke of pokes) {
        const at = toMetres(poke, world);
        if (poke.velocity) {
          // The hand's way since the last frame, so that a fast swipe leaves no gaps.
          const now = performance.now(),
            from = lastKnock && now - lastKnock.at < 100 ? lastKnock : at;
          knocks.push([from.x, from.y, at.x, at.y]);
          lastKnock = { ...at, at: now };
        } else {
          charge = {
            x: at.x,
            y: Math.max(at.y, 0.3),
            strength: charges.hand * current.grid.params.strength,
            start: time,
          };
        }
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    get slice() {
      return state.slice;
    },
    get time() {
      return time;
    },
    get nodes() {
      return nodes();
    },
    band: 0,
    get halted() {
      return halted;
    },
    get since() {
      return since;
    },
    crank: undefined,
    struck: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get city() {
      const { pieces, fixtures, bonds, block } = state;
      return {
        pieces,
        fixtures,
        bonds,
        air: airs[0],
        heap: airs[2],
        count: block.count,
        side: block.side,
        time,
        charge,
        standing,
      };
    },
    fits: (next) => next.grid.solver === 'city',
    update(next) {
      alive();
      const before = current.grid.params,
        after = next.grid.params;
      current = next;
      if (before.detail !== after.detail || before.frame !== after.frame) {
        context.deferCleanup(state.free);
        state = createCityState(gpu, set, blocks(next.grid), uniforms);
        begin();
      } else if (before.charge !== after.charge) {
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
      let encoder = gpu.createCommandEncoder();
      if (!state.settled) {
        // Under their own weight, unbreakable and heavily damped, before the clock starts.
        write(true);
        encoder = take(Math.ceil(0.3 / state.slice), encoder);
        state.keep(encoder);
        context.submit(encoder);
        encoder = gpu.createCommandEncoder();
        state.settled = true;
        time = 0;
      }
      if (rewinding) {
        rewinding = false;
        state.taken = 0;
        state.rewind(encoder);
        clearAir(encoder);
      }
      since += seconds;
      owed = halted ? 0 : Math.min(mostSeconds, owed + seconds * current.grid.params.pace);
      const slices = Math.floor(owed / state.slice + 0.05),
        step = slices * state.slice;
      owed -= step;
      if (current.grid.params.charge === 1 && time <= chargeAt && time + step > chargeAt) {
        knocks.push([charges.column.x, 0.6, charges.column.x, 2.8]);
      }
      const knocked = !halted && knocks.length > 0,
        started = time;
      for (const knock of knocked ? knocks : []) {
        write(false);
        gpu.queue.writeBuffer(uniforms.params, 64, new Float32Array(knock));
        const pass = encoder.beginComputePass();
        state.run(pass, 'knock');
        pass.end();
        context.submit(encoder);
        encoder = gpu.createCommandEncoder();
      }
      knocks = [];
      write(false);
      encoder = take(slices, encoder);
      time = started + step;
      const lattice = nodes(),
        words = new ArrayBuffer(32);
      new Uint32Array(words).set([0, offset, ...lattice]);
      const f = new Float32Array(words);
      f[0] = step;
      f.set([cellMetres(), cityView.ground], 4);
      gpu.queue.writeBuffer(airParams, 0, words);
      if (output?.buffer !== outputs) {
        output = {
          buffer: outputs,
          group: gpu.createBindGroup({
            layout: set.outputLayout,
            entries: [{ binding: 0, resource: { buffer: outputs } }],
          }),
        };
      }
      // Only the count of what stands starts afresh: a runaway stays on record until Restart.
      encoder.clearBuffer(uniforms.tally, 4);
      const pass = encoder.beginComputePass();
      state.run(pass, 'stir');
      const go = (
        name: (typeof airKernels)[number],
        from: number,
        x: number = dust[0],
        y: number = dust[1],
      ) => {
        pass.setPipeline(set.air[name]);
        pass.setBindGroup(0, airGroups[from]);
        pass.setBindGroup(1, output!.group);
        pass.dispatchWorkgroups(Math.ceil(x / 8), Math.ceil(y / 8));
      };
      if (slices) {
        go('carry', 0);
        go('gap', 1);
        for (let k = 0; k < sweeps; k++) {
          go('even', 1, dust[0] / 2);
          go('odd', 1, dust[0] / 2);
        }
        go('part', 1, dust[0] / 2, 8);
      }
      go('publish', 0, ...lattice);
      pass.end();
      encoder.clearBuffer(uniforms.stirred);
      const check = !reading && !halted;
      if (check) {
        encoder.copyBufferToBuffer(uniforms.tally, 0, staging, 0, 24);
      }
      context.submit(encoder);
      if (check) {
        reading = true;
        const issued = restarts,
          { buildings } = state.block;
        staging.mapAsync(0x01).then(
          () => {
            reading = false;
            if (disposed) {
              return;
            }
            const [ran, ...still] = new Uint32Array(staging.getMappedRange().slice(0));
            staging.unmap();
            if (issued !== restarts) {
              return;
            }
            standing = {
              each: buildings.map(({ count }, b) => still[b] / count),
              all:
                still.reduce((sum, own) => sum + own, 0) /
                buildings.reduce((sum, { count }) => sum + count, 0),
            };
            if (ran && !halted) {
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
    body: () => undefined,
    inspect() {
      alive();
      const { pieces, bonds } = state;
      return {
        current: pieces,
        previous: bonds,
        third: uniforms.tally,
        meanSquare: uniforms.stirred,
        medium: uniforms.stirred,
        mediumStride: 0,
      };
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      context.deferCleanup(() => {
        state.free();
        owned.forEach((item) => item.destroy());
      });
    },
  };
}
