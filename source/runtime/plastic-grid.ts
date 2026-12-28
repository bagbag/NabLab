import plasticWgsl from '../fields/plastic-grid.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { plastic, plasticSheet, plasticShapes, plasticView, type PlasticSheet } from '../model/plastic';
import {
  crackGap,
  cutCells,
  cutDepths,
  looseCells,
  nextTurn,
  openCrack,
  runCrack,
  tears,
  tipLoads,
  tipNodes,
  tipOf,
  type Crack,
  type TipLoad,
} from '../model/plastic-crack';
import {
  falling,
  hangerPlaces,
  hangingLoad,
  hangingWeights,
  type Fallen,
  type Falling,
} from '../model/plastic-load';
import type { GridAdapter } from './grid-webgpu';
import { compilePlasticSolver, loadPlane, solveNumbers } from './plastic-solve';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** What the pull on the shape is now. */
export type PlasticReading = Readonly<{
  /** N. */
  force: number;
  /** The hand has gone further than the plastic follows. */
  most: boolean;
  /** Where the pull that waits at the start takes hold, and which way, as shares of the width from the lower left. */
  waits: PlasticSheet['start'] | undefined;
  /** How many weights wait to be hung on the shape, where it carries any and is whole. */
  spare: number | undefined;
  /** The hand presses down and cannot pull. */
  presses: boolean;
  /** Whether a piece has come off, in the hand or under the weights. */
  torn: 'hand' | 'weights' | undefined;
}>;
/** The hanger with its discs. */
export type PlasticWeights = Readonly<{
  count: number;
  /** Where the ring's top is, in cells, with what it hangs on at rest, and how the hanger is turned. */
  x: number;
  y: number;
  turn: number;
  hangs: boolean;
  /** When something last hit the bench, and how hard in metres a second. */
  blow: Readonly<{ at: number; hard: number }>;
}>;
/** What draws a shape of plastic (runtime/field-plastic.ts). Borrowed until the grid's next advance. */
export type PlasticPicture = Readonly<{
  shift: GPUBuffer;
  stress: GPUBuffer;
  depths: GPUBuffer;
  filled: GPUBuffer;
  sums: GPUBuffer;
  /** How many cells have anything in them. */
  count: number;
  /** Nanometres by which the light's halves part, for a stretch of 1. */
  delay: number;
  /** One colour in place of white. */
  single: boolean;
  /** Which one, in the order of `plasticShapes`. */
  shape: number;
  /** Seconds of the grid's clock. */
  time: number;
  weights: PlasticWeights | undefined;
  /** The torn piece on its way to the bench. */
  piece: Fallen | undefined;
  reading: PlasticReading;
}>;

const { nx: wide, ny: high, width } = plasticView,
  /** Enough for the stripes to stand still in every shape (docs/field-experiments.md). */
  rounds = 35,
  /** Rounds in one frame while the clock runs: the first few already show nearly everything. */
  roundsPerFrame = 7,
  /** With a crack, for a new hold: on rails, and where a piece can swing. */
  railRounds = 28,
  swingRounds = 42,
  /**
   * While a crack runs it is cut on by about a cell a frame and the rest state follows with so many rounds, so every
   * frame does the same work and shows it a little further. After the last cut of a step it comes to rest, with one
   * frame more at a time where it has not yet.
   */
  cutPerFrame = 1,
  tearRoundsPerFrame = 2,
  tearRounds = 6,
  mostRounds = 56,
  /** Cells a frame on the last stretch, which is only drawn: what hangs on nothing has no rest state. */
  lastPerFrame = 2,
  /** Cracks at once: as many as fit in the shader's `tips`. */
  mostCracks = 4,
  /** Cells a second, each second, by which a loose piece falls. */
  gravity = (9810 / width) * wide,
  /** Seconds in which a piece that has come off catches up with the hand. */
  catchUp = 0.06,
  /** The swing after the hand lets go: how fast it fades, and swings a second. */
  fade = 0.11,
  swings = 5,
  /** How many times as far as under a hand the bend is drawn while a crack runs under weights. */
  hung = 1.6,
  kernels = [
    'hold',
    'share_out',
    'sum_hold',
    'sum_gives',
    'total_gives',
    'stresses',
    'nearness',
    'nearest',
    'lead',
    'weak',
    'weakest',
    'part_in_two',
    'publish',
  ] as const;

