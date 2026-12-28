import tokamakWgsl from '../fields/field-tokamak.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import type { SkinView } from '../looks';
import type { Ring } from '../model/tokamak';
import { arch, coils, firstWall, machine, packs, shell, tokamakView } from '../model/tokamak-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { TokamakPicture } from './tokamak-grid';
import type { WebGpuContext } from './webgpu-context';

/** A machine to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldTokamak = TokamakPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    shown: SkinView | undefined;
  }>;

const { box } = machine,
  /** Pieces of the wall, and cells of the ring, across and up, whose light on each other is worked out. */
  pieces = 240,
  cells = [12, 20] as const,
  sparks = 260,
  real = (value: number) => value.toFixed(5),
  pair = (place: Ring) => `vec2f(${real(place.r)}, ${real(place.z)})`,
  size = [box.right - box.left, box.top - box.bottom] as const,
  sides = firstWall.map((from, k) => {
    const to = firstWall[(k + 1) % firstWall.length];
    return { from, to, long: Math.hypot(to.r - from.r, to.z - from.z) };
  }),
  round = sides.reduce((sum, { long }) => sum + long, 0);

/** The machine's outlines and sizes as they are worked with, so that what touches the wall touches the drawn one. */
export const tokamakShader = `
const WALL = ${firstWall.length}u;
const SHELL = ${shell.length}u;
const ARCH = ${arch.length}u;
const ROUND = ${real(round)};
const TILES = ${real(Math.round(round / 0.36))};
const BOX = vec4f(${[box.left, box.bottom, ...size].map(real).join(', ')});
const CELLS = vec4f(${[box.left, box.bottom, size[0] / cells[0], size[1] / cells[1]].map(real).join(', ')});
const PAIR = array<vec2f, 2>(${coils.slice(10).map(pair).join(', ')});
const PACKS = array<vec4f, 6>(${packs.map((one) => `vec4f(${one.map(real).join(', ')})`).join(', ')});
${hashWgsl}
${noiseWgsl}
${tokamakWgsl}`;

/** Share of what a cell of the ring sends out, all round, that falls on a square metre of each piece of the wall. */
function lightOnWall(): Float32Array<ArrayBuffer> {
  const values = new Float32Array(pieces * cells[0] * cells[1]),
    turns = 40,
    column = 3.9;
  let side = 0,
    before = 0;
  for (let k = 0; k < pieces; k++) {
    const place = ((k + 0.5) / pieces) * round;
    while (before + sides[side].long < place) {
      before += sides[side++].long;
    }
    const { from, to, long } = sides[side],
      share = (place - before) / long,
      r = from.r + (to.r - from.r) * share,
      z = from.z + (to.z - from.z) * share,
      // The wall runs against the clock: inwards is to its left.
      inR = -(to.z - from.z) / long,
      inZ = (to.r - from.r) / long;
    for (let n = 0; n < cells[0] * cells[1]; n++) {
      const er = box.left + (((n % cells[0]) + 0.5) * size[0]) / cells[0],
        ez = box.bottom + ((Math.floor(n / cells[0]) + 0.5) * size[1]) / cells[1];
      let sum = 0;
      for (let m = 0; m < turns; m++) {
        const turn = ((m + 0.5) / turns) * Math.PI,
          x = er * Math.cos(turn) - r,
          y = er * Math.sin(turn),
          far = x * x + y * y,
          // Past the middle column, nearest to the axis on the way.
          along = Math.max(0, Math.min(1, (-r * x) / far));
        if (Math.hypot(r + along * x, along * y) < column) {
          continue;
        }
        const d2 = far + (ez - z) ** 2 + 0.04;
        sum += Math.max(0, x * inR + (ez - z) * inZ) / d2 ** 1.5;
      }
      values[k * cells[0] * cells[1] + n] = (sum * 2 * Math.PI * er) / turns / (4 * Math.PI);
    }
  }
  return values;
}

