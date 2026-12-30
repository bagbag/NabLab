import flowWgsl from '../fields/loco-flow.wgsl?raw';
import waysWgsl from '../fields/loco-ways.wgsl?raw';
import { bentWay, boreAt, locoRoomsWgsl, locoSeams } from '../model/loco-rooms';
import { locoSizes, locoSizeWords } from '../model/loco-sizes';
import { locoWords } from '../model/loco-stuff';
import { steamNames } from '../model/steam-scene';
import { steamPictureConstants } from './steam-grid';
import type { WebGpuContext } from './webgpu-context';

/** The solved cells of both units side by side, as in fields/loco-flow.wgsl, and the dots that ride on their flow. */
export const steamFlow = {
  size: [256, 216],
  /** The first column of each unit; its cylinder's middle is 56 on. The row of the valves' seats. */
  first: [0, 144],
  seat: 104,
  cell: 0.01,
  /** Dots to a m², and how many there can be. */
  dense: 1800,
  dots: 16384,
  /** Bytes of one `Dot`. */
  bytes: 144,
  /** Places of a trail, and s of shown time from one to the next; one dot in so many shows all of it. */
  trail: 12,
  mark: 0.011,
  leads: 4,
  /** s of real time that the eye adds up. */
  exposure: 1 / 15,
  /** Places along the drawn middle line of each pipe. */
  points: 192,
  /** Places across a seam at which its flow is handed to the pipe. */
  across: 33,
} as const;
const { size, dense, points } = steamFlow,
  cells = size[0] * size[1],
  /** With those of the two coarser levels. */
  all = cells + cells / 4 + cells / 16,
  crowds = cells / 16 + 20 + 4 * 3 * 90,
  pipes = ['dry', 'live', 'receiver', 'exhaust'] as const,
  units = [locoSizes.rear, locoSizes.front],
  /** What both units take in the cut, from the cylinder and from the rail: there chance looks for places. */
  boxes = [
    [-0.56, 0.47, 0.88, 2.14],
    [-0.56, 0.3, 0.56, 2.45],
  ];

/** The pipes' middle lines with half their bore, `points` places each evenly along them; their lengths, and m to each seam. */
function layLines() {
  const values = new Float32Array(4 * points * pipes.length),
    seams = locoSeams.map(() => 0),
    long = pipes.map((name, k) => {
      const corners = bentWay(name),
        parts = corners
          .slice(1)
          .map(([x, y, z], n) => Math.hypot(x - corners[n][0], y - corners[n][1], z - corners[n][2])),
        whole = parts.reduce((sum, part) => sum + part, 0);
      for (let j = 0, n = 0, before = 0; j < points; j++) {
        const at = (j / (points - 1)) * whole;
        while (n < parts.length - 1 && at > before + parts[n]) {
          before += parts[n++];
        }
        const t = Math.min(1, (at - before) / parts[n]);
        const place = corners[n].map((c, axis) => c + t * (corners[n + 1][axis] - c));
        values.set([...place, boreAt(name, place)], 4 * (k * points + j));
      }
      locoSeams.forEach(({ pipe, unit, x }, s) => {
        if (pipe !== name) {
          return;
        }
        // The place nearest to the unit where the line passes the seam.
        const at = (j: number) => values[4 * (k * points + j)] - units[unit].cylinder - x,
          passes = Array.from({ length: points - 1 }, (_, j) => j).filter((j) => at(j) * at(j + 1) <= 0),
          j = pipe === 'live' ? passes.at(-1)! : pipe === 'exhaust' ? passes[0] : passes[0];
        seams[s] = ((j + at(j) / (at(j) - at(j + 1))) / (points - 1)) * whole;
      });
      return whole;
    });
  return { values, long, seams };
}

/**
 * The steam inside (fields/loco-flow.wgsl). It takes pistons' and valves' places from `places` and from `seen` the kg of
 * each strip and the pipes' m/s. `dots` is what the picture draws, `eased` what it colours by in place of `seen`.
 */
