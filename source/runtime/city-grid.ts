import dustWgsl from '../fields/city-dust.wgsl?raw';
import cityWgsl from '../fields/city.wgsl?raw';
import {
  cityBlock,
  cityBodies,
  cityCrane,
  cityGravity,
  cityKinds,
  cityMaterials,
  cityMost,
  cityPiece,
  cityQuake,
  cityShake,
  cityShakesSoil,
  citySling,
  cityStiffness,
  cityStreets,
  cityView,
  streetWidth,
  type CityBlock,
  type CityMaterial,
  faultDepth,
  groundShift,
  ironDensity,
  paneShards,
  soilGrain,
  soils,
  soilStreet,
  stoneDensity,
} from '../model/city-block';
import type { GridFieldObject } from '../model/field-document';
import { gridLattice, type GridDefinition } from '../model/grid-field';
import { cityQuarters, quarterOf } from '../model/rubble-sound';
import { cityAirConstantsWgsl, cityCells, createCityAir, createCityAirKernels } from './city-air';
import { createCityCrumbs, createCrumbKernel, crumbsPerJoint } from './city-crumbs';
import {
  cityRockConstantsWgsl,
  createCityRock,
  createCityRockKernels,
  rockTopBytes,
  type CityFault,
} from './city-rock';
import type { GridAdapter } from './grid-webgpu';
import type { WebGpuContext } from './webgpu-context';

/** A charge: where it goes off in metres, how hard, and when on the city's clock. */
export type CityCharge = Readonly<{ x: number; y: number; strength: number; start: number }>;
/** Shares of the pieces still where they were built, as last read: of each building and of the whole block. */
export type CityStanding = Readonly<{ each: readonly number[]; all: number }>;
/**
 * Joints broken and energy landed (a joule over concrete's density and per metre of depth) until `at`, in scene seconds
 * since the Restart: by quarters of the street and in each by `cityKinds`. They run on and may pass the end of 32 bits.
 */
export type CityHeard = Readonly<{ at: number; totals: Uint32Array }>;
/** What draws a city (runtime/field-city.ts) and its gauge. Borrowed until the grid's next advance. */
export type CityPicture = Readonly<{
  pieces: GPUBuffer;
  fixtures: GPUBuffer;
  bonds: GPUBuffer;
  air: GPUTexture;
  heap: GPUTexture;
  haze: GPUTexture;
  /** What a charge does to the air: `look` in fields/city-air.wgsl, on cells from AIR_LEFT, AIR_GROUND of them in the ground. */
  blast: GPUTexture;
  crumbs: GPUBuffer;
  /** Per joint what its pieces feel of it, and per piece how warm it is. */
  forces: GPUBuffer;
  warmth: GPUBuffer;
  count: number;
  side: number;
  /** Metres of soil under the street. */
  street: number;
  /** The first piece of a buried charge's gas, and when that went off. */
  gas: Readonly<{ first: number; start: number }>;
  /** Seconds on the city's clock. */
  time: number;
  /** The last ones, the newest first. */
  charges: readonly CityCharge[];
  /** The last one in the ground. */
  buried: CityCharge | undefined;
  /** The faults that slipped under the street since the Restart, the newest first, and how the rock moves (`look` in fields/city-rock.wgsl). */
  faults: readonly CityFault[];
  rock: GPUTexture;
  buildings: CityBlock['buildings'];
  /** As it was built, in the order of `pieces`. */
  block: CityBlock;
  /** What broke and landed since the Restart, as last read. */
  heard: CityHeard | undefined;
  standing: CityStanding;
  /** Sideways, in metres, and how fast. */
  ground: number;
  groundSpeed: number;
  /** Hills behind the street, not a skyline. */
  country: boolean;
  /** Where the sling stands, and how far right of its place the crane. */
  sling: number;
  crane: number;
  /** Metres of street. */
  width: number;
  /** The wrecking ball or the stone in the sling: its place and speed now, carried on from the last read. */
  ball:
    | Readonly<{ x: number; y: number; vx: number; vy: number; radius: number; stone: boolean }>
    | undefined;
}>;

const near = 12,
  /** Slices between two searches for neighbours. */
  rebuild = 6,
  slotsPerSubmit = 128,
  slotStride = 256,
  dustCell = 0.25,
  dustLeft = -21,
  sweeps = 14,
  paramBytes = 288,
  /** Sums a cell of what stirs the air: filled, its push along x and y, dust, fallen, of that brick, filled by what stops fire. */
  stirred = 7,
  /** So many charges can burn at once; then the one that has burnt the most of its time gives way. */
  burning = 8,
  /** What the read takes of the tally: a runaway and what stands of each building. The body held comes behind it. */
  readBytes = 4 * (1 + cityMost),
  /** Where the tally keeps what is heard, behind the bodies and the two words of the air, and how long that is. */
  heardFrom = readBytes + 12 * cityBodies + 8,
  heardBytes = 4 * 2 * cityKinds.length * cityQuarters;