/** How far along the wall each of the model's patches is, 0 to 1, as model/tokamak.ts cuts them. */
const patchPlaces = (() => {
  let before = 0;
  return sides.flatMap(({ long }) => {
    const count = Math.max(1, Math.round(long / 0.16)),
      from = before;
    before += long;
    return Array.from({ length: count }, (_, n) => (from + ((n + 0.5) / count) * long) / round);
  });
})();
/** °C of each piece of the wall, from those of the patches. */
function warmths(tiles: Float32Array): Float32Array<ArrayBuffer> {
  const values = new Float32Array(pieces).fill(tiles[0]);
  if (tiles.length === patchPlaces.length) {
    let n = 0;
    for (let k = 0; k < pieces; k++) {
      const place = (k + 0.5) / pieces;
      while (n < patchPlaces.length && patchPlaces[n] < place) {
        n++;
      }
      const a = Math.max(0, n - 1),
        b = Math.min(patchPlaces.length - 1, n),
        share = b > a ? (place - patchPlaces[a]) / (patchPlaces[b] - patchPlaces[a]) : 0;
      values[k] = tiles[a] + (tiles[b] - tiles[a]) * share;
    }
  }
  return values;
}

/** A picture of all that stands still, for one view. */
type Kept = {
  key: string;
  /** Rows that are drawn. */
  done: number;
  fine: number;
  textures: readonly GPUTexture[];
  params: GPUBuffer;
  scene: GPUBindGroup;
  whole: GPUBindGroup;
};
const /** Pixels of a coarse picture, drawn while the view moves, across one of the screen's. */
  coarsely = 3,
  /** Milliseconds a view rests before the fine one is drawn, in so many bands. */
  rests = 120,
  bands = 10;