export async function createLocoFlow(shared: WebGpuContext) {
  const { gpu } = shared.device,
    { values, long, seams } = layLines(),
    list = (type: string, numbers: readonly number[]) =>
      `array<${type}, ${numbers.length}>(${numbers.map((n) => (type === 'f32' ? n.toFixed(5) : `${n}`)).join(', ')})`,
    pairs = (from: number) =>
      `array<vec2f, 2>(${boxes.map((box) => `vec2f(${box[from].toFixed(3)}, ${box[from + 1].toFixed(3)})`).join(', ')})`,
    /** m along each pipe between which it is not solved. */
    from = [0, 0, seams[1], seams[3]],
    to = [long[0], seams[0], seams[2], long[3]],
    /** m² of all the places that `anywhere` draws from. */
    room =
      boxes.reduce((sum, [left, low, right, high]) => sum + (right - left) * (high - low), 0) +
      2 * 2 * (locoSizes.valve.port + 0.004) * 0.1 +
      pipes.reduce((sum, name, k) => sum + (to[k] - from[k]) * 2 * locoSizes.bores[name], 0),
    module = gpu.createShaderModule({
      code: [
        steamPictureConstants,
        locoSizeWords,
        locoWords,
        locoRoomsWgsl,
        `const TRAIL = ${steamFlow.trail}u; const MARK = ${steamFlow.mark}; const LEADS = ${steamFlow.leads}u;`,
        `const WAY_POINTS = ${points}u; const WAY_LONG = ${list('f32', long)};`,
        `const PIPE_FROM = ${list('f32', from)}; const PIPE_TO = ${list('f32', to)};`,
        `const SEAM_PIPE = ${list(
          'u32',
          locoSeams.map(({ pipe }) => pipes.indexOf(pipe)),
        )};`,
        `const SEAM_X = ${list(
          'f32',
          locoSeams.map(({ x }) => x),
        )};`,
        `const SEAM_COLUMN = ${list(
          'u32',
          locoSeams.map(({ x, unit }) => steamFlow.first[unit] + 56 + Math.round(x / steamFlow.cell)),
        )};`,
        `const SEAM_WAY = ${list(
          'f32',
          locoSeams.map((seam) => seam.along),
        )};`,
        `const SEAM_PLACES = ${steamFlow.across}u;`,
        `const SEAM_SIDE = ${list(
          'f32',
          locoSeams.map(({ side, along }) => side * along),
        )};`,
        `const SEAM_ALONG = ${list('f32', seams)};`,
        `const BOX_LOW = ${pairs(0)}; const BOX_HIGH = ${pairs(2)};`,
        `const DENSE = ${dense}.0; const CROWDS = ${crowds}u; const ANYWHERE = ${room.toFixed(5)};`,
        `const FILL = ${((dense * room) / steamFlow.dots).toFixed(5)}; const COMES = 40.0; const CALMS = 0.25;`,
        `const SWEEPS = 80u; const RELAX = 1.8;`,
        waysWgsl,
        flowWgsl,
      ].join('\n'),
    }),
    // GPUBufferUsage as numbers: STORAGE, UNIFORM, COPY_SRC and COPY_DST; 4 is the compute stage.
    layout = gpu.createBindGroupLayout({
      entries: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((binding) => ({
        binding,
        visibility: 4,
        buffer: {
          type: binding === 0 ? 'uniform' : [1, 2, 7].includes(binding) ? 'read-only-storage' : 'storage',
        },
      })),
    }),
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    /** Workgroups of 8 × 8 over the cells of a level, half as wide where only every other cell is done. */
    over = (level: number, half = 1) =>
      [size[0] / 8 / 2 ** level / half, size[1] / 8 / 2 ** level].map(Math.ceil),
    kernels = {
      walls: over(0),
      hear: [1],
      keep: over(0),
      linger: over(0),
      count: [Math.ceil(crowds / 64)],
      move_metal: [1],
      shape: over(0),
      halve_0: over(1),
      halve_1: over(2),
      carry: over(0),
      swell: [2],
      owe: over(0),
      smooth_0_0: over(0, 2),
      smooth_0_1: over(0, 2),
      smooth_1_0: over(1, 2),
      smooth_1_1: over(1, 2),
      coarser_0: over(1),
      coarser_1: over(2),
      coarsest: [2],
      finer_1: over(1),
      finer_0: over(0),
      drive: over(0),
      slide: over(0),
      join: [1],
      ride: [steamFlow.dots / 64],
    } as const,
    names = Object.keys(kernels) as (keyof typeof kernels)[],
    pipelines = Object.fromEntries(
      await Promise.all(
        names.map(
          async (name) =>
            [
              name,
              await gpu.createComputePipelineAsync({
                layout: pipelineLayout,
                compute: { module, entryPoint: name },
              }),
            ] as const,
        ),
      ),
    ) as Record<keyof typeof kernels, GPUComputePipeline>,
    buffer = (bytes: number, usage = 0x80 | 0x04 | 0x08) => gpu.createBuffer({ size: bytes, usage }),
    asked = buffer(48, 0x40 | 0x08),
    unit = buffer(288),
    grid = buffer(4 * (5 * all + 11 * cells + 3 * locoSeams.length * (1 + 3 * steamFlow.across))),
    tallies = buffer(8 * crowds),
    dots = buffer(steamFlow.bytes * steamFlow.dots),
    line = buffer(values.byteLength),
    smooth = (level: 0 | 1) => [`smooth_${level}_0`, `smooth_${level}_1`] as const,
    step = [
      'move_metal',
      'shape',
      'halve_0',
      'halve_1',
      'carry',
      'swell',
      'owe',
      // One round over all levels: it starts from the pushes of the step before.
      ...smooth(0),
      ...smooth(0),
      'coarser_0',
      ...smooth(1),
      ...smooth(1),
      'coarser_1',
      'coarsest',
      'finer_1',
      ...smooth(1),
      ...smooth(1),
      'finer_0',
      ...smooth(0),
      ...smooth(0),
      'drive',
      'slide',
    ] as const;
  let eased: GPUBuffer | undefined,
    bound: Readonly<{ places: GPUBuffer; seen: GPUBuffer; group: GPUBindGroup }> | undefined,
    last: number | undefined,
    clock = 0,
    rate = 1,
    turn = 0,
    walled = false;
  shared.assertAlive();
  gpu.queue.writeBuffer(line, 0, values);
  return {
    dots,
    /** For a look at it: both `Unit`s and the planes of numbers. */
    unit,
    grid,
    /** s of the engine's time that go by in one shown. */
    get rate() {
      return rate;
    },
    /** As `seen`, and one more for the rear's `saddle`: made with the first step. */
    eased(seen: GPUBuffer) {
      return (eased ??= buffer(seen.size + 16));
    },
    /**
     * Brings the steam to the engine's `time`: nothing where that has not moved, anew where it went back or far ahead.
     * `machine`: all its live numbers. `shows`: s that passed before the eye since the last time.
     */
    step(
      encoder: GPUCommandEncoder,
      places: GPUBuffer,
      seen: GPUBuffer,
      machine: GPUBuffer,
      time: number,
      // Bounded, for the first picture after a rest.
      shows = Math.max(0.005, Math.min(0.034, (performance.now() - clock) / 1000)),
    ) {
      const passed = last === undefined ? 0 : time - last,
        anew = bound?.places !== places || bound.seen !== seen || passed < 0 || passed > 0.1;
      if (!anew && passed === 0) {
        return;
      }
      last = time;
      clock = performance.now();
      // Engine's s a shown one: the scene's speed, and less where the picture cannot keep up.
      rate = anew ? 1 : rate + (Math.min(2, Math.max(0.03, passed / shows)) - rate) * 0.15;
      if (bound?.places !== places || bound.seen !== seen) {
        bound = {
          places,
          seen,
          group: gpu.createBindGroup({
            layout,
            entries: [asked, places, seen, unit, grid, tallies, dots, line, this.eased(seen)].map(
              (one, binding) => ({ binding, resource: { buffer: one } }),
            ),
          }),
        };
      }
      // Short, or places side by side would fetch their swing from far apart: jets move tens of cells in a picture.
      const steps = Math.min(6, Math.max(1, Math.ceil(passed * 170))),
        words = new Float32Array(12);
      words.set([anew ? 0 : passed, +anew, rate, 0, 0, 0, 0, 0, anew ? 1 : steps, steamFlow.exposure * rate]);
      new Uint32Array(words.buffer)[3] = turn++;
      gpu.queue.writeBuffer(asked, 0, words);
      (['rear_turning', 'front_turning', 'simple', 'boost'] as const).forEach((name, k) =>
        encoder.copyBufferToBuffer(machine, 4 * steamNames.indexOf(name), asked, 16 + 4 * k, 4),
      );
      const pass = encoder.beginComputePass(),
        run = (name: keyof typeof kernels) => {
          const [wide, high = 1] = kernels[name];
          pass.setPipeline(pipelines[name]);
          pass.dispatchWorkgroups(wide, high);
        };
      pass.setBindGroup(0, bound.group);
      if (!walled) {
        run('walls');
        walled = true;
      }
      run('hear');
      run('keep');
      run('count');
      for (let k = 0; k < (anew ? 1 : steps); k++) {
        step.forEach(run);
      }
      run('linger');
      run('join');
      run('ride');
      pass.end();
    },
    dispose() {
      [asked, unit, grid, tallies, dots, line].forEach((one) => one.destroy());
      eased?.destroy();
    },
  };
}