async function buildPlasticKernels(context: WebGpuContext) {
  const { gpu } = context.device,
    constants = `
const SIZE = vec2u(${wide}u, ${high}u);
const NUMBERS = ${solveNumbers}u;
const POISSON = ${plastic.poisson};
const STRETCH = ${plastic.stretch};
const TURN = ${plastic.turn};
const FINGER = ${(plastic.finger * wide).toFixed(4)};
const HUNG = ${hung};
const PI = 3.14159265;
`,
    { gpu: module } = context.device.createShader(constants + plasticWgsl),
    // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
    entry = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: 4,
      buffer: { type },
    }),
    layout = gpu.createBindGroupLayout({
      entries: [
        entry(0, 'uniform'),
        entry(1, 'read-only-storage'),
        ...[2, 3, 4].map((k) => entry(k, 'storage')),
        entry(5, 'read-only-storage'),
      ],
    }),
    outputLayout = gpu.createBindGroupLayout({ entries: [entry(0, 'storage')] }),
    shared = gpu.createPipelineLayout({ bindGroupLayouts: [layout, outputLayout] }),
    [solver, ...made] = await Promise.all([
      compilePlasticSolver(context, wide, high, plastic.poisson),
      ...kernels.map((entryPoint) =>
        gpu.createComputePipelineAsync({ layout: shared, compute: { module, entryPoint } }),
      ),
    ]);
  return {
    solver,
    layout,
    outputLayout,
    pipelines: Object.fromEntries(kernels.map((name, k) => [name, made[k]])) as Readonly<
      Record<(typeof kernels)[number], GPUComputePipeline>
    >,
  };
}
const compiled = new WeakMap<
  WebGpuContext,
  { ready: boolean; kernels: ReturnType<typeof buildPlasticKernels> }
>();
/** The passes of the plastic, built once a context. */
export function plasticKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildPlasticKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

const shapeOf = ({ grid }: GridFieldObject) => plasticShapes[grid.params.shape];

/**
 * A shape of clear plastic as a grid: a hand holds it at a spot, and it comes to rest at once under every pull. The
 * grid's nodes publish the difference between the greatest and the least pull there, in N/mm².
 */
