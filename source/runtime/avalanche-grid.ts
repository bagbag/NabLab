import showWgsl from '../fields/avalanche-show.wgsl?raw';
import coreWgsl from '../fields/avalanche.wgsl?raw';
import dustWgsl from '../fields/city-dust.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import type { GridFieldObject } from '../model/field-document';
import { gridLattice, type GridDefinition } from '../model/grid-field';
import {
  onSlope,
  snowGridOf,
  snowGround,
  snowSetupOf,
  snowTile,
  snowView,
  toSlope,
  type SnowParams,
  type SnowSetup,
} from '../model/snowslide';
import {
  avalancheConstantsWgsl,
  avalancheStands,
  newSnow,
  packPoints,
  packSnow,
  packStands,
  powderCells,
  powderConstantsWgsl,
  powderSums,
  reliefSize,
  snowWords,
  standWords,
  type AvalancheHand,
} from './avalanche-data';
import type { GridAdapter } from './grid-webgpu';
import type { WebGpuContext } from './webgpu-context';

/** What became of the mountain. */
export type AvalancheReading = Readonly<{
  /** Whether the weak layer has broken anywhere. */
  released: boolean;
  /** Whether snow still moves. */
  moves: boolean;
  slow: boolean;
  hut: boolean;
  /** Spruces that still stand. */
  trees: number;
  /** Whether snow is left to fall. */
  clouds: boolean;
}>;
/** What draws the mountain (runtime/field-avalanche.ts), and its readout. Borrowed until the grid's next advance. */
export type AvalanchePicture = Readonly<{
  setup: SnowSetup;
  filled: GPUTexture;
  from: GPUTexture;
  relief: GPUTexture;
  haze: GPUTexture;
  air: GPUTexture;
  stands: GPUBuffer;
  points: GPUBuffer;
  time: number;
  /** What the hand does now. */
  hand: Readonly<{ x: number; y: number; does: 'saw' | 'press' | 'snow' }> | undefined;
  reading: AvalancheReading;
}>;

/** What the hand does, in the order of the row's `tool`. */
export const avalancheTools = ['saw', 'press', 'snow'] as const;

/** Snow is first laid with so much drag, 1/s, that it settles without breaking, then without any. Seconds. */
const honey = 20,
  settles = 0.6,
  calms = 0.3,
  /** Steps of that in a frame. */
  layingSteps = 120,
  /** A frame never owes more: a slow machine shows slower snow, not a frozen page. */
  mostSeconds = 0.02,
  /** The crack runs too fast to follow, so while the weak layer breaks at this share a second, time goes this much slower. */
  breaksFast = 0.25,
  slowest = 0.2,
  /** The saw cuts so far to both sides of the hand, metres. */
  cuts = 0.6,
  /** A boulder comes to rest on the snow over so many seconds and then pushes this hard, m/s². */
  lands = 1.5,
  presses = 90,
  /** New points in a second. */
  snowfall = 720,
  sweeps = 14,
  readBytes = 16 + 4 * standWords * avalancheStands;

const stepKernels = ['wake', 'spread', 'move', 'gather', 'count', 'hand'] as const,
  showKernels = ['spread', 'tops', 'stir', 'throw', 'fill', 'relief', 'whiten'] as const,
  airKernels = ['carry', 'gap', 'even', 'odd', 'part', 'drift', 'shine', 'shade', 'publish'] as const;

