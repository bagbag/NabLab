import drawWgsl from '../fields/field-filings-draw.wgsl?raw';
import placeWgsl from '../fields/field-filings-place.wgsl?raw';
import commonWgsl from '../fields/field-filings.wgsl?raw';
import magnetTableWgsl from '../fields/magnet-table.wgsl?raw';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { magnetPieceLimit, magnetPieceWord, magnetTableBytes } from './magnet-table';
import type { WebGpuContext } from './webgpu-context';

/** A magnet table to draw. */
export type FieldFilings = Readonly<{
  table: Float32Array<ArrayBuffer>;
  /** Filings over the sheet; those on the pieces' rims come on top. */
  count: number;
  /** The first node in the world, and the steps to the next one along x and y. */
  origin: ViewPoint;
  column: ViewPoint;
  row: ViewPoint;
  nodes: readonly [number, number];
  /** The word of `gridOutputs` where the grid's planes for the picture start. */
  word: number;
  /** Where the floor and the start line of a brake's lanes are, in table units; its pieces lie on a wall, without filings. */
  track?: Readonly<{ floor: number; start: number }>;
}>;

const uniformBytes = 80,
  /** Filings on the pieces' rims for each of the sheet's. */
  tuftShare = 0.12,
  /** Scene seconds in which a filing goes most of the way to a new place. */
  settling = 0.03,
  /** Scene seconds after the last change until the filings and the solve they follow lie still. */
  settled = 1;

