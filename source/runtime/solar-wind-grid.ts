import gasWgsl from '../fields/magnet-gas.wgsl?raw';
import lightsWgsl from '../fields/northern-lights.wgsl?raw';
import windWgsl from '../fields/solar-wind.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import {
  earthBall,
  earthMoment,
  leastPressure,
  stillGas,
  usualWind,
  waveLimit,
  windPressure,
} from '../model/solar-wind';
import { windSpace, type SolarWindReading } from '../model/solar-wind-scene';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** What draws the Earth in the wind (runtime/field-solar-wind.ts). Borrowed until the grid's next advance. */
export type SolarWindPicture = Readonly<{
  knots: GPUBuffer;
  light: GPUTexture;
  fall: GPUBuffer;
  north: GPUBuffer;
  pace: GPUBuffer;
  motes: GPUBuffer;
  /** How many motes there are: none before the wind blows. */
  streaks: number;
  /** Cells a unit. */
  cells: number;
  /** The magnet's strength to the north and away from the sun. */
  moment: readonly [number, number];
  since: number;
  reading: SolarWindReading;
}>;

const { left, right, side, pace, storm } = windSpace,
  motes = 1200,
  /** Time units the wind's motes reach back to at its start. */
  train = 15,
  /** A frame never owes more: a slow machine shows a slower wind, not another one. */
  mostSteps = 40,
  /** Steps a unit of time for a cell a unit: the chip shortens a step where waves need it. */
  hurry = 11.5,
  /** Radians a scene second that the magnet turns at most after the hand. */
  turning = 2.5,
  /** Scene seconds between two looks at the lights. */
  lookSeconds = 0.08,
  entries = {
    step: 'magnet_step',
    hold: 'magnet_hold',
    pace: 'magnet_pace',
    fall: 'wind_fall',
    north: 'wind_north',
    motes: 'wind_motes',
    light: 'wind_light',
    publish: 'wind_publish',
  } as const;
type Entry = keyof typeof entries;

async function buildSolarWindKernels(context: WebGpuContext) {
  const { gpu: module } = context.device.createShader(`${gasWgsl}\n${windWgsl}\n${lightsWgsl}`),
    names = Object.keys(entries) as Entry[],
    made = await Promise.all(
      names.map((name) =>
        context.device.gpu.createComputePipelineAsync({
          layout: 'auto',
          compute: { module, entryPoint: entries[name] },
        }),
      ),
    );
  return Object.fromEntries(names.map((name, k) => [name, made[k]])) as Record<Entry, GPUComputePipeline>;
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildSolarWindKernels> }
>();
/** The pipelines of the wind and its gas, built once a context. */
export function solarWindKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildSolarWindKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

const dark: SolarWindReading = { blows: false, storm: false, lights: 0, best: 0 };