/** Then a word of each building's sleep (`words_of` in fields/city.wgsl), and which groups of 64 pieces are worked on. */
export const citySleepFrom = heardFrom + heardBytes;
const rockTopAt = citySleepFrom + 4 * cityMost + 4 * 2048;
/** Parts of a unit in which the energy that landed is counted. */
export const landedUnits = 256;
/** A charge burns for up to this long, by its own chance (`charge_of` in fields/city-dust.wgsl), s. */
const burnsFor = (strength: number) => 4 * 1.3 * ((strength / 2600) ** 0.33) ** 1.5;
/** Worked out from the stiffest vibration of the joints, a slice of 0.78 ms still holds with 0.5 m pieces, and it goes as their side. */
const sliceSeconds = (side: number) => 0.0005 * (side / cityPiece);
/** A frame never owes more: a slow machine shows a slower city, not a frozen one. */
const mostSeconds = 0.02;
/** Slower than this a body would crawl after the hand, so time never does while one is held. */
const handPace = 0.4;
/** City seconds that a house stays awake after it moved. */
const awakeSeconds = 1;
/** What wrecks the city, in the order of the row's `tool`. */
const tools = { charge: 0, ball: 1, stone: 2, shake: 3 };
/** City seconds from letting a stone go until the next one waits in the sling. */
const reload = 0.5;
const whole: CityStanding = { each: [], all: 1 };

const list = (name: string, key: keyof CityMaterial) =>
  `const ${name} = array<f32, ${cityKinds.length}>(${cityKinds.map((kind) => cityMaterials[kind][key].toFixed(5)).join(', ')});`;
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
  list('COVER', 'cover'),
  `const CRANE = vec2f(${cityCrane.x}.0, ${cityCrane.y}.0);`,
  `const CHAIN = ${cityCrane.chain}.0;`,
  `const SLING_HIGH = ${citySling.y}.0;`,
  `const SLING_FREE = ${citySling.least}.0;`,
  `const SLING_PULL = ${citySling.pull}.0;`,
  `const BODIES = ${cityBodies}u;`,
  `const HEARD = ${heardFrom / 4}u;`,
  `const PUSHED = ${readBytes / 4}u;`,
  `const SLEEP = ${citySleepFrom / 4}u;`,
  `const AWAKE = ${awakeSeconds}.0;`,
  `const HOUSES = ${cityMost}u;`,
  `const KINDS = ${cityKinds.length}u;`,
  `const LANDED_UNITS = ${landedUnits}.0;`,
  `const QUARTERS = ${cityQuarters}.0;`,
  `const SOIL = ${cityKinds.indexOf('soil')}u;`,
  `const SOIL_GRAIN = ${soilGrain};`,
  `const PANE_SHARDS = ${paneShards}.0;`,
  `const DUST_CELL = ${dustCell};`,
  `const DUST_LEFT = ${dustLeft}.0;`,
  `const STIR_CELL = ${2 * dustCell};`,
  `const STIRRED = ${stirred};`,
  // How hard dusty air falls and what share of its dust it loses in a second, set.
  'const DUST_WEIGHT = 2.2;',
  'const DUST_THINS = 0.03;',
  `const CRUMBS = ${crumbsPerJoint}u;`,
  `const CHARGES = ${burning}u;`,
  cityRockConstantsWgsl(rockTopAt / 4),
].join('\n');

const kernels = ['bonds', 'gather', 'move', 'empty', 'bin', 'list', 'knock', 'fire', 'stir'] as const;
/** What finds the pieces of houses that are awake. */
const rollKernels = ['clear', 'roll'] as const;
const airKernels = ['carry', 'gap', 'even', 'odd', 'part', 'drift', 'shine', 'shade', 'publish'] as const;

/** At size 1 a charge by hand, and what the gas of one in the ground has to give, in m⁴/s². */
const handCharge = 1200,
  buriedCharge = 4500;
