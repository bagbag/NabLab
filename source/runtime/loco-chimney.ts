import chimneyWgsl from '../fields/loco-chimney.wgsl?raw';
import { locoSizes } from '../model/loco-sizes';
import { layPressure, pressureEntries, pressureShared } from './loco-pressure';

const { chimney, nozzle, smokebox } = locoSizes,
  /** m that a cell is wide. */
  fine = 0.03,
  /** Of the box over the smokebox's length and width, from under its floor to a metre over the rim; the walls and the pressure
   * are only in the part of it that ends with one row of open air over the rim. */
  cells = [64, 120, 80],
  under = [64, 88, 80],
  low = [smokebox.from, chimney.top - fine * (under[1] - 1), (-fine * cells[2]) / 2],
  /** Where gas comes in: the tubes' ends, from, to, and to both sides. */
  come = [low[1] + 5 * fine, low[1] + 50 * fine, 23 * fine],
  /** Steps for each one of the air outside. */
  steps = 4,
  /** Times through all the grids of the pressure in each: it begins with that of the step before. */
  rounds = 1,
  /** Bricks of cells in the whole box. */
  bricks = [cells[0] / 8, cells[1] / 4, cells[2] / 4] as const;
/** m² that the cells of the nozzle's mouth take. */
const jetArea = (() => {
  let count = 0;
  for (let i = 0; i < cells[0]; i++) {
    for (let k = 0; k < cells[2]; k++) {
      count += +(
        Math.hypot(low[0] + fine * (i + 0.5) - chimney.at, low[2] + fine * (k + 0.5)) < nozzle.radius
      );
    }
  }
  return count * fine ** 2;
})();
const vector = (values: readonly number[]) => `vec3f(${values.join(', ')})`;

export const stack = { cells, under, steps, fine, low };
/** What the shaders are told of the chimney's cells. */
export const stackShared = `const STACK_FINE: f32 = ${fine};
const STACK_CELLS = ${vector(cells)};
const STACK_WIND = vec3i(${under.join(', ')});
const STACK_LOW = ${vector(low)};
const STACK_STEP: f32 = AIR_STEP / ${steps};
const BELL_AT: f32 = ${chimney.bell};
const BELL: f32 = ${chimney.bellRadius};
const BELL_HALF: f32 = ${chimney.chokeRadius + 0.32 * (chimney.bellRadius - chimney.chokeRadius)}; // half way up to the waist
const STACK_COME = ${vector(come)};
const STACK_COME_AREA: f32 = ${(come[1] - come[0]) * 2 * come[2]};
const JET_AREA: f32 = ${jetArea};
const STACK_BRICKS = ${bricks[0] * bricks[1] * bricks[2]}u;
`;

/** The passes that go over the finest cells do so brick by brick. */
const finest = { pile: 'pile_in', sweep: 'sweep_in', gather: 'gather_in', spread: 'spread_in' } as const,
  { pile: _, ...coarser } = pressureEntries;
const entries = {
  ...coarser,
  brick: [24, 27, 28],
  pile_in: [5, 7, 8, 11, 24, 26],
  sweep_in: [5, 6, 7, 8, 24, 26],
  gather_in: [5, 6, 7, 8, 24, 26],
  spread_in: [5, 6, 7, 24, 26],
  still_in: [0, 4, 5, 6, 7, 11, 15, 16, 17, 24, 26],
  wind_ride: [0, 1, 4, 9, 10, 15, 16, 17, 18, 24, 26, 29],
  wind_back: [0, 10, 11, 9, 15, 24, 26, 29],
  wind_mend: [0, 4, 9, 10, 11, 15, 16, 17, 24, 26, 29],
  smoke_ride: [0, 1, 4, 9, 10, 12, 15, 16, 17, 18, 19, 26, 29],
  smoke_back: [0, 9, 12, 13, 15, 26, 29],
  smoke_mend: [0, 1, 4, 9, 12, 13, 15, 16, 17, 19, 26, 29],
  show: [0, 1, 9, 10, 12, 14, 15, 18, 20, 26],
} as const;
type Entry = keyof typeof entries;

/** Groups of 4 by 4 by 4 that cover so many cells. */
const inFours = (size: readonly number[]) =>
  size.map((side) => Math.ceil(side / 4)) as [number, number, number];