/** The solar wind against the Earth's magnet as a grid. Nothing moves until the wind is let go. */
export async function createSolarWindAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  const { gpu } = context.device,
    kernels = await solarWindKernelsOf(context).kernels,
    cells = node.grid.size / (right - left),
    columns = node.grid.size,
    rows = Math.round(2 * side * cells),
    count = columns * rows,
    /** The longest step in time units, and in scene seconds. */
    step = 1 / (hurry * cells),
    slice = step / pace,
    owned: { destroy(): void }[] = [],
    // GPUBufferUsage: 0x80 storage, 0x40 uniform, 0x08 copy target, 0x04 copy source.
    buffer = (size: number, usage = 0x8c) => {
      const made = gpu.createBuffer({ size, usage });
      owned.push(made);
      return made;
    },
    params = buffer(64, 0x48),
    sun = buffer(32, 0x48),
    gas = [buffer(16 * count), buffer(16 * count)],
    lines = [buffer(4 * count), buffer(4 * count)],
    paced = buffer(16),
    fall = buffer(8 * 128),
    north = buffer(16),
    knots = buffer(16 * count),
    dust = buffer(24 * motes),
    // GPUTextureUsage: 0x04 texture binding, 0x08 storage.
    light = gpu.createTexture({ size: [columns, rows], format: 'rgba16float', usage: 0x04 | 0x08 }),
    bind = (name: Entry, items: Readonly<Record<number, GPUBuffer | GPUTextureView>>) =>
      gpu.createBindGroup({
        layout: kernels[name].getBindGroupLayout(0),
        entries: Object.entries(items).map(([binding, item]) => ({
          binding: Number(binding),
          resource: 'size' in item ? { buffer: item } : item,
        })),
      }),
    /** By which of the two states is the present one. */
    groups = [0, 1].map((now) => {
      const present = { 0: params, 1: gas[now], 2: lines[now], 7: sun };
      return {
        step: bind('step', { ...present, 3: gas[1 - now], 4: lines[1 - now], 5: paced }),
        // It follows the step, so the state it mends is the new one.
        hold: bind('hold', { 0: params, 2: lines[1 - now], 5: paced, 6: gas[1 - now], 7: sun }),
        pace: bind('pace', { 0: params, 5: paced }),
        fall: bind('fall', { ...present, 8: fall }),
        north: bind('north', { 7: sun, 8: fall, 9: north }),
        motes: bind('motes', { 0: params, 1: gas[now], 7: sun, 12: dust }),
        light: bind('light', { ...present, 10: knots, 11: light.createView() }),
      };
    }),
    groupsOf: Readonly<Record<Exclude<Entry, 'publish'>, readonly number[]>> = {
      step: [Math.ceil(columns / 8), Math.ceil(rows / 8)],
      hold: [Math.ceil(columns / 8), Math.ceil(rows / 8)],
      pace: [1],
      fall: [2],
      north: [1],
      motes: [Math.ceil(motes / 64)],
      light: [Math.ceil(columns / 8), Math.ceil(rows / 8)],
    };
  owned.push(light);
  let current = node,
    disposed = false,
    now = 0,
    time = 0,
    since = 0,
    owed = 0,
    rewinding = true,
    blows = false,
    /** The wind sets off with the next advance. */
    starts = false,
    /** Time units the storm still lasts. */
    stormy = 0,
    /** The way of the magnet's axis from north away from the sun, now and where the hand wants it. */
    tilt: number = windSpace.tilt,
    aim: number = windSpace.tilt,
    /** Where the hand holds: its angle round the Earth. */
    held: number | undefined,
    reading = dark,
    looked = -Infinity,
    looking = false,
    /** Rises with a Restart, which makes a look under way worthless. */
    looks = 0,
    published: Readonly<{ buffer: GPUBuffer; groups: readonly GPUBindGroup[] }> | undefined;
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const begin = () => {
    time = since = owed = stormy = 0;
    rewinding = true;
    blows = starts = false;
    tilt = aim = windSpace.tilt;
    held = undefined;
    reading = dark;
    looked = -Infinity;
    looks++;
  };
  const rewind = () => {
    now = 0;
    const still = new Float32Array(4 * count);
    for (let k = 0; k < count; k++) {
      still[4 * k] = stillGas.density;
      still[4 * k + 3] = 1.5 * stillGas.pressure;
    }
    gpu.queue.writeBuffer(gas[0], 0, still);
    gpu.queue.writeBuffer(paced, 0, new Float32Array([0, step / 8, 0, 0]));
    const encoder = gpu.createCommandEncoder();
    [lines[0], fall, north].forEach((item) => encoder.clearBuffer(item));
    context.submit(encoder);
  };
  /** Motes on their way from the sun, all still out of sight. */
  const sendMotes = (speed: number) => {
    const all = new Float32Array(6 * motes);
    for (let k = 0; k < motes; k++) {
      const back = 1 + train * Math.random();
      all.set(
        [
          left - back,
          side * (2 * Math.random() - 1),
          speed,
          0,
          1,
          1 + (back + 6 + 12 * Math.random()) / speed,
        ],
        6 * k,
      );
    }
    gpu.queue.writeBuffer(dust, 0, all);
  };
  const wind = () => {
    const { field } = current.grid.params;
    return stormy > 0
      ? {
          density: storm.density,
          speed: storm.speed,
          pressure: windPressure(storm.density, storm.speed, storm.mach),
          field: Math.min(field, storm.field),
        }
      : { ...usualWind, field };
  };
  const moment = () => {
    const strength = earthMoment * current.grid.params.magnet;
    return [strength * Math.cos(tilt), strength * Math.sin(tilt)] as const;
  };
  const write = (passed: number, offset: number) => {
    const { density, speed, pressure, field } = wind(),
      ball = earthBall(earthMoment * current.grid.params.magnet),
      words = new Float32Array(16),
      own = new Float32Array(6);
    new Uint32Array(words.buffer).set([columns, rows]);
    words.set([1 / cells, step, density, speed, pressure, field], 2);
    words.set(
      [ball.radius, ball.density, ball.pressure, ball.slip, left, -side, leastPressure, waveLimit],
      8,
    );
    gpu.queue.writeBuffer(params, 0, words);
    own.set([...moment(), passed, Math.random()]);
    new Uint32Array(own.buffer)[4] = offset;
    gpu.queue.writeBuffer(sun, 0, own);
  };
  /** Looks at the lights without holding up a frame for it. */
  const look = () => {
    const of = looks;
    looked = since;
    looking = true;
    readWords(context, north, [{ word: 0, count: 1 }])
      .then(([lights]) => {
        if (of === looks && !disposed) {
          reading = { ...reading, lights, best: Math.max(reading.best, lights) };
        }
      })
      .catch(() => {
        // The wind goes on; the panel stays as it is.
      })
      .finally(() => (looking = false));
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      for (const { x, y, holds } of pokes) {
        if (!holds) {
          held = undefined;
          continue;
        }
        const c = Math.cos(world.rotation),
          s = Math.sin(world.rotation),
          [dx, dy] = [(x - world.x) / world.size, (y - world.y) / world.size],
          earth = -left / (right - left) - 0.5,
          angle = Math.atan2(-(c * dy - s * dx), c * dx + s * dy - earth);
        if (held !== undefined) {
          // The axis goes along with the hand, the short way round.
          const by = held - angle;
          aim += by - 2 * Math.PI * Math.round(by / (2 * Math.PI));
        }
        held = angle;
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice,
    get time() {
      return time;
    },
    nodes: [columns, rows],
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
    get solarWind() {
      return {
        knots,
        light,
        fall,
        north,
        pace: paced,
        motes: dust,
        streaks: blows ? motes : 0,
        cells,
        moment: moment(),
        since,
        reading: { ...reading, blows, storm: stormy > 0 },
      };
    },
    fits: ({ grid }) => grid.solver === 'magnet-gas' && grid.size === columns,
    update(next) {
      alive();
      current = next;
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
      if (event === 'storm') {
        stormy = storm.lasts;
      }
      starts ||= !blows;
      blows = true;
    },
    restart() {
      alive();
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      if (rewinding) {
        rewind();
        rewinding = false;
      }
      if (starts) {
        sendMotes(wind().speed);
        starts = false;
      }
      since += seconds;
      const most = turning * seconds;
      tilt += Math.max(-most, Math.min(most, aim - tilt));
      owed += blows ? seconds / slice : 0;
      const steps = Math.min(mostSteps, Math.floor(owed)),
        passed = steps * step;
      owed = Math.min(1, owed - steps);
      write(passed, offset);
      stormy = Math.max(0, stormy - passed);
      const work = gpu.createCommandEncoder(),
        pass = work.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(work, 'grid.steps'),
        }),
        run = (name: Exclude<Entry, 'publish'>) => {
          pass.setPipeline(kernels[name]);
          pass.setBindGroup(0, groups[now][name]);
          pass.dispatchWorkgroups(groupsOf[name][0], groupsOf[name][1]);
        };
      for (let k = 0; k < steps; k++) {
        run('step');
        run('hold');
        run('pace');
        now = 1 - now;
      }
      if (steps > 0) {
        run('fall');
        run('north');
        run('motes');
      }
      run('light');
      if (published?.buffer !== outputs) {
        published = {
          buffer: outputs,
          groups: gas.map((item) => bind('publish', { 0: params, 1: item, 7: sun, 13: outputs })),
        };
      }
      pass.setPipeline(kernels.publish);
      pass.setBindGroup(0, published.groups[now]);
      pass.dispatchWorkgroups(Math.ceil(columns / 8), Math.ceil(rows / 8));
      pass.end();
      context.submit(work);
      if (steps > 0 && !looking && since - looked >= lookSeconds) {
        look();
      }
      time += steps * slice;
      return steps;
    },
    body: () => undefined,
    inspect() {
      alive();
      return {
        current: gas[now],
        previous: gas[1 - now],
        third: lines[now],
        meanSquare: paced,
        medium: knots,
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
