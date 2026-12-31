import exhaustWgsl from '../fields/loco-exhaust.wgsl?raw';
import streamWgsl from '../fields/loco-stream.wgsl?raw';
import { locoSizes } from '../model/loco-sizes';
import { airPump } from '../model/steam-run';
import { createLocoChimney, stack, stackShared } from './loco-chimney';
import { layPressure, pressureEntries, pressureShared } from './loco-pressure';
import { steamPictureConstants } from './steam-grid';
import type { WebGpuContext } from './webgpu-context';

const { chimney, nozzle, smokebox, boiler } = locoSizes,
  /** The box of air, from the bank's foot up: cells along x, y and z, where among them the rim is, how wide the ones there are, and
   * by which share of that each next one is wider, before and after the rim on each axis. */
  air = {
    cells: [192, 112, 64],
    rim: [168, 32, 32],
    fine: 0.085,
    before: [0.0256, 0.079, 0.15],
    after: [0.09, 0.084, 0.15],
  } as const,
  seconds = 1 / 60,
  /** Steps a picture takes at most; beyond, the cloud falls behind. */
  mostSteps = 4,
  /** And the chimney's own, which are shorter and as far behind as the picture. */
  stackSeconds = seconds / stack.steps,
  mostStacked = stack.steps * (mostSteps + 2);

/** Where a place counted in cells along an axis is, in metres from the rim. */
export const placed = (axis: number, cell: number) => {
  const q = cell - air.rim[axis];
  return air.fine * q * (1 + 0.5 * (q < 0 ? air.before : air.after)[axis] * Math.abs(q));
};
/** Through all the grids and back, in each step: after one alone the wind still makes smoke round a hard blast. */
const rounds = 2,
  /** The cells round the blast, where the wind changes most from step to step, are gone over some more, both colours each. */
  blast = { from: [148, 28, 20], cells: [32, 60, 24], again: 6 },
  /** The first part of the blast, from the same corner. Only the fast air at the mouth needs the shorter step. */
  jet = { cells: [32, 24, 24], again: 2 };

/** Small eddies in a cube that repeats, `side` places along each side: a turning field without sources, about 1 strong. */
function smallEddies(side: number, cells: number) {
  const wide = side / cells,
    chance = Float32Array.from({ length: 3 * cells ** 3 }, (_, k) => {
      const x = Math.sin((k + 1) * 12.9898) * 43758.5453;
      return 2 * (x - Math.floor(x)) - 1;
    }),
    potential = Array.from({ length: 3 }, (_, part) =>
      Float32Array.from({ length: side ** 3 }, (_, n) => {
        const at = [n % side, Math.floor(n / side) % side, Math.floor(n / side ** 2)].map((v) => v / wide),
          low = at.map(Math.floor),
          share = at.map((v, axis) => {
            const f = v - low[axis];
            return f * f * f * (f * (6 * f - 15) + 10);
          });
        let sum = 0;
        for (let c = 0; c < 8; c++) {
          const step = [c & 1, (c >> 1) & 1, c >> 2],
            [x, y, z] = low.map((v, axis) => (v + step[axis]) % cells);
          sum +=
            chance[3 * ((z * cells + y) * cells + x) + part] *
            step.reduce((w, s, axis) => w * (s ? share[axis] : 1 - share[axis]), 1);
        }
        return sum;
      }),
    ),
    bytes = new Int8Array(4 * side ** 3);
  for (let n = 0; n < side ** 3; n++) {
    const at = [n % side, Math.floor(n / side) % side, Math.floor(n / side ** 2)],
      slope = (part: number, axis: number) => {
        const [a, b] = [1, -1].map((s) => {
          const q = [...at];
          q[axis] = (q[axis] + s + side) % side;
          return potential[part][(q[2] * side + q[1]) * side + q[0]];
        });
        return ((a - b) * wide) / 2;
      };
    [slope(2, 1) - slope(1, 2), slope(0, 2) - slope(2, 0), slope(1, 0) - slope(0, 1)].forEach(
      (v, k) => (bytes[4 * n + k] = Math.max(-127, Math.min(127, 40 * v))),
    );
  }
  return bytes;
}

const vector = (values: readonly number[]) => `vec3f(${values.join(', ')})`;
/**
 * Where steam comes out beside the chimney: the middle of the safety valves, the whistle, the
 * injector's overflow, the glands of the piston rods, and under each end of the cylinders its cock, in the order of `steamNames`.
 */