/** How fast the pieces of that gas fly, which is `GAS_SPEED` in fields/city.wgsl. */
const gasSpeed = 60;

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
        entry(10, { texture: {} }),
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
        entry(7, { texture: {} }),
        entry(8, { storageTexture: { format: 'rgba16float' } }),
        buffer(9, 'storage'),
        entry(10, { texture: {} }),
      ],
    }),
    outputLayout = gpu.createBindGroupLayout({ entries: [buffer(0, 'storage')] }),
    rollLayout = gpu.createBindGroupLayout({
      entries: [
        buffer(0, 'uniform'),
        entry(1, { buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 } }),
        buffer(3, 'read-only-storage'),
        buffer(9, 'storage'),
      ],
    });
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
  const [city, rolls, air, crumbs, gas, rock] = await Promise.all([
    pipelines(kernels, 'city', `${cityAirConstantsWgsl}\n${cityWgsl}`, [layout]),
    pipelines(rollKernels, 'city', `${cityAirConstantsWgsl}\n${cityWgsl}`, [rollLayout, outputLayout]),
    pipelines(airKernels, 'dust', `${cityAirConstantsWgsl}\n${dustWgsl}`, [airLayout, outputLayout]),
    createCrumbKernel(context, cityConstantsWgsl),
    createCityAirKernels(context, cityConstantsWgsl),
    createCityRockKernels(context, cityConstantsWgsl),
  ]);
  return { layout, airLayout, outputLayout, rollLayout, city, rolls, air, crumbs, gas, rock };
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
function createCityState(
  gpu: GPUDevice,
  set: CityKernels,
  block: CityBlock,
  uniforms: Uniforms,
  wind: GPUTextureView,
  width: number,
  sleeps: boolean,
) {
  const n = block.count,
    // Bins a little wider than two pieces that touch, over the ground a piece can reach.
    cell = Math.max(1.3 * block.side, block.ground ? soilGrain + 0.3 * block.side : 0),
    bins = [Math.ceil((width + 66) / cell), Math.ceil((sleeps ? 125 : 80) / cell)] as const,
    owned: GPUBuffer[] = [];
  const buffer = (size: number, data?: ArrayBuffer) => {
    const made = gpu.createBuffer({ size, usage: 0x80 | 0x08 | 0x04 });
    owned.push(made);
    if (data) {
      gpu.queue.writeBuffer(made, 0, data);
    }
    return made;
  };
  const pieceData = new ArrayBuffer(32 * (n + cityBodies)),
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
    words[8 * i + 7] =
      block.kind[i] | (block.fixed[i] ? 8 : 0) | (block.small[i] << 8) | (i < block.gas ? 0 : 128);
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
  const touchData = new Uint32Array(4 * (n * (near + 2) + cityBodies));
  for (let k = 0; k < n * near; k++) {
    touchData[4 * k] = 0xffffffff;
  }
  const pieces = buffer(pieceData.byteLength, pieceData),
    fixtures = buffer(64 * n, fixtureData),
    bonds = buffer(32 * n, bondData.buffer),
    touches = buffer(touchData.byteLength, touchData.buffer),
    // Then the marks by which houses fall asleep.
    forceBytes = 48 * n + 16 * cityBodies + (sleeps ? 16 * n : 0),
    forces = buffer(forceBytes),
    untouched = buffer(touchData.byteLength, touchData.buffer),
    atRest = buffer(pieceData.byteLength + 32 * n + forceBytes),
    group = gpu.createBindGroup({
      layout: set.layout,
      entries: [
        { binding: 0, resource: { buffer: uniforms.params } },
        { binding: 1, resource: { buffer: uniforms.slots, size: 16 } },
        ...[
          pieces,
          fixtures,
          bonds,
          forces,
          touches,
          // The bins with the piece after each, then the push of the gas in the ground on each.
          buffer(4 * (bins[0] * bins[1] + 3 * n)),
          uniforms.stirred,
          uniforms.tally,
        ].map((item, k) => ({ binding: k + 2, resource: { buffer: item } })),
        { binding: 10, resource: wind },
      ],
    }),
    // How many groups the kernels of a slice take, which the GPU counts itself.
    worked = gpu.createBuffer({ size: 24, usage: 0x80 | 0x100 }),
    rollGroups = [
      gpu.createBindGroup({
        layout: set.rollLayout,
        entries: [
          { binding: 0, resource: { buffer: uniforms.params } },
          { binding: 1, resource: { buffer: uniforms.slots, size: 16 } },
          { binding: 3, resource: { buffer: fixtures } },
          { binding: 9, resource: { buffer: uniforms.tally } },
        ],
      }),
      gpu.createBindGroup({
        layout: set.outputLayout,
        entries: [{ binding: 0, resource: { buffer: worked } }],
      }),
    ] as const;
  owned.push(worked);
  return {
    block,
    sleeps,
    pieces,
    fixtures,
    bonds,
    bins: [cell, ...bins, block.gas] as const,
    forces,
    slice: sliceSeconds(block.side),
    /** Slices since the start, which times the search for neighbours. */
    taken: 0,
    settled: false,
    run(pass: GPUComputePassEncoder, name: (typeof kernels)[number], slot = 0) {
      pass.setPipeline(set.city[name]);
      pass.setBindGroup(0, group, [slotStride * slot]);
      if (sleeps && (name === 'bonds' || name === 'gather' || name === 'move')) {
        pass.dispatchWorkgroupsIndirect(worked, name === 'bonds' ? 0 : 12);
        return;
      }
      pass.dispatchWorkgroups(
        name === 'empty'
          ? Math.ceil((bins[0] * bins[1]) / 256)
          : Math.ceil((name === 'bonds' ? 2 * n : n + cityBodies) / 64),
      );
    },
    /** Lists the pieces that are awake, for the slices until something else can wake. */
    roll(pass: GPUComputePassEncoder, slot: number) {
      for (const name of rollKernels) {
        pass.setPipeline(set.rolls[name]);
        pass.setBindGroup(0, rollGroups[0], [slotStride * slot]);
        pass.setBindGroup(1, rollGroups[1]);
        pass.dispatchWorkgroups(name === 'clear' ? 1 : Math.ceil((n + cityBodies) / 64 ** 2));
      }
    },
    keep(encoder: GPUCommandEncoder) {
      encoder.copyBufferToBuffer(pieces, 0, atRest, 0, pieceData.byteLength);
      encoder.copyBufferToBuffer(bonds, 0, atRest, pieceData.byteLength, 32 * n);
      if (block.ground) {
        // The soil rests on these touches.
        encoder.copyBufferToBuffer(touches, 0, untouched, 0, touchData.byteLength);
      }
      encoder.copyBufferToBuffer(forces, 0, atRest, pieceData.byteLength + 32 * n, forceBytes);
    },
    rewind(encoder: GPUCommandEncoder) {
      encoder.copyBufferToBuffer(atRest, 0, pieces, 0, pieceData.byteLength);
      encoder.copyBufferToBuffer(atRest, pieceData.byteLength, bonds, 0, 32 * n);
      encoder.copyBufferToBuffer(atRest, pieceData.byteLength + 32 * n, forces, 0, forceBytes);
      encoder.copyBufferToBuffer(untouched, 0, touches, 0, touchData.byteLength);
    },
    free: () => owned.forEach((item) => item.destroy()),
  };
}
type Uniforms = Readonly<Record<'params' | 'slots' | 'stirred' | 'tally', GPUBuffer>>;