/** The exhaust in smokebox and chimney and just over the rim; `head` stands in front of the shader. */
export async function createLocoChimney(
  gpu: GPUDevice,
  head: string,
  volume: (size: readonly number[]) => GPUTexture,
  shared: Readonly<{
    asked: GPUBuffer;
    stream: GPUBuffer;
    ending: GPUSampler;
    repeating: GPUSampler;
    eddies: GPUTexture;
    wind: GPUTexture;
    lights: GPUTexture;
    /** The air's newest load. */
    smoke: () => GPUTexture;
  }>,
) {
  const module = gpu.createShaderModule({ code: [head, pressureShared, chimneyWgsl].join('\n') }),
    pipelines = Object.fromEntries(
      await Promise.all(
        (Object.keys(entries) as Entry[]).map(async (entryPoint) => [
          entryPoint,
          await gpu.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } }),
        ]),
      ),
    ) as Record<Entry, GPUComputePipeline>,
    press = layPressure(gpu, {
      cells: under,
      placed: (axis, cell) => low[axis] + fine * cell,
      outside: [
        [false, false],
        [false, true],
        [false, false],
      ],
    }),
    [wind, rode, pushed] = [0, 1, 2].map(() => volume(under)),
    smokes = [0, 1, 2].map(() => volume(cells)),
    shown = volume(cells),
    list = gpu.createBuffer({ size: 8 * bricks[0] * bricks[1] * bricks[2], usage: 0x80 }),
    counted = gpu.createBuffer({ size: 8, usage: 0x80 | 0x04 }),
    groups = new Map<string, GPUBindGroup>();
  let ways: GPUBuffer | undefined;
  let now = 0;
  const group = (name: Entry, machine: GPUBuffer | undefined, slot: number) => {
    const air = shared.smoke(),
      key = `${name} ${slot} ${now} ${air.label}`;
    let made = groups.get(key);
    if (!made) {
      const leveled = name in pressureEntries || (Object.values(finest) as string[]).includes(name),
        of: Readonly<Record<number, GPUBindingResource>> = {
          0: { buffer: shared.asked, offset: leveled ? 0 : 256 * slot, size: 16 },
          // What is built at the start does not ask for it.
          1: { buffer: machine as GPUBuffer },
          4: { buffer: shared.stream },
          ...press.resources(leveled ? slot : 0),
          9: shared.ending,
          10: wind.createView(),
          11: (name === 'wind_mend' ? pushed : rode).createView(),
          12: smokes[now].createView(),
          13: smokes[(now + (name === 'smoke_back' ? 2 : 1)) % 3].createView(),
          14: smokes[(now + 1) % 3].createView(),
          16: shared.eddies.createView(),
          17: shared.repeating,
          18: shared.wind.createView(),
          19: air.createView(),
          20: shared.lights.createView(),
          26: { buffer: list },
          27: { buffer: list },
          28: { buffer: counted },
          29: { buffer: ways as GPUBuffer },
          15: {
            wind_ride: rode,
            wind_back: pushed,
            wind_mend: rode,
            still_in: wind,
            smoke_ride: smokes[(now + 2) % 3],
            smoke_back: smokes[(now + 1) % 3],
            smoke_mend: smokes[(now + 2) % 3],
            show: shown,
          }[name as 'show']?.createView(),
        };
      made = gpu.createBindGroup({
        layout: pipelines[name].getBindGroupLayout(0),
        entries: entries[name].map((binding) => ({ binding, resource: of[binding] })),
      });
      groups.set(key, made);
    }
    return made;
  };
  const go = (
    pass: GPUComputePassEncoder,
    name: Entry,
    machine: GPUBuffer | undefined,
    slot: number,
    ...times: readonly [number, number?, number?]
  ) => {
    pass.setPipeline(pipelines[name]);
    pass.setBindGroup(0, group(name, machine, slot));
    pass.dispatchWorkgroups(...times);
  };
  // What is solid and which bricks have anything to do never changes: once, here.
  const read = gpu.createBuffer({ size: 8, usage: 0x01 | 0x08 }),
    encoder = gpu.createCommandEncoder(),
    pass = encoder.beginComputePass();
  press.build((name, slot, size) => go(pass, name, undefined, slot, ...inFours(size)));
  go(pass, 'brick', undefined, 0, ...bricks);
  pass.end();
  encoder.copyBufferToBuffer(counted, 0, read, 0, 8);
  gpu.queue.submit([encoder.finish()]);
  await read.mapAsync(1);
  const [flowing, carrying] = new Uint32Array(read.getMappedRange());
  [read, counted].forEach((one) => one.destroy());
  // As for `ways_of`: 128 cells to a brick, two ways of 3 half numbers for each of a cell's faces or for the cell.
  ways = gpu.createBuffer({ size: 4 * 128 * 3 * Math.max(3 * flowing, carrying), usage: 0x80 });
  return {
    wind,
    /** What the picture reads: what a metre stops by drops and by soot, and what stands between a place and the sun and the sky. */
    shown,
    /** The newest load, and which of its three places it has. */
    get smoke() {
      return smokes[now];
    },
    get now() {
      return now;
    },
    /** One of its steps, told by `slot` of `asked`. */
    step(pass: GPUComputePassEncoder, machine: GPUBuffer, slot: number) {
      const flow = (name: Entry, at = slot) => go(pass, name, machine, at, flowing),
        carry = (name: Entry) => go(pass, name, machine, slot, carrying);
      flow('wind_ride');
      flow('wind_back');
      flow('wind_mend');
      flow('pile_in', 0);
      press.solve((name, at, size) => {
        // The first two slots are the finest grid's.
        if (at < 2) {
          flow(finest[name as keyof typeof finest], at);
        } else {
          go(pass, name, machine, at, ...inFours(size));
        }
      }, rounds);
      flow('still_in');
      carry('smoke_ride');
      carry('smoke_back');
      carry('smoke_mend');
      now = (now + 2) % 3;
    },
    show: (pass: GPUComputePassEncoder, machine: GPUBuffer, slot: number) =>
      go(pass, 'show', machine, slot, carrying),
    /** What it holds is not worth keeping: another machine, or time went back. */
    clear(encoder: GPUCommandEncoder) {
      groups.clear();
      encoder.clearBuffer(press.pressure);
    },
    dispose() {
      press.destroy();
      list.destroy();
      ways?.destroy();
    },
  };
}