const outlets = [
  [(locoSizes.safety[0] + locoSizes.safety[1]) / 2, 4.44, 0],
  [locoSizes.whistle, 4.54, 0],
  [0.75, 0.8, 1.12],
  ...[locoSizes.rear, locoSizes.front].flatMap(({ cylinder, z }) =>
    [z, -z].map((side) => [cylinder - 0.7, locoSizes.axis, side]),
  ),
  ...[locoSizes.rear, locoSizes.front].flatMap(({ cylinder, bore, z }) =>
    [z, -z].flatMap((side) =>
      [0.4, -0.4].map((end) => [cylinder + end, locoSizes.axis - bore / 2 - 0.19, side]),
    ),
  ),
];
/** What both shaders of the exhaust are given in front of themselves. */
export const exhaustShared = `const MOUTH = ${vector([chimney.at, chimney.top, 0])}; // the middle of the chimney's rim
const OPENING: f32 = ${chimney.topRadius}; // the chimney's radius there
const WAIST_AT: f32 = ${chimney.choke}; // where the jet has come to fill the bore
const WAIST: f32 = ${chimney.chokeRadius};
const NOZZLE_AT: f32 = ${nozzle.y};
const JET: f32 = ${nozzle.radius};
const SMOKEBOX = vec4f(${smokebox.from}, ${smokebox.to}, ${smokebox.floor}, ${boiler.axis + smokebox.radius}); // tube ends, door, floor and ceiling
const TRAIN_CAB = ${vector([...locoSizes.cab.roof, locoSizes.cab.top])}; // its roof's ends and height
const TRAIN_TANK = vec2f(${locoSizes.tenderEnd}, ${locoSizes.tank.top});
const SMOKEBOX_MIDDLE: f32 = ${boiler.axis};
const OUTLETS = ${outlets.length};
const GENERATOR = ${vector(locoSizes.generator)}; // the mouth of its pipe
const PUMP = ${vector([14.9, 4.25, -0.62])}; // that of the far air pump
const PUMP_BLOWS = ${airPump.blows.toFixed(2)}; // s in each stroke
const OUTLET_PLACES = array<vec3f, OUTLETS>(${outlets.map(vector).join(', ')});
const AIR_CELLS = ${vector(air.cells)};
const AIR_RIM = ${vector(air.rim)};
const AIR_FINE: f32 = ${air.fine};
const AIR_BEFORE = ${vector(air.before)};
const AIR_AFTER = ${vector(air.after)};
const AIR_STEP: f32 = ${seconds};
${stackShared}${streamWgsl}`;

const entries = {
  stream_on: [0, 1, 2, 3, 9, 22],
  ...pressureEntries,
  start_blast: [0, 1, 4, 6, 9, 10, 15, 22, 24],
  wind_ride: [0, 1, 4, 9, 10, 15, 18, 22],
  wind_back: [0, 1, 4, 9, 10, 11, 15, 18],
  wind_mend: [0, 1, 4, 9, 10, 11, 12, 15, 18, 22, 24],
  still: [1, 4, 5, 6, 7, 9, 11, 15, 22, 24],
  crowd: [4, 9, 12, 15],
  crowd_new: [19],
  crowd_near: [0, 15, 18, 19, 20, 21],
  smoke_ride: [0, 1, 9, 10, 12, 15, 18, 20, 23],
  smoke_back: [0, 1, 9, 10, 12, 13, 15, 18, 20],
  smoke_mend: [0, 1, 4, 9, 10, 12, 13, 15, 18, 20, 23, 26],
  show: [0, 1, 9, 10, 12, 14, 15, 16, 17, 18, 20, 26],
  light: [9, 12, 15, 18],
} as const;
type Entry = keyof typeof entries;