const blockOf = ({ params }: GridDefinition) =>
  params.ground
    ? soilStreet(params.detail, soils[params.ground - 1], params.street)
    : cityBlock(params.detail, params.street);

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
    set = await cityKernelsOf(context).kernels,
    width = streetWidth(node.grid.params),
    dust = cityCells(width);
  let current = node,
    disposed = false,
    halted = false,
    reading = false,
    restarts = 0,
    owed = 0,
    time = 0,
    heard: CityHeard | undefined,
    // Scene seconds since Restart, which `pace` does not slow.
    since = 0,
    rewinding = false,
    // Whether the air has yet to come to rest after a charge.
    blew = false,
    charge: CityCharge | undefined,
    /** Set off since the last frame. */
    fresh: CityCharge[] = [],
    fires: readonly CityCharge[] = [],
    knocks: (readonly number[])[] = [],
    // The last one in the ground, whose gas does the pushing, and whether that still has to be laid.
    buried: CityCharge | undefined,
    lights = false,
    lastKnock: Readonly<{ x: number; y: number; at: number }> | undefined,
    standing = whole,
    hand: Readonly<{ x: number; y: number }> | undefined,
    // Whether that is a person's, and not the sling's peg.
    taken = false,
    // The body in hand, how many there have been, and the seconds until the next stone.
    active = 0,
    bodies = 0,
    flying = 0,
    radius = 0,
    hangs = { x: 0, y: 0, vx: 0, vy: 0, at: 0 },
    // How strongly it shakes, which follows the slider slowly, and how far the ground is off now.
    shaking = 0,
    // When the shaking began on the city's clock, when it starts to fade, and its share of the full swing now.
    quake: { from: number; until: number } | undefined,
    // Whether the rock has yet to be laid to rest after a fault slipped.
    rocked = false,
    swing = 0,
    ground = 0,
    groundSpeed = 0,
    groundMoved = false,
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  const owned: (GPUBuffer | GPUTexture)[] = [];
  const own = <T extends GPUBuffer | GPUTexture>(item: T) => {
      owned.push(item);
      return item;
    },
    uniforms: Uniforms = {
      params: own(gpu.createBuffer({ size: paramBytes, usage: 0x40 | 0x08 })),
      slots: own(gpu.createBuffer({ size: slotStride * slotsPerSubmit, usage: 0x40 | 0x08 })),
      stirred: own(gpu.createBuffer({ size: stirred * dust[0] * dust[1], usage: 0x80 | 0x08 })),
      tally: own(gpu.createBuffer({ size: rockTopAt + rockTopBytes, usage: 0x80 | 0x08 | 0x04 })),
    },
    staging = own(gpu.createBuffer({ size: readBytes + 36 + heardBytes, usage: 0x01 | 0x08 })),
    airParams = own(gpu.createBuffer({ size: 48 + 16 * burning, usage: 0x40 | 0x08 })),
    press = own(gpu.createBuffer({ size: 8 * dust[0] * dust[1], usage: 0x80 | 0x08 })),
    // The air and its next state, then where fallen pieces lie.
    airs = [0, 1, 2].map(() =>
      own(gpu.createTexture({ size: [...dust], format: 'rgba16float', usage: 0x04 | 0x08 | 0x10 })),
    ),
    views = airs.map((item) => item.createView()),
    hazes = [0, 1].map(() =>
      own(gpu.createTexture({ size: [...dust], format: 'rgba16float', usage: 0x04 | 0x08 | 0x10 })),
    ),
    hazeViews = hazes.map((item) => item.createView()),
    rays = own(gpu.createBuffer({ size: 16 * dust[0] * dust[1], usage: 0x80 })),
    sampler = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    wind = createCityAir(gpu, set.gas, uniforms.tally, dust),
    rock = createCityRock(gpu, set.rock, uniforms.tally, rockTopAt),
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
          { binding: 7, resource: hazeViews[k] },
          { binding: 8, resource: hazeViews[1 - k] },
          { binding: 9, resource: { buffer: rays } },
          { binding: 10, resource: wind.wind },
        ],
      }),
    );
  const slotWords = new Uint32Array((slotStride / 4) * slotsPerSubmit);
  for (let k = 0; k < slotsPerSubmit; k++) {
    slotWords[(slotStride / 4) * k] = k;
  }
  const slotSpeeds = new Float32Array(slotWords.buffer);
  gpu.queue.writeBuffer(uniforms.slots, 0, slotWords);
  const build = (definition: GridDefinition) => {
    const block = blocks(definition),
      { params } = definition,
      sleeps = !params.ground && !!cityStreets[params.street].sleeps,
      made = createCityState(gpu, set, block, uniforms, wind.wind, width, sleeps);
    wind.bind(made.pieces, block, made.slice);
    rock.bind(made.slice);
    return made;
  };
  let state = build(node.grid);
  const crumbsOf = ({ pieces, fixtures, bonds, block }: typeof state) =>
    createCityCrumbs(gpu, set.crumbs, block.count, {
      params: uniforms.params,
      step: airParams,
      pieces,
      fixtures,
      bonds,
      air: views[0],
      heap: views[2],
      sampler,
    });
  let crumbs = crumbsOf(state);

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
  const cellMetres = () => width / nodes()[0];
  const toMetres = (poke: Readonly<{ x: number; y: number }>, world: Parameters<GridAdapter['poke']>[1]) => {
    const c = Math.cos(world.rotation),
      s = Math.sin(world.rotation),
      dx = (poke.x - world.x) / world.size,
      dy = (poke.y - world.y) / world.size,
      metres = cellMetres() * current.grid.size;
    return {
      x: width / 2 + (c * dx + s * dy) * metres,
      y: (nodes()[1] * cellMetres()) / 2 - cityView.ground - (c * dy - s * dx) * metres,
    };
  };
  /** Whether the air of a charge still pushes on something. */
  const pushes = () => state.settled && wind.moves(time);
  const write = (settling: boolean) => {
    const bytes = new ArrayBuffer(paramBytes),
      f = new Float32Array(bytes),
      { slice, block } = state;
    f.set([
      cityStiffness,
      slice,
      cityGravity,
      0.24 * slice,
      settling ? (block.ground ? 4 : 20) : 0.05,
      settling ? 0 : 1,
      0.6,
      0.15,
      bodies,
      block.side,
      0,
      time,
      ...(charge ? [charge.x, charge.y, charge.strength, charge.start] : [0, 0, 0, 0]),
    ]);
    // Those before it whose front may still be on its way: a second takes it 420 m.
    fires
      .filter((one) => one !== charge && time - one.start <= 1)
      .forEach(({ x, y, strength, start }, k) => f.set([x, y, strength, start], 40 + 4 * k));
    new Uint32Array(bytes)[10] = block.count;
    const onChain = current.grid.params.tool === tools.ball;
    f.set(
      [
        hand?.x ?? street().sling,
        hand?.y ?? citySling.y,
        hand ? 1 : 0,
        active,
        radius,
        onChain ? ironDensity : stoneDensity,
        onChain ? 1 : 0,
        pushes() ? 1 : 0,
      ],
      20,
    );
    const heavy = buried ? (2 * buried.strength) / ((block.count - block.gas) * gasSpeed ** 2) : 0;
    f.set([...state.bins, heavy, 2e5 * heavy, buried?.start ?? -1, block.ground], 28);
    f.set([width, state.sleeps ? 1 : 0, quarterOf(width), street().crane ?? 0], 36);
    gpu.queue.writeBuffer(uniforms.params, 0, bytes);
  };
  const street = () => cityStreets[current.grid.params.street];
  const bodyRadius = () => cityCrane.radius * Math.sqrt(current.grid.params.strength);
  /** Where the active body waits: the ball under the crane, a stone in the sling. */
  const place = () => {
    const stone = current.grid.params.tool === tools.stone,
      [x, y] = stone
        ? [street().sling, citySling.y]
        : [cityCrane.x + (street().crane ?? 0), cityCrane.y - cityCrane.chain];
    hangs = { x, y, vx: 0, vy: 0, at: time };
    hand = stone ? { x, y } : undefined;
    taken = false;
    flying = 0;
  };
  /** Puts it there, once the pieces are back at their start. */
  const lay = () => {
    const data = new ArrayBuffer(32);
    new Int32Array(data)[6] = (hangs.x & 0xffff) | (hangs.y << 16);
    gpu.queue.writeBuffer(state.pieces, 32 * (state.block.count + active), data);
  };
  /** Reads come a few frames late. */
  const bodyNow = () => {
    const { x, y, vx, vy, at } = hangs,
      late = Math.min(0.1, time - at);
    return { x: x + vx * late, y: y + vy * late, vx, vy };
  };
  const nextStone = () => {
    active = (active + 1) % cityBodies;
    bodies = Math.max(bodies, active + 1);
    place();
    lay();
  };
  const begin = () => {
    const { params } = current.grid;
    time = 0;
    since = 0;
    owed = 0;
    halted = false;
    restarts++;
    standing = whole;
    knocks = [];
    lights = false;
    lastKnock = undefined;
    heard = undefined;
    active = 0;
    bodies = params.tool === tools.ball || params.tool === tools.stone ? 1 : 0;
    place();
    radius = bodyRadius();
    shaking = params.strength;
    quake = undefined;
    swing = 0;
    ground = 0;
    groundSpeed = 0;
    rewinding = true;
    charge = undefined;
    fresh = [];
    buried = undefined;
    wind.forget();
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
        shakes = state.settled && quake !== undefined;
      if (shakes || groundMoved) {
        groundSpeed = 0;
        for (let k = 0; k < slotsPerSubmit; k++) {
          // Those beyond this submit's slices rest too, for one that takes more.
          if (!shakes || k >= some) {
            slotSpeeds[(slotStride / 4) * k + 1] = 0;
            continue;
          }
          const now = time + (k + 1) * state.slice;
          shaking += Math.max(-1, Math.min(1, current.grid.params.strength - shaking)) * state.slice;
          swing =
            now < quake!.until
              ? Math.min(1, swing + state.slice / cityShake.grows)
              : Math.max(0, swing - state.slice / cityShake.fades);
          const next = shaking * groundShift(now - quake!.from, swing);
          slotSpeeds[(slotStride / 4) * k + 1] = groundSpeed = (next - ground) / state.slice;
          ground = next;
        }
        gpu.queue.writeBuffer(uniforms.slots, 0, slotWords);
        groundMoved = shakes;
        if (swing === 0) {
          quake = undefined;
        }
      }
      const blowing = pushes();
      if (blowing) {
        wind.prepare(time);
      }
      const pass = encoder.beginComputePass({
        timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
      });
      for (let k = 0; k < some; k++) {
        const due = state.taken % rebuild === 0;
        if (due) {
          state.run(pass, 'empty', k);
          state.run(pass, 'bin', k);
          state.run(pass, 'list', k);
        }
        if (state.sleeps && (due || k === 0)) {
          state.roll(pass, k);
        }
        if (blowing) {
          wind.run(pass, state.taken);
        }
        if (rocked) {
          rock.run(pass, state.taken);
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
    wind.still(encoder);
    rock.still(encoder);
    rocked = false;
    [...views, ...hazeViews].forEach((view) =>
      encoder
        .beginRenderPass({
          colorAttachments: [
            {
              view,
              loadOp: 'clear',
              clearValue: hazeViews.includes(view) ? [0, 1, 1, 0] : [0, 0, 0, 0],
              storeOp: 'store',
            },
          ],
        })
        .end(),
    );
  };

  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      for (const poke of pokes) {
        const at = toMetres(poke, world);
        if (poke.holds !== undefined) {
          if (!bodies) {
            continue;
          }
          if (current.grid.params.tool !== tools.stone) {
            hand = poke.holds ? at : undefined;
            taken = poke.holds;
          } else if (flying) {
            continue;
          } else if (poke.holds) {
            const dx = at.x - street().sling,
              dy = at.y - citySling.y,
              share = Math.min(1, citySling.reach / Math.hypot(dx, dy));
            hand = { x: street().sling + share * dx, y: citySling.y + share * dy };
            taken = true;
          } else if (taken) {
            const { x, y } = bodyNow(),
              thrown = Math.hypot(x - street().sling, y - citySling.y) > citySling.least;
            hand = thrown ? undefined : { x: street().sling, y: citySling.y };
            flying = thrown ? reload : 0;
            taken = false;
          }
        } else if (poke.velocity) {
          // The hand's way since the last frame, so that a fast swipe leaves no gaps.
          const now = performance.now(),
            from = lastKnock && now - lastKnock.at < 100 ? lastKnock : at;
          knocks.push([from.x, from.y, at.x, at.y]);
          lastKnock = { ...at, at: now };
        } else if (shakesSoil()) {
          if (at.y < state.block.ground && !onHouse(at)) {
            slip(at);
          }
        } else {
          if (state.block.ground && at.y < state.block.ground) {
            const strength = buriedCharge * current.grid.params.strength;
            buried = { x: at.x, y: Math.max(at.y, 1.2), strength, start: time };
            lights = true;
          } else {
            setOff({ x: at.x, y: Math.max(at.y, 0.3), strength: handCharge });
          }
        }
      }
    };
  };
  const shakesSoil = () => cityShakesSoil(current.grid.params);
  /** Whether a place is a house's, its cellar too: some of the house lies under it. */
  const onHouse = (at: Readonly<{ x: number; y: number }>) => {
    const { x, y, kind, side } = state.block;
    return kind.some(
      (own, i) => cityKinds[own] !== 'soil' && Math.abs(x[i] - at.x) <= side && y[i] - side < at.y,
    );
  };
  /** A fault slips in the rock under a place. */
  const slip = ({ x, y }: Readonly<{ x: number; y: number }>) => {
    if (state.settled && !rewinding) {
      rock.slip({ x, y: Math.min(y, -faultDepth), strength: current.grid.params.strength, start: time });
      rocked = true;
    }
  };
  const setOff = ({ x, y, strength }: Omit<CityCharge, 'start'>) => {
    charge = { x, y, strength: strength * current.grid.params.strength, start: time };
    fresh.push(charge);
    wind.setOff(charge);
  };
  /**
   * All near a charge wakes with it, before its wave arrives: walls that still slept would hold the blast in, and it would
   * push harder on the rest.
   */
  const wakeRound = ({ x, strength }: CityCharge) => {
    const reach = 21 * Math.cbrt(strength / 1000);
    state.block.buildings.forEach(({ left, right }, b) => {
      if (state.sleeps && left - x < reach && x - right < reach) {
        gpu.queue.writeBuffer(uniforms.tally, citySleepFrom + 4 * b, new Float32Array([time + awakeSeconds]));
      }
    });
  };
  const events: Readonly<Record<string, () => void>> = {
    foot: () => setOff(street().foot),
    cut() {
      const { from, to, strength } = street().cut;
      knocks.push([...from, ...to]);
      setOff({ x: (from[0] + to[0]) / 2, y: (from[1] + to[1]) / 2, strength });
    },
    air: () => setOff(street().air),
    // Once more while it shakes: it goes on for longer.
    earthquake() {
      if (shakesSoil()) {
        slip(rock.faults()[0] ?? { x: cityQuake.first, y: 0 });
      } else {
        quake = { from: quake?.from ?? time, until: time + cityShake.lasts };
      }
    },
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
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get city() {
      const { pieces, fixtures, bonds, forces, block } = state;
      return {
        pieces,
        fixtures,
        bonds,
        air: airs[0],
        heap: airs[2],
        haze: hazes[0],
        blast: wind.look,
        crumbs: crumbs.buffer,
        forces,
        warmth: crumbs.warmth,
        count: block.count,
        side: block.side,
        street: block.ground,
        block,
        gas: { first: block.gas, start: buried?.start ?? 0 },
        time,
        charges: fires,
        buried,
        faults: rock.faults(),
        rock: rock.look,
        buildings: block.buildings,
        heard,
        standing,
        ground,
        groundSpeed,
        country: !!street().country,
        sling: street().sling,
        crane: street().crane ?? 0,
        width,
        ball: bodies
          ? {
              ...(flying ? { x: street().sling, y: citySling.y, vx: 0, vy: 0 } : bodyNow()),
              radius,
              stone: current.grid.params.tool === tools.stone,
            }
          : undefined,
      };
    },
    fits: ({ grid }) => grid.solver === 'city' && streetWidth(grid.params) === width,
    update(next) {
      alive();
      const before = current.grid.params,
        after = next.grid.params;
      current = next;
      if (
        before.detail !== after.detail ||
        before.street !== after.street ||
        before.ground !== after.ground
      ) {
        context.deferCleanup(state.free);
        context.deferCleanup(crumbs.free);
        state = build(next.grid);
        crumbs = crumbsOf(state);
        begin();
      } else if (before.tool !== after.tool) {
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
    trigger(event) {
      alive();
      events[event]?.();
    },
    restart() {
      alive();
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      let encoder = gpu.createCommandEncoder();
      if (!state.settled) {
        // Under their own weight, unbreakable and heavily damped, before the clock starts. On soil a house rocks in about
        // 3 s: damped harder or cut shorter, it is still on its way then, and sways.
        write(true);
        encoder = take(Math.ceil((state.block.ground ? 2.4 : 0.3) / state.slice), encoder);
        state.keep(encoder);
        context.submit(encoder);
        encoder = gpu.createCommandEncoder();
        state.settled = true;
        time = 0;
      }
      if (rewinding) {
        rewinding = false;
        fires = [];
        state.taken = 0;
        state.rewind(encoder);
        clearAir(encoder);
        crumbs.clear(encoder);
        context.submit(encoder);
        encoder = gpu.createCommandEncoder();
        lay();
      }
      if (fresh.length) {
        const spent = ({ strength, start }: CityCharge) => (time - start) / burnsFor(strength);
        fires = [...fresh.toReversed(), ...fires];
        while (fires.length > burning) {
          const gone = fires.reduce((most, one) => (spent(one) > spent(most) ? one : most));
          fires = fires.filter((one) => one !== gone);
        }
        fresh.forEach(wakeRound);
        fresh = [];
      }
      since += seconds;
      const { pace } = current.grid.params;
      owed = halted ? 0 : Math.min(mostSeconds, owed + seconds * (taken ? Math.max(pace, handPace) : pace));
      const slices = Math.floor(owed / state.slice + 0.05),
        step = slices * state.slice;
      owed -= step;
      // Another size grows on it slowly, as it may lie among the rubble.
      radius += Math.max(-2 * step, Math.min(2 * step, bodyRadius() - radius));
      if (flying && (flying = Math.max(0, flying - step)) === 0) {
        nextStone();
      }
      const started = time,
        once = halted
          ? []
          : [
              ...knocks.map((knock) => ['knock', knock] as const),
              ...(lights ? [['fire', [buried!.x, buried!.y]] as const] : []),
            ];
      for (const [name, place] of once) {
        write(false);
        gpu.queue.writeBuffer(uniforms.params, 64, new Float32Array(place));
        const pass = encoder.beginComputePass();
        state.run(pass, name);
        pass.end();
        context.submit(encoder);
        encoder = gpu.createCommandEncoder();
      }
      knocks = [];
      lights = false;
      write(false);
      encoder = take(slices, encoder);
      time = started + step;
      const lattice = nodes(),
        words = new ArrayBuffer(48 + 16 * burning);
      new Uint32Array(words).set([0, offset, ...lattice]);
      const f = new Float32Array(words);
      f[0] = step;
      f.set([cellMetres(), cityView.ground, time, state.block.ground, current.grid.params.dust], 4);
      // Only what still burns, packed to the front: the shader stops at the first empty one.
      fires
        .filter((one) => time - one.start <= burnsFor(one.strength))
        .forEach(({ x, y, strength, start }, k) => f.set([x, y, strength, start], 12 + 4 * k));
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
      encoder.clearBuffer(uniforms.tally, 4, readBytes - 4);
      const pass = encoder.beginComputePass();
      state.run(pass, 'stir');
      if (pushes()) {
        wind.show(pass, step, current.grid.params.humidity);
        blew = true;
      }
      if (rocked) {
        rock.show(pass);
      }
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
        go('part', 1);
        go('drift', 0, ...dust);
        // Four slopes of light, the rays of the flattest two cells wide.
        go('shine', 1, (dust[0] + 2 * dust[1]) / 8, 4 * 8);
        go('shade', 1, ...dust);
        crumbs.fly(pass);
      }
      go('publish', 0, ...lattice);
      pass.end();
      encoder.clearBuffer(uniforms.stirred);
      if (blew && !pushes()) {
        wind.still(encoder);
        blew = false;
      }
      if (rocked && !rock.moves(time)) {
        rock.rest(encoder);
        rocked = false;
      }
      const check = !reading && !halted;
      if (check) {
        encoder.copyBufferToBuffer(uniforms.tally, 0, staging, 0, readBytes);
        encoder.copyBufferToBuffer(state.pieces, 32 * (state.block.count + active), staging, readBytes, 32);
        encoder.copyBufferToBuffer(uniforms.tally, heardFrom - 4, staging, readBytes + 32, 4 + heardBytes);
      }
      context.submit(encoder);
      if (check) {
        reading = true;
        const issued = restarts,
          body = active,
          at = time,
          shown = since,
          { buildings } = state.block;
        staging.mapAsync(0x01).then(
          () => {
            reading = false;
            if (disposed) {
              return;
            }
            const read = staging.getMappedRange().slice(0);
            staging.unmap();
            const [ran, ...still] = new Uint32Array(read, 0, 1 + cityMost),
              [x, y, vx, vy] = new Float32Array(read, readBytes, 4),
              [metre] = new Int32Array(read, readBytes + 24, 1);
            if (issued !== restarts) {
              return;
            }
            heard = { at: shown, totals: new Uint32Array(read, readBytes + 36) };
            wind.heed(new Float32Array(read, readBytes + 32, 1)[0], at);
            // What leans out of its place and swings back into it does not stand up again.
            const each = buildings.map(({ count }, b) => Math.min(standing.each[b] ?? 1, still[b] / count));
            standing = {
              each,
              all:
                each.reduce((sum, own, b) => sum + own * buildings[b].count, 0) /
                buildings.reduce((sum, { count }) => sum + count, 0),
            };
            if (body === active && !flying) {
              hangs = { x: ((metre << 16) >> 16) + x, y: (metre >> 16) + y, vx, vy, at };
            }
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
        crumbs.free();
        wind.dispose();
        rock.dispose();
        owned.forEach((item) => item.destroy());
      });
    },
  };
}