export async function createPlasticAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  const { gpu } = context.device,
    { solver: begun, layout, outputLayout, pipelines } = await plasticKernelsOf(context).kernels,
    solver = begun(),
    owned: GPUBuffer[] = [],
    // GPUBufferUsage: 0x80 storage, 0x40 uniform, 0x04 and 0x08 to be copied from and to.
    buffer = (size: number, usage = 0x80) => {
      const made = gpu.createBuffer({ size, usage: usage | 0x08 });
      owned.push(made);
      return made;
    },
    params = buffer(96, 0x40),
    stress = buffer(16 * solver.nodes),
    depths = buffer(8 * solver.nodes, 0x80 | 0x04),
    filled = buffer(4 * wide * high),
    group = gpu.createBindGroup({
      layout,
      entries: [params, solver.cells, solver.outer, solver.sums, stress, depths].map((item, binding) => ({
        binding,
        resource: { buffer: item },
      })),
    });
  const onHook = hangingLoad();
  let current = node,
    disposed = false,
    time = 0,
    sheet = plasticSheet(shapeOf(node)),
    // Where the hand took hold and where it is now, in cells from the lower left.
    held: { x: number; y: number; toX: number; toY: number } | undefined,
    /** What the pull does: waits as at the start, is that of weights, follows the hand, stays, swings back, or is gone. */
    pull: 'waits' | 'hangs' | 'follows' | 'stays' | 'swings' | 'gone' = 'waits',
    letGo = 0,
    turning = 0,
    /** Rounds still to go, and those since the shape or the hold last changed. */
    left = 0,
    done = 0,
    /** What has to be worked out anew before the next round: how the cells hold together, and where the hand pulls. */
    fresh = { cells: true, hold: true, cut: [] as number[] },
    /** The shape as it is now, with its cracks. */
    now = { cells: sheet.cells, depths: sheet.depths, count: 0 },
    cracks: readonly Crack[] = [],
    /** The load at each tip for both pulls, once the shape is at rest. */
    tips: readonly (readonly [TipLoad, TipLoad] | undefined)[] | undefined,
    /** How far the plastic lets the hand's pull go, in cells: a crack runs faster than any hand. */
    reach = Infinity,
    /** Whether a crack has run since the start. */
    ran = false,
    /** The stretches of crack that are being drawn, and how much of them is. */
    drawn: { cracks: readonly Crack[]; share: number; step: number } | undefined,
    /** The piece that has come off: from when on, how far behind the hand it was, and since when it falls. */
    loose:
      | {
          cells: readonly number[];
          since?: number;
          behind: readonly [number, number];
          falls?: number;
          /** It lies on the piece that is held, and comes to rest there again. */
          above: boolean;
        }
      | undefined,
    torn = false,
    /** The piece that falls on the bench, and the weights where it carried them. */
    dropped:
      | Readonly<{
          piece: Falling;
          /** How far from its place it was let go. */
          at: readonly [number, number];
          weights?: Readonly<{
            thing: Falling;
            count: number;
            /** The hanger's ring as it tore. */
            top: Readonly<{ x: number; y: number; turn: number }>;
          }>;
        }>
      | undefined,
    blow = { at: -Infinity, hard: 0 },
    force = { x: 0, y: 0, near: 0 },
    /** How far the pull that is drawn has moved the spot. */
    moved = { x: 0, y: 0 },
    reading = false,
    /** Rest states asked for so far: what was read in one says nothing about the next. */
    solves = 0,
    /** Shapes and restarts so far: what was read of an old one says nothing about the next. */
    begins = 0,
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined;
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const hangs = () => sheet.start.share === 'weights';
  /** The weights' pull in the solver's units: one of 1 stretches a strip one cell wide by 1. */
  const newton = () => {
    const { thickness, stiffness } = current.grid.params;
    return (width / wide) * thickness * stiffness;
  };
  const hangOn = () => {
    held = undefined;
    pull = 'hangs';
    onHook.clear();
    fresh.hold = true;
    tips = undefined;
    reach = Infinity;
  };
  const begin = () => {
    time = 0;
    held = undefined;
    pull = hangs() ? 'hangs' : 'waits';
    onHook.clear();
    dropped = undefined;
    blow = { at: -Infinity, hard: 0 };
    turning = sheet.turn(sheet.start.x, sheet.start.y, ...sheet.start.way);
    fresh = { cells: true, hold: true, cut: [] };
    force = { x: 0, y: 0, near: 0 };
    begins++;
    solver.fit(sheet.filled);
    cracks = sheet.crack ? [sheet.crack] : [];
    tips = drawn = loose = undefined;
    ran = torn = false;
    reach = Infinity;
    now = { cells: sheet.cells.slice(), depths: sheet.depths.slice(), count: sheet.filled.length };
    gpu.queue.writeBuffer(solver.cells, 0, now.cells);
    gpu.queue.writeBuffer(depths, 0, now.depths);
    gpu.queue.writeBuffer(filled, 0, sheet.filled);
    writeFlanks();
  };
  const writeFlanks = () => {
    sheet.flanks.forEach((cells, way) => {
      for (const e of cells) {
        gpu.queue.writeBuffer(solver.cells, 16 * e, new Float32Array([way === turning ? 1 : 0]));
      }
    });
  };
  begin();
  const depthAt = (x: number, y: number) => {
    const i = Math.max(0, Math.min(wide - 1, Math.floor(x))),
      j = Math.max(0, Math.min(high - 1, Math.floor(y))),
      at = (di: number, dj: number) => now.depths[2 * ((j + dj) * (wide + 1) + i + di)],
      [a, b] = [x - i, y - j];
    return (1 - b) * ((1 - a) * at(0, 0) + a * at(1, 0)) + b * ((1 - a) * at(0, 1) + a * at(1, 1));
  };
  /** The hand's way, as far as the plastic lets it pull, in cells; or the pull of the weights. */
  const handWay = (): readonly [number, number] => {
    if (dropped) {
      return dropped.at;
    }
    if (pull === 'hangs' && loose?.since === undefined) {
      const [x, y] = onHook.pull(),
        by = newton();
      return [x / by, y / by];
    }
    if (!held) {
      return [0, 0];
    }
    const x = sheet.rails ? 0 : held.toX - held.x,
      y = held.toY - held.y;
    if (loose?.since !== undefined) {
      const behind = Math.exp((loose.since - time) / catchUp),
        fallen = loose.falls === undefined ? 0 : (gravity * (time - loose.falls) ** 2) / 2;
      const aside = x - behind * loose.behind[0],
        up = y - behind * loose.behind[1] - fallen;
      if (!loose.above || !(sheet.rails || y > 0)) {
        return [aside, up];
      }
      // It comes to rest where it was: what it is aside goes with the height.
      return [fallen ? (aside * Math.max(0, up)) / (up + fallen) : aside, Math.max(0, up)];
    }
    const share = Math.min(1, reach / Math.max(1e-9, Math.hypot(x, y)));
    return [share * x, share * y];
  };
  /** Runs the cracks on, as far as `share` of their last stretch: in the picture, and in the cells unless a piece comes off. */
  const runOn = (share: number) => {
    for (const { path } of drawn!.cracks) {
      const { x, y, toX, toY } = cutDepths(now.depths, wide, path, share);
      for (let j = y; j <= toY; j++) {
        const from = 2 * (j * (wide + 1) + x);
        gpu.queue.writeBuffer(depths, 4 * from, now.depths, from, 2 * (toX - x + 1));
      }
      if (!loose) {
        const [a, b] = path.slice(-2),
          end = { x: a.x + share * (b.x - a.x), y: a.y + share * (b.y - a.y) };
        for (const e of cutCells(now.cells, wide, [...path.slice(0, -1), end])) {
          gpu.queue.writeBuffer(solver.cells, 16 * e, now.cells, 4 * e, 4);
          fresh.cut.push(e);
        }
      }
    }
    drawn = share < 1 ? { ...drawn!, share } : undefined;
  };
  /**
   * Lets the cracks run on where their load is too high, and opens new ones. Weights pull as hard as before when it
   * gives way, so under them nothing holds a crack back. `near` is how near the hand is to its
   * limit, `weak` the greatest pull where there is no crack.
   */
  const tear = (
    x: number,
    y: number,
    near: number,
    weak: Readonly<Record<'pull' | 'x' | 'y' | 'angle', number>>,
  ) => {
    const hanging = pull === 'hangs',
      loads = cracks.map((_, k) => {
        const [right, up] = tips?.[k] ?? [];
        return right && up
          ? { open: x * right.open + y * up.open, slide: x * right.slide + y * up.slide }
          : { open: 0, slide: 0 };
      }),
      // Read under the pull that is drawn, which stops where the bend would get too large.
      worst =
        cracks.length < mostCracks ? (weak.pull * (hanging ? Math.max(1, near / hung) : 1)) / tears.pull : 0,
      load = Math.max(worst, ...loads.map((one) => nextTurn(one).load / tears.tip)),
      pulled = Math.hypot(...handWay()) / Math.max(1, near),
      begun = ran && cracks.some(({ through }) => !through),
      most = begun && near > 0.999 && !hanging,
      whole = held ? Math.hypot(sheet.rails ? 0 : held.toX - held.x, held.toY - held.y) : 0,
      // Everything goes up in step, so where it tears is known however far the hand is: its pull goes that far.
      share =
        !hanging && load > 0 && !(most && load < 1) && (load < 1 || reach === Infinity) ? 1.001 / load : 1;
    if (share > 1 && (pulled * share > whole || (begun && near * share > 1))) {
      // It holds: the pull goes on to the hand, or to the limit.
      if (reach < Infinity) {
        reach = begun ? Math.min(whole, pulled / near) : whole;
      }
      return;
    }
    if (load === 0) {
      return;
    }
    if (!hanging && (share !== 1 || reach === Infinity)) {
      reach = pulled * share;
    }
    const next = cracks.map((crack, k) =>
      runCrack(crack, { open: share * loads[k].open, slide: share * loads[k].slide }, depthAt, most),
    );
    // Weights never ease, so other places would tear before the first crack is through; a real one is far too fast.
    if (share * worst >= 1 && !(hanging && cracks.some(({ through }) => !through))) {
      next.push(...openCrack(weak, weak.angle, depthAt).slice(0, mostCracks - next.length));
    }
    const changed = next.filter((crack, k) => crack !== cracks[k]);
    if (!changed.length) {
      return;
    }
    cracks = next;
    ran = true;
    tips = undefined;
    if (changed.some(({ through }) => through)) {
      const cells = now.cells.slice();
      changed.forEach(({ path }) => cutCells(cells, wide, path));
      const off = looseCells(cells, wide);
      if (off.length) {
        const mean = (of: ArrayLike<number>) => {
          let sum = 0;
          for (let k = 0; k < of.length; k++) {
            sum += Math.floor(of[k] / wide);
          }
          return sum / of.length;
        };
        now.cells = cells;
        loose = { cells: off, behind: [0, 0], above: mean(off) > mean(sheet.filled) };
      }
    }
    const length = Math.max(
      ...changed.map(({ path }) => {
        const [a, b] = path.slice(-2);
        return Math.hypot(b.x - a.x, b.y - a.y);
      }),
    );
    drawn = { cracks: changed, share: 0, step: 1 / Math.ceil(length / (loose ? lastPerFrame : cutPerFrame)) };
  };
  /** Where the hanger's ring is on the shape at rest: the picture adds how far the spot has moved. */
  const hanger = () => ({
    x: sheet.start.x * wide,
    y: sheet.start.y * wide + hangingWeights.above,
    turn: onHook.turn,
  });
  const drop = (
    { cells }: NonNullable<typeof loose>,
    at: readonly [number, number],
    weights?: NonNullable<typeof dropped>['weights'],
  ) => {
    dropped = {
      piece: falling(
        cells.map((e) => ({ x: (e % wide) + 0.5 + at[0], y: Math.floor(e / wide) + 0.5 + at[1] })),
      ),
      at,
      ...(weights && { weights }),
    };
  };
  /** The hand lets go of the piece: an upper one falls back onto the lower, any other on the bench. */
  const letFall = (off: NonNullable<typeof loose>) => {
    if (off.above) {
      off.falls = time;
    } else {
      drop(off, handWay());
    }
  };
  /** The piece that came off starts to follow the hand: marks its nodes for `part_in_two`. */
  const comeOff = (off: NonNullable<typeof loose>) => {
    const marks = new Float32Array(4 * solver.nodes);
    for (const e of off.cells) {
      const k = 4 * (e + Math.floor(e / wide)),
        up = 4 * (wide + 1);
      marks[k] = marks[k + 4] = marks[k + up] = marks[k + up + 4] = 1;
    }
    gpu.queue.writeBuffer(solver.outer, 16 * loadPlane * solver.nodes, marks);
    torn = true;
    if (pull === 'hangs') {
      const { weights } = current.grid.params,
        rest = hanger(),
        top = { x: rest.x + moved.x, y: rest.y + moved.y, turn: rest.turn };
      off.since = time;
      drop(off, [moved.x, moved.y], {
        thing: falling(hangerPlaces(top, top.turn, weights)),
        count: weights,
        top,
      });
      return;
    }
    const [x, y] = handWay();
    off.since = time;
    off.behind = [(sheet.rails ? 0 : held!.toX - held!.x) - x, held!.toY - held!.y - y];
    if (pull === 'swings') {
      letFall(off);
    }
  };
  /** The piece that came off has left the picture: what is still held can be pulled again. */
  const clearOff = (off: NonNullable<typeof loose>) => {
    for (const e of off.cells) {
      now.cells.fill(0, 4 * e, 4 * e + 4);
      const k = 2 * (e + Math.floor(e / wide)),
        up = 2 * (wide + 1);
      for (const n of [k, k + 2, k + up, k + up + 2]) {
        // On from the gap's far side, so that the edge that is left stays smooth.
        now.depths[n] = Math.min(now.depths[n], -2 * crackGap - now.depths[n]);
        now.depths[n + 1] = Math.min(now.depths[n + 1], -2 * crackGap - now.depths[n + 1]);
      }
    }
    const there = sheet.filled.filter((e) => now.cells[4 * e]);
    now.count = there.length;
    gpu.queue.writeBuffer(solver.cells, 0, now.cells);
    gpu.queue.writeBuffer(depths, 0, now.depths);
    gpu.queue.writeBuffer(filled, 0, there);
    loose = dropped = undefined;
    held = undefined;
    cracks = [];
    ran = false;
    pull = 'gone';
    fresh.cells = true;
  };
  const shownWeights = (): PlasticWeights | undefined => {
    if (!hangs()) {
      return;
    }
    if (dropped?.weights) {
      const { thing, count, top: at } = dropped.weights,
        { x, y, turn, from } = thing.now,
        [c, s] = [Math.cos(turn), Math.sin(turn)],
        [dx, dy] = [at.x - from.x, at.y - from.y];
      return {
        count,
        x: x + c * dx - s * dy,
        y: y + s * dx + c * dy,
        turn: at.turn + turn,
        hangs: false,
        blow,
      };
    }
    return pull === 'hangs'
      ? { count: current.grid.params.weights, ...hanger(), hangs: true, blow }
      : {
          count: current.grid.params.weights,
          x: hangingWeights.stands,
          y: hangingWeights.bench + hangingWeights.hanger.foot,
          turn: 0,
          hangs: false,
          blow,
        };
  };
  const tornBy = (): PlasticReading['torn'] => {
    if (loose?.since !== undefined) {
      return dropped?.weights ? 'weights' : 'hand';
    }
  };
  const outputGroup = (outputs: GPUBuffer) => {
    if (output?.buffer !== outputs) {
      output = {
        buffer: outputs,
        group: gpu.createBindGroup({
          layout: outputLayout,
          entries: [{ binding: 0, resource: { buffer: outputs } }],
        }),
      };
    }
    return output.group;
  };
  const swingAfter = (since: number) =>
    Math.exp((since - time) / fade) * Math.cos(2 * Math.PI * swings * (time - since));
  const swing = () => (pull === 'gone' ? 0 : pull === 'swings' ? swingAfter(letGo) : 1);
  const write = (offset: number) => {
    const { start, presses } = sheet,
      spot = held ?? { x: start.x * wide, y: start.y * wide },
      length = Math.hypot(...start.way),
      since = loose?.since,
      ends = cracks.filter(({ through }) => !through).map(tipOf),
      bytes = new ArrayBuffer(96),
      f = new Float32Array(bytes),
      words = new Uint32Array(bytes);
    f.set([spot.x, spot.y, ...handWay(), start.way[0] / length, start.way[1] / length]);
    f[6] = start.share === 'weights' ? 0 : start.share;
    words[7] =
      since !== undefined
        ? 3
        : pull === 'follows' || pull === 'stays'
          ? 0
          : pull === 'waits'
            ? 1
            : pull === 'hangs'
              ? 4
              : 2;
    f[8] = since === undefined ? swing() : swingAfter(since);
    words.set([presses ? 2 : sheet.rails ? 1 : 0, offset], 9);
    f[11] = current.grid.params.stiffness;
    words.set(nodes(), 12);
    f.fill(-wide, 16);
    ends.forEach(({ x, y }, k) => f.set([x, y], 16 + 2 * k));
    gpu.queue.writeBuffer(params, 0, bytes);
  };
  /** Reads how hard the hand pulls, and what that does at the cracks, without holding up a frame for it. */
  const feel = (runs: boolean) => {
    const of = begins,
      asked = solves,
      tearing =
        runs &&
        sheet.tears &&
        !!current.grid.params.tears &&
        (pull === 'follows' || pull === 'stays' || pull === 'hangs') &&
        !left &&
        !drawn &&
        !fresh.cells &&
        !fresh.hold &&
        !loose,
      ends = tearing && !tips ? cracks : [],
      boxes = ends.map((crack) => (crack.through ? undefined : tipNodes(tipOf(crack), wide, high)));
    reading = true;
    Promise.all([
      readWords(context, solver.sums, [{ word: 4 * 4, count: 24 }]),
      ...boxes.map(
        (box) =>
          box &&
          readWords(
            context,
            solver.outer,
            Array.from({ length: box.high }, (_, j) => ({
              word: 4 * ((box.y + j) * (wide + 1) + box.x),
              count: 4 * box.wide,
            })),
          ),
      ),
    ])
      .then(([sums, ...shifts]) => {
        if (of !== begins || disposed) {
          return;
        }
        const [right, across, back, up] = sums!,
          [px, py, , , near, , x, y, most, atX, atY, angle] = sums!.subarray(12);
        moved = { x: px * right + py * back, y: px * across + py * up };
        force = loose?.since === undefined ? { x, y, near } : { x: 0, y: 0, near: 0 };
        if (!tearing || asked !== solves || loose || pull === 'swings' || pull === 'gone') {
          return;
        }
        // A push along x moves the spot up as far as one up moves it along x, once the shape is at rest.
        const unrest = sheet.rails ? 0 : Math.abs(across - back) / Math.sqrt(right * up);
        if (!tips && cracks.length && unrest > 0.012 && done < mostRounds) {
          left = tearRoundsPerFrame;
          return;
        }
        tips ??= ends.map((crack, k) => {
          const box = boxes[k];
          return (
            box &&
            tipLoads(
              { values: shifts[k]!, ...box },
              now.cells,
              wide,
              tipOf(crack),
              crack.turn,
              plastic.poisson,
            )
          );
        });
        tear(...(pull === 'hangs' ? handWay() : ([px, py] as const)), near, {
          pull: most,
          x: atX,
          y: atY,
          angle,
        });
      })
      .catch(() => {
        // The number stands still; the picture goes on.
      })
      .finally(() => (reading = false));
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      const poke = pokes.at(-1);
      if (!poke) {
        return;
      }
      if (!poke.holds) {
        if (held && pull === 'follows') {
          pull = current.grid.params.keep ? 'stays' : 'swings';
          letGo = time;
          if (loose?.since !== undefined && pull === 'swings') {
            letFall(loose);
          }
        }
        return;
      }
      const c = Math.cos(world.rotation),
        s = Math.sin(world.rotation),
        dx = (poke.x - world.x) / world.size,
        dy = (poke.y - world.y) / world.size,
        x = (0.5 + c * dx + s * dy) * wide,
        y = high / 2 - (c * dy - s * dx) * wide;
      if (loose && dropped && sheet.holds(x / wide, y / wide)) {
        // A new hold clears the bench.
        clearOff(loose);
      }
      if (loose) {
        // It is in the hand already, or it falls.
        if (held && loose.falls === undefined && pull !== 'swings') {
          if (pull === 'stays') {
            pull = 'follows';
            held.x += x - held.toX;
            held.y += y - held.toY;
          }
          held.toX = x;
          held.toY = y;
        }
      } else if (held && pull === 'follows') {
        held.toX = x;
        held.toY = y;
        const next = sheet.turn(held.x / wide, held.y / wide, x - held.x, y - held.y);
        if (next !== turning && sheet.flanks[0].length) {
          turning = next;
          writeFlanks();
          fresh.cells = true;
        }
      } else if (sheet.holds(x / wide, y / wide) && (!torn || depthAt(x, y) > -plastic.finger * wide)) {
        held = { x, y, toX: x, toY: y };
        pull = 'follows';
        fresh.hold = true;
        tips = undefined;
        reach = Infinity;
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: 1 / 120,
    get time() {
      return time;
    },
    get nodes() {
      return nodes();
    },
    band: 0,
    halted: false,
    get since() {
      return time;
    },
    crank: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get plastic() {
      const { thickness, stiffness, light } = current.grid.params;
      return {
        shift: solver.outer,
        stress,
        depths,
        filled,
        sums: solver.sums,
        count: now.count,
        delay: plastic.delay * thickness * stiffness,
        single: light === 1,
        shape: current.grid.params.shape,
        time,
        weights: shownWeights(),
        piece: dropped?.piece.now,
        reading: {
          // A pull of 1 stretches a strip one cell wide by 1.
          force:
            (pull === 'hangs' && !dropped ? Math.hypot(...handWay()) : Math.hypot(force.x, force.y)) *
            newton(),
          most: pull === 'follows' && force.near > 1,
          waits: pull === 'waits' ? sheet.start : undefined,
          spare: hangs() && !torn ? hangingWeights.most - current.grid.params.weights : undefined,
          presses: sheet.presses,
          torn: tornBy(),
        },
      };
    },
    fits: ({ grid }) => grid.solver === 'plastic',
    update(next) {
      alive();
      const before = shapeOf(current),
        old = current.grid.params,
        { params: asked } = next.grid;
      current = next;
      if (before !== shapeOf(next)) {
        sheet = plasticSheet(shapeOf(next));
        begin();
      } else if (hangs()) {
        const more = old.weights !== asked.weights;
        if (torn && (more || old.thickness !== asked.thickness || old.stiffness !== asked.stiffness)) {
          // Another load or another hook is another try.
          begin();
        } else if (more && (pull === 'stays' || pull === 'gone')) {
          hangOn();
        }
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
      time += seconds;
      if (pull === 'swings' && !loose && time - letGo > 8 * fade) {
        pull = 'gone';
        if (hangs() && !torn) {
          hangOn();
        }
      }
      if (pull === 'hangs' && !dropped) {
        onHook.advance(seconds, current.grid.params.weights);
      }
      if (dropped) {
        const hard = Math.max(dropped.piece.advance(seconds), dropped.weights?.thing.advance(seconds) ?? 0);
        if (hard > 0.3) {
          blow = { at: time, hard };
        }
      }
      if (loose?.falls !== undefined && time - loose.falls > 8 * fade) {
        if (loose.above && held!.toY > held!.y) {
          // It lies there to be picked up again.
          held!.toX = held!.x;
          held!.toY = held!.y;
          loose.behind = [0, 0];
          loose.falls = undefined;
          pull = 'stays';
        } else {
          clearOff(loose);
        }
      }
      if (drawn && seconds) {
        runOn(Math.min(1, drawn.share + 1.001 * drawn.step));
      }
      const parts = !!loose && loose.since === undefined && !drawn;
      if (parts) {
        comeOff(loose!);
      }
      write(offset);
      const encoder = gpu.createCommandEncoder(),
        anew = fresh.cells || fresh.hold || fresh.cut.length > 0;
      if (loose) {
        // Nothing is left to solve: what is held carries no load, and the rest goes with the hand.
        fresh = { cells: false, hold: false, cut: [] };
        left = 0;
      }
      if (fresh.hold) {
        encoder.clearBuffer(solver.outer, 0, 16 * solver.nodes);
      }
      const pass = encoder.beginComputePass({
          timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
        }),
        run = (name: (typeof kernels)[number], x: number, y = 1) => {
          pass.setPipeline(pipelines[name]);
          pass.setBindGroup(0, group);
          pass.dispatchWorkgroups(x, y);
        },
        every = [Math.ceil((wide + 1) / 8), Math.ceil((high + 1) / 8)] as const,
        groups = Math.ceil(solver.nodes / 256);
      pass.setBindGroup(1, outputGroup(outputs));
      if (parts) {
        run('part_in_two', ...every);
      }
      if (anew && !loose) {
        if (fresh.cells) {
          solver.setup(pass);
        } else if (fresh.cut.length) {
          solver.setup(pass, fresh.cut);
        }
        if (fresh.hold) {
          run('hold', ...every);
          run('sum_hold', groups);
          run('total_gives', 1);
          run('share_out', ...every);
        }
        const runs = ran && !fresh.hold;
        if (runs) {
          solver.mix(pass);
        }
        solver.resume(pass);
        left = runs ? tearRounds : !cracks.length ? rounds : sheet.rails ? railRounds : swingRounds;
        done = 0;
        fresh = { cells: false, hold: false, cut: [] };
        solves++;
      }
      if (left) {
        // A clock that stands gives no more frames, except those of the hand.
        const count = seconds || held ? Math.min(left, ran ? tearRoundsPerFrame : roundsPerFrame) : left;
        for (let k = 0; k < count; k++) {
          solver.round(pass);
        }
        left -= count;
        done += count;
        pass.setBindGroup(1, outputGroup(outputs));
        run('stresses', ...every);
        run('sum_gives', groups);
        run('total_gives', 1);
        run('nearness', Math.ceil(wide / 32), Math.ceil(high / 32));
        run('nearest', 1);
      }
      run('lead', 1);
      if (sheet.tears && (held || pull === 'hangs') && !left) {
        run('weak', Math.ceil(wide / 32), Math.ceil(high / 32));
        run('weakest', 1);
      }
      const [nx, ny] = nodes();
      run('publish', Math.ceil(nx / 8), Math.ceil(ny / 8));
      pass.end();
      context.submit(encoder);
      // While a crack runs only its rest states count: a reading on its way would hold up the next.
      if (!reading && !(ran && (left || drawn))) {
        feel(seconds > 0);
      }
      return 1;
    },
    body: () => undefined,
    inspect() {
      alive();
      return {
        current: solver.outer,
        previous: solver.sums,
        third: stress,
        meanSquare: stress,
        medium: stress,
        mediumStride: 0,
      };
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        context.deferCleanup(() => {
          solver.dispose();
          owned.forEach((item) => item.destroy());
        });
      }
    },
  };
}