export type LocoExhaust = Awaited<ReturnType<typeof createLocoExhaust>>;
/** The exhaust in the air round the chimney and behind it, on the chip; `sun` is the way to the sun. */
export async function createLocoExhaust(shared: WebGpuContext, sun: readonly number[]) {
  const { gpu } = shared.device,
    owned: { destroy(): void }[] = [],
    own = <Item extends { destroy(): void }>(item: Item) => {
      owned.push(item);
      return item;
    },
    // GPUBufferUsage as numbers: STORAGE, UNIFORM, COPY_SRC and COPY_DST; GPUTextureUsage: to sample, to write, to copy out.
    buffer = (size: number, usage = 0x80 | 0x04 | 0x08) => own(gpu.createBuffer({ size, usage })),
    volume = (size: readonly number[]) =>
      own(
        gpu.createTexture({
          size: [...size],
          dimension: '3d',
          format: 'rgba16float',
          usage: 0x04 | 0x08 | 0x01,
        }),
      ),
    /** A slot for each step of a picture, one for `show`, then one for each of the chimney's steps and one for its `show`. */
    asked = buffer(256 * (mostSteps + 1 + mostStacked + 1), 0x40 | 0x08),
    stream = buffer(4 * 8 + 48 * outlets.length),
    smoothly = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    repeating = gpu.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      addressModeW: 'repeat',
    }),
    eddySide = 64,
    eddies = own(
      gpu.createTexture({
        size: [eddySide, eddySide, eddySide],
        dimension: '3d',
        format: 'rgba8snorm',
        usage: 0x04 | 0x02,
      }),
    ),
    head = [steamPictureConstants, exhaustShared, `const SUN_WAY = ${vector(sun)};`].join('\n'),
    { gpu: module } = shared.device.createShader([head, pressureShared, exhaustWgsl].join('\n')),
    pipelines = Object.fromEntries(
      await Promise.all(
        (Object.keys(entries) as Entry[]).map(async (entryPoint) => [
          entryPoint,
          await gpu.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } }),
        ]),
      ),
    ) as Record<Entry, GPUComputePipeline>,
    { cells: sizes } = air,
    fine = sizes.map((side) => 2 * side),
    blocks = sizes.map((side) => side / 4),
    [wind, rode, pushed, lights] = Array.from({ length: 4 }, () => volume(sizes)),
    /** The load now, that of a step ago, and room for the next one. */
    smokes = [volume(fine), volume(fine), volume(fine)],
    shown = volume(fine),
    [crowded, near] = [volume(blocks), volume(blocks)],
    press = own(
      layPressure(gpu, {
        cells: sizes,
        placed: (axis, cell) => placed(axis, cell) + [chimney.at, chimney.top, 0][axis],
        // The floor is closed.
        outside: [
          [true, true],
          [false, true],
          [true, true],
        ],
        blast: blast.from,
      }),
    ),
    // INDIRECT besides.
    work = buffer(36, 0x80 | 0x04 | 0x100),
    [busy, rests] = [0, 1].map(() => buffer(4 * blocks[0] * blocks[1] * blocks[2])),
    /** Two numbers for each 4 by 4 by 4 of the smoke's cells. */
    tiles = buffer((8 * sizes[0] * sizes[1] * sizes[2]) / 8),
    groups = new Map<string, GPUBindGroup>();
  gpu.queue.writeTexture(
    { texture: eddies },
    smallEddies(eddySide, 16),
    { bytesPerRow: 4 * eddySide, rowsPerImage: eddySide },
    [eddySide, eddySide, eddySide],
  );

  /** Which of the loads is the newest. */
  let now = 0;
  smokes.forEach((one, k) => (one.label = `${k}`));
  const chimneys = await createLocoChimney(gpu, head, volume, {
    asked,
    stream,
    ending: smoothly,
    repeating,
    eddies,
    wind,
    lights,
    smoke: () => smokes[now],
  });
  let machineNow: GPUBuffer | undefined,
    built = false,
    /** Scene seconds of the last step, of the chimney's last one, and of the last picture. */
    done = 0,
    stacked = 0,
    last = -1;
  /** Group for an entry; `slot` picks the step's own numbers or the level of the pressure. */
  const group = (name: Entry, machine: GPUBuffer, ring: GPUBuffer, slot: number) => {
    const key = `${name} ${slot} ${now} ${chimneys.now}`;
    let made = groups.get(key);
    if (!made) {
      const leveled = ['start_blast', 'still'].includes(name) || name in pressureEntries,
        of: Readonly<Record<number, GPUBindingResource>> = {
          0: { buffer: asked, offset: leveled ? 0 : 256 * slot, size: 16 },
          1: { buffer: machine },
          2: { buffer: ring },
          3: { buffer: stream },
          4: { buffer: stream },
          ...press.resources(leveled ? slot : 0),
          9: smoothly,
          10: wind.createView(),
          11: (name === 'wind_mend' ? pushed : rode).createView(),
          12: (name === 'light' ? shown : smokes[now]).createView(),
          13: smokes[(now + (name === 'smoke_back' ? 2 : 1)) % 3].createView(),
          14: smokes[(now + 1) % 3].createView(),
          16: eddies.createView(),
          17: repeating,
          19: { buffer: work },
          20: { buffer: busy },
          21: { buffer: rests },
          26: { buffer: tiles },
          22: chimneys.wind.createView(),
          23: chimneys.smoke.createView(),
          18: (name === 'crowd_near' ? crowded : near).createView(),
          15: {
            start_blast: rode,
            wind_ride: rode,
            wind_back: pushed,
            wind_mend: rode,
            still: wind,
            smoke_ride: smokes[(now + 2) % 3],
            smoke_back: smokes[(now + 1) % 3],
            smoke_mend: smokes[(now + 2) % 3],
            crowd: crowded,
            crowd_near: near,
            show: shown,
            light: lights,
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
  return {
    /** What the picture reads: how much light a metre stops by drops and by soot, the share of exhaust, and how much the nearest cells toward the sun take from the light. */
    shown,
    lights,
    /** Smokebox and chimney, whose finer cells hold what is in there. */
    chimney: chimneys,
    eddies,
    stream,
    wind,
    smokes,
    work,
    /** Which of `smokes` is the newest. */
    get now() {
      return now;
    },
    /** Carries the exhaust on to `since`, scene seconds; it begins anew when that goes back. */
    step(encoder: GPUCommandEncoder, machine: GPUBuffer, ring: GPUBuffer, since: number) {
      if (machine !== machineNow) {
        machineNow = machine;
        groups.clear();
        last = -1;
      }
      if (since === last) {
        return;
      }
      const fresh = last < 0 || since < last;
      last = since;
      if (fresh) {
        done = stacked = since - 2 * seconds;
        encoder.clearBuffer(press.pressure);
        chimneys.clear(encoder);
      }
      let steps = Math.floor((since - done) / seconds + 1e-6);
      if (steps > mostSteps) {
        done = stacked = since - mostSteps * seconds;
        steps = mostSteps;
      }
      const began = done,
        ask = (slot: number, ...values: number[]) =>
          gpu.queue.writeBuffer(asked, 256 * slot, new Float32Array(values));
      for (let k = 0; k < steps; k++) {
        ask(k, since - done - (k + 1) * seconds, +fresh, 0, 0);
      }
      done += steps * seconds;
      ask(mostSteps, 0, 0, Math.min(1, (since - done) / seconds), since % 1000);
      const pass = encoder.beginComputePass(),
        take = (name: Entry, slot: number) => {
          pass.setPipeline(pipelines[name]);
          pass.setBindGroup(0, group(name, machine, ring, slot));
        },
        /** Only where exhaust is. */
        busily = (name: Entry, slot: number) => {
          take(name, slot);
          pass.dispatchWorkgroupsIndirect(work, 0);
        },
        go = (name: Entry, slot: number, size: readonly number[]) => {
          take(name, slot);
          pass.dispatchWorkgroups(...(size.map((side) => Math.ceil(side / 4)) as [number, number, number]));
        },
        { local } = press,
        settleBlast = ({ cells, again }: Readonly<{ cells: readonly number[]; again: number }>, from = 0) => {
          for (let n = from; n < 2 * again; n++) {
            go('sweep', local + (n % 2), [cells[0] / 2, cells[1], cells[2]]);
          }
        },
        /** The chimney's steps up to `until`, s. */
        stackTo = (until: number) => {
          while (stacked < until - 1e-6 && taken < mostStacked) {
            const slot = mostSteps + 1 + taken;
            stacked += stackSeconds;
            ask(slot, since - stacked, +(fresh && !taken), 0, stacked % 1000);
            taken++;
            go('stream_on', slot, [1, 1, 1]);
            chimneys.step(pass, machine, slot);
          }
        };
      let taken = 0;
      if (!built) {
        built = true;
        press.build(go);
      }
      if (fresh) {
        // All of it, once: what was there goes.
        go('crowd_new', 0, [1, 1, 1]);
        go('crowd_near', 0, blocks);
      }
      for (let k = 0; k < steps; k++) {
        // Where the air's step begins, the chimney has come as far: what comes out of it within the step is in there now.
        stackTo(Math.max(began + k * seconds, stacked + (fresh && !k ? stackSeconds : 0)));
        // One more face on each high side for the divergence, rounded up to whole workgroups.
        go(
          'start_blast',
          local,
          jet.cells.map((side) => side + 4),
        );
        go('pile', local, jet.cells);
        settleBlast(jet);
        go('still', local, jet.cells);
        go('wind_ride', k, sizes);
        go('wind_back', k, sizes);
        go('wind_mend', k, sizes);
        go('pile', 0, sizes);
        press.solve(go, rounds);
        // The first colour has just been swept.
        settleBlast(blast, 1);
        go('still', 0, sizes);
        busily('smoke_ride', k);
        busily('smoke_back', k);
        busily('smoke_mend', k);
        now = (now + 2) % 3;
        // At once, so that every step knows where the smoke is now, however many fall into a picture.
        go('crowd', 0, blocks);
        go('crowd_new', 0, [1, 1, 1]);
        go('crowd_near', k, blocks);
      }
      const moment = since - seconds,
        slot = mostSteps + 1 + mostStacked;
      stackTo(moment);
      ask(slot, 0, 0, Math.max(0, 1 - (stacked - moment) / stackSeconds), since % 1000);
      chimneys.show(pass, machine, slot);
      busily('show', mostSteps);
      if (steps) {
        go('light', 0, sizes);
      }
      pass.end();
    },
    dispose() {
      shared.deferCleanup(() => {
        owned.forEach((one) => one.destroy());
        chimneys.dispose();
      });
    },
  };
}