async function buildAvalancheKernels(context: WebGpuContext) {
  const gpu = context.device.gpu,
    // GPUShaderStage.COMPUTE as a number: the globals are not in this build's types.
    entry = (binding: number, rest: object): GPUBindGroupLayoutEntry => ({ binding, visibility: 4, ...rest }),
    buffer = (binding: number, type: GPUBufferBindingType) => entry(binding, { buffer: { type } }),
    target = (binding: number) => entry(binding, { storageTexture: { format: 'rgba16float' } }),
    layout = gpu.createBindGroupLayout({
      entries: [0, 1, 2, 3, 4, 5, 6].map((k) =>
        buffer(k, k === 0 ? 'uniform' : k === 4 ? 'read-only-storage' : 'storage'),
      ),
    }),
    showLayout = gpu.createBindGroupLayout({
      entries: [
        buffer(0, 'storage'),
        buffer(1, 'storage'),
        target(2),
        target(3),
        target(4),
        entry(5, { texture: {} }),
      ],
    }),
    airLayout = gpu.createBindGroupLayout({
      entries: [
        buffer(0, 'uniform'),
        entry(1, { texture: {} }),
        target(2),
        buffer(3, 'storage'),
        buffer(4, 'storage'),
        entry(5, { sampler: {} }),
        target(6),
        entry(7, { texture: {} }),
        target(8),
        buffer(9, 'storage'),
        entry(10, { texture: {} }),
      ],
    }),
    outputLayout = gpu.createBindGroupLayout({ entries: [buffer(0, 'storage')] });
  const core = context.device.createShader(
      `${avalancheConstantsWgsl}\n${hashWgsl}\n${noiseWgsl}\n${coreWgsl}\n${showWgsl}`,
    ).gpu,
    dust = context.device.createShader(`${powderConstantsWgsl}\n${dustWgsl}`).gpu;
  const pipelines = async <Name extends string>(
    names: readonly Name[],
    prefix: string,
    module: GPUShaderModule,
    bindGroupLayouts: GPUBindGroupLayout[],
  ) =>
    Object.fromEntries(
      await Promise.all(
        names.map(
          async (name) =>
            [
              name,
              await gpu.createComputePipelineAsync({
                layout: gpu.createPipelineLayout({ bindGroupLayouts }),
                compute: { module, entryPoint: `${prefix}_${name}` },
              }),
            ] as const,
        ),
      ),
    ) as Record<Name, GPUComputePipeline>;
  const [step, show, air] = await Promise.all([
    pipelines(stepKernels, 'snow', core, [layout]),
    pipelines(showKernels, 'show', core, [layout, showLayout]),
    pipelines(airKernels, 'dust', dust, [airLayout, outputLayout]),
  ]);
  return { layout, showLayout, airLayout, outputLayout, step, show, air };
}
type AvalancheKernels = Awaited<ReturnType<typeof buildAvalancheKernels>>;

const compiled = new WeakMap<WebGpuContext, { ready: boolean; kernels: Promise<AvalancheKernels> }>();
/** The mountain's pipelines, built once a context. */
export function avalancheKernelsOf(context: WebGpuContext) {
  let entry = compiled.get(context);
  if (!entry) {
    const made = { ready: false, kernels: buildAvalancheKernels(context) };
    made.kernels.then(
      () => (made.ready = true),
      () => compiled.delete(context),
    );
    compiled.set(context, made);
    entry = made;
  }
  return entry;
}

const setupOf = ({ params }: GridDefinition) => snowSetupOf(params as unknown as SnowParams),
  same = (a: GridDefinition, b: GridDefinition) =>
    (['angle', 'strength', 'barrier'] as const).every((key) => a.params[key] === b.params[key]) &&
    (!b.params.barrier || a.params.place === b.params.place);

/**
 * A mountainside under snow as a grid: its points run in passes of their own, and the grid's nodes publish the powder in the
 * air. It has settled before the clock starts, and then rests until a hand does something to it.
 */