/** Built on first use. */
export async function createFieldFilings(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    source = (own: string) => shared.device.createShader(`${magnetTableWgsl}\n${commonWgsl}\n${own}`).gpu,
    placing = source(placeWgsl),
    drawing = source(drawWgsl);
  // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
  const layout = (visibility: number, types: readonly GPUBufferBindingType[]) =>
      gpu.createBindGroupLayout({
        entries: types.map((type, binding) => ({ binding, visibility, buffer: { type } })),
      }),
    placeLayout = layout(4, ['uniform', 'read-only-storage', 'read-only-storage', 'storage', 'storage']),
    drawLayout = layout(3, [
      'uniform',
      'read-only-storage',
      'read-only-storage',
      'read-only-storage',
      'read-only-storage',
    ]),
    paperLayout = gpu.createBindGroupLayout({
      entries: [{ binding: 0, visibility: 2, texture: { sampleType: 'float' } }],
    });
  const compute = (entryPoint: string) =>
    gpu.createComputePipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [placeLayout] }),
      compute: { module: placing, entryPoint },
    });
  // The scene's alpha is what glows (field-bloom.wgsl): nothing here.
  const over = {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    alpha: { srcFactor: 'zero', dstFactor: 'one' },
  } as const;
  const glows = {
    color: { srcFactor: 'one', dstFactor: 'one' },
    alpha: { srcFactor: 'one', dstFactor: 'one' },
  } as const;
  const render = (vertex: string, fragment: string, kept = false, blend: GPUBlendState = over) =>
    gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: kept ? [drawLayout, paperLayout] : [drawLayout] }),
      vertex: { module: drawing, entryPoint: vertex },
      fragment: {
        module: drawing,
        entryPoint: fragment,
        targets: [
          {
            format: composeSceneFormat,
            ...(vertex !== 'filings_cover' && { blend }),
          },
        ],
      },
      primitive: { topology: vertex === 'filings_cover' ? 'triangle-list' : 'triangle-strip' },
    });
  const [place, compass, paper, kept, needle, piece, wall, glow] = await Promise.all([
    compute('filings_place'),
    compute('filings_compass'),
    render('filings_cover', 'filings_paper'),
    render('filings_cover', 'filings_kept', true),
    render('filings_needle', 'filings_iron_paint'),
    render('filings_piece', 'filings_piece_paint'),
    render('filings_cover', 'filings_lanes'),
    render('filings_piece', 'filings_glow', false, glows),
  ]);
  const params = gpu.createBuffer({ size: uniformBytes, usage: 0x40 | 0x08 }),
    table = gpu.createBuffer({ size: magnetTableBytes, usage: 0x80 | 0x08 }),
    compasses = gpu.createBuffer({ size: 16 * magnetPieceLimit, usage: 0x80 });
  let changed = -Infinity,
    needles: GPUBuffer | undefined,
    outputs: GPUBuffer | undefined,
    placeGroup: GPUBindGroup,
    drawGroup: GPUBindGroup,
    sheet: { key: string; texture: GPUTexture; group: GPUBindGroup } | undefined,
    last: { time: number; epoch: number; table: Float32Array; count: number } | undefined,
    total = 0,
    lanes = false,
    pieces = 0;
  const group = (bindGroupLayout: GPUBindGroupLayout, buffers: readonly GPUBuffer[]) =>
    gpu.createBindGroup({
      layout: bindGroupLayout,
      entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  shared.assertAlive();
  return {
    /** Places the filings and compass needles, ahead of the pass that `draw` draws into. */
    prepare(
      encoder: GPUCommandEncoder,
      filings: FieldFilings,
      gridOutputs: GPUBuffer,
      view: ViewTransform,
      time: number,
      epoch: number,
      timestamps: () => GPUComputePassTimestampWrites | undefined,
    ) {
      const { width, height, cssWidth } = view.raster,
        { origin, column, row, nodes, count, track } = filings,
        tufts = Math.round(count * tuftShare);
      total = count + tufts;
      lanes = track !== undefined;
      pieces = new Uint32Array(filings.table.buffer, 0, 1)[0];
      if (!needles || needles.size < 16 * Math.max(1, total)) {
        const old = needles;
        if (old) {
          shared.deferCleanup(() => old.destroy());
        }
        needles = gpu.createBuffer({ size: 16 * Math.max(1, total), usage: 0x80 });
        outputs = undefined;
        last = undefined;
      }
      if (outputs !== gridOutputs) {
        outputs = gridOutputs;
        changed = time;
        placeGroup = group(placeLayout, [params, table, outputs, needles, compasses]);
        drawGroup = group(drawLayout, [params, table, needles, compasses, outputs]);
      }
      const dense = width / cssWidth,
        first = viewWorldToCss(view, origin),
        scale = dense * view.pixelsPerWorld,
        [cx, cy] = nodes.map((size) => (size - 1) / 2),
        unit = (scale * nodes[1]) / 2,
        dt = last?.epoch === epoch ? time - last.time : 0,
        // Paused, and after a Restart, everything is where it belongs at once. A second view draws the first one's.
        same =
          last?.epoch === epoch &&
          last.count === count &&
          filings.table.every((value, k) => value === last!.table[k]),
        ease = dt > 0 && last?.count === count ? 1 - Math.exp(-dt / settling) : 1,
        words = new ArrayBuffer(uniformBytes);
      const geometry = [
        dense * first.x + scale * (cx * column.x + cy * row.x),
        dense * first.y + scale * (cx * column.y + cy * row.y),
        unit * column.x,
        unit * column.y,
        unit * row.x,
        unit * row.y,
        width,
        height,
        nodes[0] / nodes[1],
        1,
      ];
      new Float32Array(words).set([...geometry, ...nodes]);
      new Uint32Array(words, 48).set([count, tufts, filings.word]);
      new Float32Array(words, 60).set([ease, Math.min(dt, 0.05)]);
      new Float32Array(words, 72).set([track?.floor ?? 0, track?.start ?? 0]);
      gpu.queue.writeBuffer(params, 0, words);
      gpu.queue.writeBuffer(table, 0, filings.table);
      if (!same) {
        changed = time;
      }
      if (!lanes && (!same || dt !== 0)) {
        const pass = encoder.beginComputePass({ timestampWrites: timestamps() });
        pass.setBindGroup(0, placeGroup);
        if (Math.abs(time - changed) <= settled) {
          pass.setPipeline(place);
          const groups = Math.ceil(total / 64),
            across = Math.min(groups, 256);
          pass.dispatchWorkgroups(across, Math.ceil(groups / across));
        }
        pass.setPipeline(compass);
        pass.dispatchWorkgroups(1);
        pass.end();
      }
      last = { time, epoch, table: filings.table, count };
      // The wall has a lane behind every magnet.
      const middles = Array.from({ length: lanes ? pieces : 0 }, (_, k) =>
        filings.table[magnetPieceWord(k) + 7] === 0 ? filings.table[magnetPieceWord(k)] : '',
      );
      const key = [...geometry, lanes, ...middles].join();
      if (sheet?.key !== key) {
        const fits = sheet?.texture.width === width && sheet.texture.height === height,
          old = sheet;
        if (old && !fits) {
          shared.deferCleanup(() => old.texture.destroy());
        }
        const texture = fits
          ? sheet!.texture
          : gpu.createTexture({ size: [width, height], format: composeSceneFormat, usage: 0x10 | 0x04 });
        sheet = {
          key,
          texture,
          group: fits
            ? sheet!.group
            : gpu.createBindGroup({
                layout: paperLayout,
                entries: [{ binding: 0, resource: texture.createView() }],
              }),
        };
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: texture.createView(), loadOp: 'clear', storeOp: 'store' }],
        });
        pass.setPipeline(lanes ? wall : paper);
        pass.setBindGroup(0, drawGroup);
        pass.draw(3);
        pass.end();
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, drawGroup);
      pass.setBindGroup(1, sheet!.group);
      pass.setPipeline(kept);
      pass.draw(3);
      if (!lanes) {
        pass.setPipeline(needle);
        pass.draw(4, total);
      }
      pass.setPipeline(piece);
      pass.draw(4, pieces);
      if (lanes) {
        pass.setPipeline(glow);
        pass.draw(4, pieces);
      }
    },
    dispose() {
      needles?.destroy();
      sheet?.texture.destroy();
      [params, table, compasses].forEach((item) => item.destroy());
    },
  };
}