/** Built on first use. What stands still is drawn once for a view and kept; a frame draws the ring and its light. */
export async function createFieldTokamak(shared: WebGpuContext) {
  const { gpu } = shared.device,
    { gpu: module } = shared.device.createShader(tokamakShader),
    keptFormats = ['rgb10a2unorm', 'rgba8unorm', 'rg16float'] as const,
    light = 'rgba16float' as const,
    // GPUShaderStage, GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    storage = (binding: number) => ({
      binding,
      visibility: 2,
      buffer: { type: 'read-only-storage' as const },
    }),
    textures = (count: number, exact = -1) =>
      gpu.createBindGroupLayout({
        entries: Array.from({ length: count }, (_, binding) => ({
          binding,
          visibility: 2,
          texture: binding === exact ? { sampleType: 'unfilterable-float' as const } : {},
        })),
      }),
    sceneLayout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 2, sampler: {} },
        storage(2),
        storage(3),
        storage(4),
        storage(5),
      ],
    }),
    outlineLayout = textures(2, 1),
    oneLayout = textures(1),
    wholeLayout = textures(6),
    layouts = [sceneLayout, outlineLayout, oneLayout, wholeLayout],
    pipeline = (name: string, targets: readonly GPUColorTargetState[], groups: number) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: layouts.slice(0, groups) }),
        vertex: { module, entryPoint: name === 'spark' ? 'spark_vertex' : 'whole_vertex' },
        fragment: { module, entryPoint: `${name}_fragment`, targets: [...targets] },
        primitive: { topology: name === 'spark' ? 'triangle-strip' : 'triangle-list' },
      }),
    adds = { srcFactor: 'one', dstFactor: 'one' } as const,
    [outline, kept, glow, cell, wall, ring, halo, whole, spark] = await Promise.all([
      pipeline('outline', [{ format: light }, { format: 'r32float' }], 1),
      pipeline(
        'kept',
        keptFormats.map((format) => ({ format })),
        2,
      ),
      pipeline('glow', [{ format: light }], 2),
      pipeline('cell', [{ format: light }], 3),
      pipeline('wall', [{ format: light }], 3),
      pipeline('ring', [{ format: light }], 3),
      pipeline('halo', [{ format: light }], 3),
      pipeline('whole', [{ format: composeSceneFormat }], 4),
      pipeline('spark', [{ format: composeSceneFormat, blend: { color: adds, alpha: adds } }], 2),
    ]);
  shared.assertAlive();
  const buffers: GPUBuffer[] = [],
    pictures: GPUTexture[] = [],
    buffer = (bytes: number, usage: number, data?: Float32Array<ArrayBuffer>) => {
      const made = gpu.createBuffer({ size: bytes, usage: usage | 0x08 });
      buffers.push(made);
      if (data) {
        gpu.queue.writeBuffer(made, 0, data);
      }
      return made;
    },
    texture = (width: number, height: number, format: GPUTextureFormat) =>
      gpu.createTexture({ size: [width, height], format, usage: 0x10 | 0x04 }),
    fixed = (width: number, height: number, format: GPUTextureFormat) => {
      const made = texture(width, height, format);
      pictures.push(made);
      return made;
    },
    lines = new Float32Array([...firstWall, ...shell, ...arch].flatMap(({ r, z }) => [r, z])),
    lineBuffer = buffer(lines.byteLength, 0x80, lines),
    fluxBuffer = buffer(4 * 65 * 129, 0x80),
    kernel = lightOnWall(),
    kernelBuffer = buffer(kernel.byteLength, 0x80, kernel),
    warmthBuffer = buffer(4 * pieces, 0x80),
    params = buffer(96, 0x40),
    sampler = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    sceneGroup = (uniform: GPUBuffer) =>
      gpu.createBindGroup({
        layout: sceneLayout,
        entries: [
          { binding: 0, resource: { buffer: uniform } },
          { binding: 1, resource: sampler },
          ...[lineBuffer, fluxBuffer, kernelBuffer, warmthBuffer].map((one, k) => ({
            binding: k + 2,
            resource: { buffer: one },
          })),
        ],
      }),
    group = (layout: GPUBindGroupLayout, of: readonly GPUTexture[]) =>
      gpu.createBindGroup({
        layout,
        entries: of.map((one, binding) => ({ binding, resource: one.createView() })),
      }),
    scene = sceneGroup(params),
    outlines = [fixed(700, 1000, light), fixed(700, 1000, 'r32float')] as const,
    outlineGroup = group(outlineLayout, outlines),
    glowMap = fixed(Math.round(size[0] / 0.02), Math.round(size[1] / 0.02), light),
    cellMap = fixed(...cells, light),
    wallMap = fixed(pieces + 1, 1, light),
    glowGroup = group(oneLayout, [glowMap]),
    cellGroup = group(oneLayout, [cellMap]);
  let outlined = false,
    fine: Kept | undefined,
    coarse: Kept | undefined,
    shown: Kept | undefined,
    small: Readonly<{ ring: GPUTexture; halo: GPUTexture; group: GPUBindGroup; each: number }> | undefined,
    last: Readonly<{ key: string; time: number; since: number }> | undefined,
    outSince: number | undefined,
    /** The ring as it last burned, which fades when it is out. */
    burned: TokamakPicture['moment'] | undefined;
  const free = (old: Kept | undefined) => {
      old?.textures.forEach((one) => one.destroy());
      old?.params.destroy();
    },
    keep = (width: number, height: number, each: number): Kept => {
      const made = keptFormats.map((format) =>
          texture(Math.ceil(width / each), Math.ceil(height / each), format),
        ),
        uniform = gpu.createBuffer({ size: 96, usage: 0x40 | 0x08 });
      return {
        key: '',
        done: 0,
        fine: each,
        textures: made,
        params: uniform,
        scene: sceneGroup(uniform),
        whole: group(wholeLayout, [...made, wallMap, small!.ring, small!.halo]),
      };
    };
  return {
    /** Draws all that `draw` lays together. */
    prepare(encoder: GPUCommandEncoder, picture: FieldTokamak, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        { moment, time, column, row, nodes, origin } = picture,
        [midX, midY] = nodes.map((n) => (n - 1) / 2),
        middle = viewWorldToCss(view, {
          x: origin.x + midX * column.x + midY * row.x,
          y: origin.y + midX * column.y + midY * row.y,
        }),
        scale = (dense * view.pixelsPerWorld * Math.hypot(column.x, column.y)) / tokamakView.cell,
        place = [
          dense * middle.x - tokamakView.x * scale,
          dense * middle.y + tokamakView.y * scale,
          scale,
        ] as const,
        pass = (targets: readonly GPUTexture[], load = false) =>
          encoder.beginRenderPass({
            colorAttachments: targets.map((one) => ({
              view: one.createView(),
              loadOp: load ? ('load' as const) : ('clear' as const),
              storeOp: 'store' as const,
            })),
          }),
        run = (what: GPURenderPipeline, targets: readonly GPUTexture[], groups: readonly GPUBindGroup[]) => {
          const one = pass(targets);
          one.setPipeline(what);
          groups.forEach((each, k) => one.setBindGroup(k, each));
          one.draw(3);
          one.end();
        };
      if (!outlined) {
        outlined = true;
        run(outline, outlines, [scene]);
      }
      const each = Math.max(2, Math.round(width / 1300)),
        across = Math.ceil(width / each),
        up = Math.ceil(height / each);
      if (small?.ring.width !== across || small.ring.height !== up) {
        const old = [small, fine, coarse] as const;
        shared.deferCleanup(() => {
          old[0]?.ring.destroy();
          old[0]?.halo.destroy();
          free(old[1]);
          free(old[2]);
        });
        const made = texture(across, up, light);
        small = {
          ring: made,
          halo: texture(Math.ceil(across / 8), Math.ceil(up / 8), light),
          group: group(oneLayout, [made]),
          each,
        };
        fine = coarse = undefined;
      }
      if (fine && (fine.textures[0].width !== width || fine.textures[0].height !== height)) {
        const old = [fine, coarse] as const;
        shared.deferCleanup(() => old.forEach(free));
        fine = coarse = undefined;
      }
      const first = !fine,
        key = [...place, width, height].join(),
        now = performance.now(),
        // A scene that stands still draws no later frame that could make up for a coarse one.
        halted = last?.time === time;
      fine ??= keep(width, height, 1);
      last = { key, time, since: last?.key === key ? last.since : now };
      const still = (to: Kept, rows: number) => {
        const high = to.textures[0].height,
          from = to.key === key ? to.done : 0,
          count = Math.min(high - from, Math.ceil(rows));
        if (to.key !== key) {
          to.key = key;
          to.done = 0;
          gpu.queue.writeBuffer(
            to.params,
            0,
            new Float32Array([
              ...place,
              0,
              width,
              height,
              to.fine,
              1,
              ...Array(13).fill(0),
              to.fine === 1 ? 2 : 1,
              0,
              0,
            ]),
          );
        }
        const one = pass(to.textures, from > 0);
        one.setPipeline(kept);
        one.setBindGroup(0, to.scene);
        one.setBindGroup(1, outlineGroup);
        one.setScissorRect(0, from, to.textures[0].width, count);
        one.draw(3);
        one.end();
        to.done = from + count;
      };
      if (fine.key !== key || fine.done < height) {
        if (first || halted) {
          still(fine, height);
        } else {
          coarse ??= keep(width, height, coarsely);
          if (coarse.key !== key) {
            still(coarse, height);
          }
          if (now - last.since > rests) {
            still(fine, height / bands);
          }
        }
      }
      shown = fine.key === key && fine.done >= height ? fine : coarse!;

      outSince = moment.phase === 'out' ? (outSince ?? time) : undefined;
      if (moment.phase !== 'out') {
        burned = moment;
      }
      const lastRing = burned ?? moment,
        { crossing, contact } = lastRing,
        { hottest, touching, lost, pair: amps } = moment,
        alive =
          moment.phase === 'cold'
            ? 0
            : outSince === undefined
              ? 1 + Math.min(1.5, touching / 4e8)
              : 2.5 * Math.max(0, 1 - (time - outSince) / 0.5) ** 2,
        /** How much of what the gas gives off goes into the wall itself: some always does near the divertor. */
        share = Math.max(0, Math.min(1, (touching / Math.max(1, lost) - 0.3) / 0.4)),
        hard = outSince === undefined ? share * Math.min(1, touching / 6e7) ** 0.6 : alive / 2.5;
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          ...place,
          time % 3600,
          width,
          height,
          shown.fine,
          each,
          lastRing.r,
          lastRing.z,
          crossing?.r ?? 0,
          crossing?.z ?? 0,
          contact.r,
          contact.z,
          hard < 0.03 ? 0 : hard,
          alive,
          outSince === undefined ? Math.max(0, Math.min(1, (45 - hottest) / 35)) : 1,
          Math.max(1, Math.min(8, lastRing.safety || 3)),
          ...amps,
          Number(picture.shown === 'field' && moment.phase === 'burning'),
          1,
          0,
          0,
        ]),
      );
      gpu.queue.writeBuffer(fluxBuffer, 0, new Float32Array(lastRing.flux));
      gpu.queue.writeBuffer(warmthBuffer, 0, warmths(moment.tiles));
      run(glow, [glowMap], [scene, outlineGroup]);
      run(cell, [cellMap], [scene, outlineGroup, glowGroup]);
      run(wall, [wallMap], [scene, outlineGroup, cellGroup]);
      run(ring, [small.ring], [scene, outlineGroup, glowGroup]);
      run(halo, [small.halo], [scene, outlineGroup, small.group]);
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, scene);
      pass.setBindGroup(1, outlineGroup);
      pass.setBindGroup(2, glowGroup);
      pass.setBindGroup(3, shown!.whole);
      pass.setPipeline(whole);
      pass.draw(3);
      pass.setPipeline(spark);
      pass.draw(4, sparks);
    },
    dispose() {
      buffers.forEach((one) => one.destroy());
      pictures.forEach((one) => one.destroy());
      small?.ring.destroy();
      small?.halo.destroy();
      free(fine);
      free(coarse);
    },
  };
}