export async function createAvalancheAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  const gpu = context.device.gpu,
    set = await avalancheKernelsOf(context).kernels,
    owned: { destroy(): void }[] = [],
    own = <T extends { destroy(): void }>(item: T) => {
      owned.push(item);
      return item;
    },
    buffer = (size: number, usage = 0x80 | 0x08) => own(gpu.createBuffer({ size, usage })),
    // GPUTextureUsage.TEXTURE_BINDING | STORAGE_BINDING | RENDER_ATTACHMENT, the last to clear it.
    texture = (size: readonly number[]) =>
      own(gpu.createTexture({ size: [...size], format: 'rgba16float', usage: 0x04 | 0x08 | 0x10 }));
  let current = node,
    setup = setupOf(node.grid);
  const { nx, ny, dt } = snowGridOf(setup),
    count = nx * ny,
    tileCount = count / snowTile ** 2,
    stirs = powderCells.map((n) => n / 2),
    params = buffer(4 * snowWords, 0x40 | 0x08),
    sums = buffer(24 * count),
    flow = buffer(8 * count),
    ground = buffer(16 * count),
    tiles = buffer(4 * (4 + 2 * tileCount), 0x80 | 0x08 | 0x04),
    stands = buffer(4 * standWords * avalancheStands, 0x80 | 0x08 | 0x04),
    tops = buffer(16 * nx),
    // What stirs the air, and behind it the snow's own sums (fields/avalanche-show.wgsl).
    stirred = buffer(4 * (powderSums + 4) * stirs[0] * stirs[1]),
    airParams = buffer(64, 0x40 | 0x08),
    press = buffer(8 * powderCells[0] * powderCells[1]),
    rays = buffer(16 * powderCells[0] * powderCells[1], 0x80),
    staging = buffer(readBytes, 0x01 | 0x08),
    filled = texture([nx, ny]),
    from = texture([nx, ny]),
    relief = texture(reliefSize),
    // The air and its next state, then what the air's kernels write for the city alone.
    airs = [0, 1, 2].map(() => texture(powderCells)),
    hazes = [0, 1].map(() => texture(powderCells)),
    views = airs.map((item) => item.createView()),
    hazeViews = hazes.map((item) => item.createView()),
    // No charges here: air at rest.
    calm = texture([1, 1]).createView(),
    sampler = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const showGroup = gpu.createBindGroup({
      layout: set.showLayout,
      entries: [
        { binding: 0, resource: { buffer: tops } },
        { binding: 1, resource: { buffer: stirred } },
        { binding: 2, resource: filled.createView() },
        { binding: 3, resource: from.createView() },
        { binding: 4, resource: relief.createView() },
        { binding: 5, resource: hazeViews[0]! },
      ],
    }),
    airGroups = [0, 1].map((k) =>
      gpu.createBindGroup({
        layout: set.airLayout,
        entries: [
          { binding: 0, resource: { buffer: airParams } },
          { binding: 1, resource: views[k]! },
          { binding: 2, resource: views[1 - k]! },
          { binding: 3, resource: { buffer: stirred } },
          { binding: 4, resource: { buffer: press } },
          { binding: 5, resource: sampler },
          { binding: 6, resource: views[2]! },
          { binding: 7, resource: hazeViews[k]! },
          { binding: 8, resource: hazeViews[1 - k]! },
          { binding: 9, resource: { buffer: rays } },
          { binding: 10, resource: calm },
        ],
      }),
    );
  /** The snow of one mountain, and a copy of it once it has settled. */
  const lay = () => {
    const { laid, words, weak } = packPoints(setup),
      made = () => gpu.createBuffer({ size: words.byteLength, usage: 0x80 | 0x08 | 0x04 }),
      points = made(),
      kept = made();
    gpu.queue.writeBuffer(points, 0, words);
    gpu.queue.writeBuffer(ground, 0, snowGround(setup));
    return {
      laid,
      weak,
      points,
      kept,
      group: gpu.createBindGroup({
        layout: set.layout,
        entries: [params, points, sums, flow, ground, tiles, stands].map((item, binding) => ({
          binding,
          resource: { buffer: item },
        })),
      }),
      free: () => [points, kept].forEach((item) => item.destroy()),
    };
  };
  const layingLasts = Math.ceil((settles + calms) / dt),
    allCalms = Math.ceil(calms / dt);
  let snow = lay(),
    // Steps until the snow has settled.
    laying = layingLasts,
    disposed = false,
    reading = false,
    restarts = 0,
    rewinding = false,
    clearing = true,
    owed = 0,
    time = 0,
    since = 0,
    pace = 1,
    // Seconds that the crack is followed slowly at least: what the chip counts comes a few frames late.
    watch = 0,
    // Whether nothing moves, so that no step is due. A hand that acts makes older news of that void.
    rests = false,
    acts = 0,
    held: { x: number; y: number; along: number; before: number; tool: number; from: number } | undefined,
    fallen = 0,
    // Seconds that the weak points were counted over.
    counted = 0,
    broken = 0,
    output: Readonly<{ buffer: GPUBuffer; group: GPUBindGroup }> | undefined,
    now: Pick<AvalancheReading, 'hut' | 'trees'>;
  const begin = () => {
    restarts++;
    clearing = true;
    owed = 0;
    time = 0;
    since = 0;
    pace = 1;
    watch = 0;
    rests = false;
    held = undefined;
    fallen = 0;
    counted = 0;
    broken = 0;
    now = { hut: true, trees: setup.stands.filter(({ kind }) => kind === 'tree').length };
    gpu.queue.writeBuffer(stands, 0, packStands(setup));
  };
  begin();
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const nodes = (): readonly [number, number] => {
    const lattice = gridLattice(current.grid, current.frame);
    return [lattice.nx, lattice.ny];
  };
  const cellMetres = () => snowView.width / nodes()[0];
  const toMetres = (poke: Readonly<{ x: number; y: number }>, world: Parameters<GridAdapter['poke']>[1]) => {
    const c = Math.cos(world.rotation),
      s = Math.sin(world.rotation),
      dx = (poke.x - world.x) / world.size,
      dy = (poke.y - world.y) / world.size,
      metres = cellMetres() * current.grid.size;
    return {
      x: snowView.width / 2 + (c * dx + s * dy) * metres,
      y: (nodes()[1] * cellMetres()) / 2 - (c * dy - s * dx) * metres,
    };
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      for (const poke of pokes) {
        if (!poke.holds) {
          held = undefined;
          continue;
        }
        const { x, y } = toMetres(poke, world),
          along = toSlope(setup, x, y)[0];
        held = held
          ? { ...held, x, y, along }
          : { x, y, along, before: along, tool: current.grid.params.tool, from: time };
      }
    };
  };
  /** What the hand does in this frame, on the snow under it: the saw finds the weak layer, a boulder and new snow the top. */
  const handNow = (seconds: number): AvalancheHand | undefined => {
    const { from: first, to: last, old, weak, thick } = setup.slab;
    if (!held || laying || held.along < first || held.along > last) {
      return undefined;
    }
    const { along, before, tool } = held,
      on = (out: number) => {
        const [x, y] = onSlope(setup, along, out);
        return { x, y };
      };
    if (tool === 0) {
      held.before = along;
      return { ...on(old + weak / 2), saw: [Math.min(along, before) - cuts, Math.max(along, before) + cuts] };
    }
    const top = on(old + weak + thick);
    if (tool === 1) {
      return { ...top, press: presses * Math.min(1, Math.max(0.05, (time - held.from) / lands)) };
    }
    const next = Math.min(newSnow - fallen, Math.round(snowfall * seconds));
    fallen += next;
    return { ...top, fall: [snow.laid + fallen - next, next, along] };
  };
  const clearAir = (encoder: GPUCommandEncoder) => {
    encoder.clearBuffer(press);
    encoder.clearBuffer(stirred);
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
  const perPoint = () => Math.ceil((snow.laid + newSnow) / 64);
  const step = (pass: GPUComputePassEncoder, name: (typeof stepKernels)[number]) => {
    pass.setPipeline(set.step[name]);
    if (name === 'wake') {
      pass.dispatchWorkgroups(Math.ceil(tileCount / 64));
    } else if (name === 'move') {
      pass.dispatchWorkgroups(nx / snowTile, ny / snowTile);
    } else {
      pass.dispatchWorkgroups(name === 'count' ? 1 : perPoint());
    }
  };
  const take = (encoder: GPUCommandEncoder, steps: number, acting: boolean) => {
    const pass = encoder.beginComputePass({
      timestampWrites: context.profiling.timestampWrites(encoder, 'grid.steps'),
    });
    pass.setBindGroup(0, snow.group);
    if (acting) {
      step(pass, 'hand');
    }
    for (let k = 0; k < steps; k++) {
      for (const name of ['wake', 'spread', 'move', 'gather', 'count'] as const) {
        step(pass, name);
      }
    }
    pass.end();
  };
  /** What the picture reads, and the powder: `passed` seconds of it. */
  const show = (encoder: GPUCommandEncoder, passed: number, outputs: GPUBuffer, offset: number) => {
    const lattice = nodes(),
      words = new ArrayBuffer(64),
      f = new Float32Array(words);
    new Uint32Array(words).set([0, offset, ...lattice]);
    f[0] = passed;
    // No street in reach: a place high above everything.
    f.set([cellMetres(), 0, time, 1000, 1], 4);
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
    const pass = encoder.beginComputePass(),
      draws = (name: (typeof showKernels)[number], x: number, y = 1) => {
        pass.setPipeline(set.show[name]);
        pass.dispatchWorkgroups(x, y);
      },
      go = (name: (typeof airKernels)[number], group: number, x: number, y: number) => {
        pass.setPipeline(set.air[name]);
        pass.setBindGroup(0, airGroups[group]!);
        pass.dispatchWorkgroups(x, y);
      },
      [wide, high] = powderCells.map((n) => Math.ceil(n / 8));
    pass.setBindGroup(0, snow.group);
    pass.setBindGroup(1, showGroup);
    draws('spread', perPoint());
    draws('tops', Math.ceil(nx / 64));
    draws('stir', perPoint());
    draws('throw', ...(stirs.map((n) => Math.ceil(n / 8)) as [number, number]));
    draws('fill', nx / 8, ny / 8);
    draws('relief', ...(reliefSize.map((n) => n / 8) as [number, number]));
    if (passed) {
      draws('whiten', 1);
    }
    pass.setBindGroup(1, output.group);
    if (passed) {
      go('carry', 0, wide!, high!);
      go('gap', 1, wide!, high!);
      for (let k = 0; k < sweeps; k++) {
        go('even', 1, Math.ceil(wide! / 2), high!);
        go('odd', 1, Math.ceil(wide! / 2), high!);
      }
      go('part', 1, wide!, high!);
      go('drift', 0, wide!, high!);
      // Four slopes of light, the rays of the flattest two cells wide.
      go('shine', 1, Math.ceil((powderCells[0] + 2 * powderCells[1]) / 64), 4);
      go('shade', 1, wide!, high!);
    }
    go('publish', 0, ...(lattice.map((n) => Math.ceil(n / 8)) as [number, number]));
    pass.end();
    encoder.clearBuffer(stirred);
  };
  /** Reads what still moves, how the weak layer breaks and what stands, a few frames late. */
  const read = () => {
    reading = true;
    const issued = restarts,
      acted = acts,
      seconds = counted;
    counted = 0;
    staging.mapAsync(0x01).then(
      () => {
        reading = false;
        if (disposed) {
          return;
        }
        const bytes = staging.getMappedRange().slice(0);
        staging.unmap();
        if (issued !== restarts) {
          return;
        }
        const [, awake, gone] = new Uint32Array(bytes, 0, 4),
          f = new Float32Array(bytes, 16),
          stand = (k: number) => f[standWords * k + 5]! < 0;
        broken += gone!;
        if (gone! / snow.weak > breaksFast * seconds) {
          watch = Math.max(watch, 0.02);
        }
        rests = awake === 0 && acted === acts;
        now = {
          hut: stand(0),
          trees: setup.stands.filter(({ kind }, k) => kind === 'tree' && stand(k)).length,
        };
      },
      // Disposal destroys the staging buffer under a pending read.
      () => (reading = false),
    );
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: dt,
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
    get avalanche(): AvalanchePicture {
      const over = held && !laying && held.along >= setup.slab.from && held.along <= setup.slab.to,
        { old, weak, thick } = setup.slab,
        [x, y] = held ? onSlope(setup, held.along, held.tool ? old + weak + thick : old + weak / 2) : [0, 0];
      return {
        setup,
        filled,
        from,
        relief,
        haze: hazes[0]!,
        air: airs[0]!,
        stands,
        points: snow.points,
        time,
        hand: over ? { x, y, does: avalancheTools[held!.tool]! } : undefined,
        reading: {
          ...now,
          released: broken > 0,
          moves: !rests && !laying,
          slow: pace < 0.5,
          clouds: fallen < newSnow,
        },
      };
    },
    fits: (next) => next.grid.solver === 'avalanche',
    update(next) {
      alive();
      const before = current.grid;
      current = next;
      if (!same(before, next.grid)) {
        context.deferCleanup(snow.free);
        setup = setupOf(next.grid);
        snow = lay();
        laying = layingLasts;
        rewinding = false;
        begin();
      } else if (before.params.tool !== next.grid.params.tool) {
        held = undefined;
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
      // Snow that is still settling goes on from where it is.
      rewinding = laying === 0;
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      const encoder = gpu.createCommandEncoder();
      if (clearing) {
        clearing = false;
        clearAir(encoder);
        if (rewinding) {
          rewinding = false;
          encoder.copyBufferToBuffer(snow.kept, 0, snow.points, 0, snow.points.size);
        }
        if (laying === layingLasts || laying === 0) {
          encoder.clearBuffer(tiles);
          encoder.clearBuffer(sums);
        }
      }
      if (laying) {
        const thick = laying > allCalms,
          steps = Math.min(layingSteps, thick ? laying - allCalms : laying);
        gpu.queue.writeBuffer(
          params,
          0,
          packSnow(setup, snow.laid + newSnow, { damping: thick ? honey : 0, time: 0, passed: 0 }),
        );
        take(encoder, steps, false);
        laying -= steps;
        if (!laying) {
          encoder.copyBufferToBuffer(snow.points, 0, snow.kept, 0, snow.points.size);
          encoder.clearBuffer(tiles);
        }
        show(encoder, 0, outputs, offset);
        context.submit(encoder);
        return steps;
      }
      since += seconds;
      const hand = handNow(seconds);
      if (hand) {
        acts++;
        rests = false;
        if (hand.saw) {
          watch = Math.max(watch, 0.04);
        }
      }
      pace = watch > 0 ? slowest : Math.min(1, pace + 0.8 * seconds);
      owed = Math.min(mostSeconds, owed + seconds * pace);
      const due = Math.floor(owed / dt + 0.05),
        passed = due * dt,
        steps = rests ? 0 : due;
      owed -= passed;
      watch = Math.max(0, watch - passed);
      time += passed;
      gpu.queue.writeBuffer(
        params,
        0,
        packSnow(setup, snow.laid + newSnow, { damping: 0, time, passed, hand }),
      );
      if (steps || hand) {
        take(encoder, steps, !!hand);
      }
      counted += steps * dt;
      show(encoder, passed, outputs, offset);
      const check = !reading && steps > 0;
      if (check) {
        encoder.copyBufferToBuffer(tiles, 0, staging, 0, 16);
        encoder.copyBufferToBuffer(stands, 0, staging, 16, stands.size);
        encoder.clearBuffer(tiles, 4, 8);
      }
      context.submit(encoder);
      if (check) {
        read();
      }
      return steps;
    },
    body: () => undefined,
    inspect() {
      alive();
      return {
        current: snow.points,
        previous: snow.kept,
        third: flow,
        meanSquare: tiles,
        medium: stands,
        mediumStride: 0,
      };
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      context.deferCleanup(() => {
        snow.free();
        owned.forEach((item) => item.destroy());
      });
    },
  };
}
