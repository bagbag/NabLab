import wineWgsl from '../fields/field-wine.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import sheetWgsl from '../fields/sheet.wgsl?raw';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { bowlRadius, bowlWall, wineGlass } from '../model/wine-glass';
import { speakerBox, tableBelow } from '../model/wine-glass-break';
import { wineAxes, wineView } from '../model/wine-scene';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';
import type { WinePicture } from './wine-grid';

/** A glass to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldWine = WinePicture &
  Readonly<{ origin: ViewPoint; column: ViewPoint; row: ViewPoint; nodes: readonly [number, number] }>;

/** Rings and strips of the smooth bodies: water, and the stem with its foot. */
const smooth = { rings: 48, strips: 192 } as const,
  /** Radii in millimetres at even steps of height: inside the bowl, and of stem and foot. */
  profiles = 128,
  millimetres = (value: number) => (1000 * value).toFixed(4),
  vector = (values: readonly number[]) => `vec3f(${values.map((v) => v.toFixed(6)).join(', ')})`;

/** The foot rises to a thin stem, which widens again under the bowl. */
function stemRadius(share: number) {
  const z = 1000 * tableBelow * share,
    foot = 33 * Math.sqrt(Math.max(0, 1 - (z / 1.6) ** 2)),
    rise = 3.3 + 29 * Math.exp(-Math.max(0, z - 0.6) / 1.5) * (z < 1.6 ? 0 : 1) + 6 * Math.exp(-z / 6),
    top = 3.6 * Math.exp((z - 1000 * tableBelow) / 7);
  return Math.max(z < 1.6 ? Math.max(foot, 3.3 + 29 * Math.exp(-0.7) + 5) : 0, rise + top);
}

/** Built on first use. */
export async function createFieldWine(shared: WebGpuContext) {
  const { gpu } = shared.device,
    list = (radius: (share: number) => number) =>
      Array.from({ length: profiles }, (_, k) => radius(k / (profiles - 1)).toFixed(4)).join(', '),
    { gpu: module } = shared.device.createShader(
      [
        `const AWAY = ${wineView.away}.0;`,
        `const MIDDLE = ${vector(wineView.middle)};`,
        `const RIGHT = ${vector(wineAxes.right)};`,
        `const UP = ${vector(wineAxes.up)};`,
        `const AHEAD = ${vector(wineAxes.ahead)};`,
        `const STEM = ${millimetres(tableBelow)};`,
        `const BOWL = ${millimetres(wineGlass.high)};`,
        `const BOX_LOW = vec3f(${millimetres(speakerBox.front)}, ${millimetres(-speakerBox.wide / 2)}, 0.0);`,
        `const BOX_HIGH = vec3f(${millimetres(speakerBox.front + speakerBox.deep)}, ${millimetres(speakerBox.wide / 2)}, ${millimetres(speakerBox.high)});`,
        `const RINGS = ${smooth.rings}u;`,
        `const STRIPS = ${smooth.strips}u;`,
        `var<private> INNER: array<f32, ${profiles}> = array<f32, ${profiles}>(${list((share) => 1000 * (bowlRadius(share) - bowlWall(share) / 2))});`,
        `var<private> FOOT: array<f32, ${profiles}> = array<f32, ${profiles}>(${list(stemRadius)});`,
        hashWgsl,
        noiseWgsl,
        sheetWgsl,
        wineWgsl,
      ].join('\n'),
    ),
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2, 3, 4, 5, 6, 7, 8].map((binding) => ({
          binding,
          visibility: 1,
          buffer: { type: 'read-only-storage' as const },
        })),
      ],
    }),
    over: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    pipeline = (vertex: string, fragment: string, blended = true) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: vertex },
        fragment: {
          module,
          entryPoint: fragment,
          targets: [{ format: composeSceneFormat, ...(blended && { blend: { color: over, alpha: over } }) }],
        },
        primitive: { topology: 'triangle-list' },
      }),
    [room, shadow, mirrored, far, near, stem, water] = await Promise.all([
      pipeline('sheet_vertex', 'room_fragment', false),
      pipeline('shadow_vertex', 'shadow_fragment'),
      pipeline('mirrored_vertex', 'mirrored_fragment'),
      pipeline('wall_vertex', 'far_fragment'),
      pipeline('wall_vertex', 'near_fragment'),
      pipeline('stem_vertex', 'stem_fragment'),
      pipeline('water_vertex', 'water_fragment'),
    ]),
    params = gpu.createBuffer({ size: 64, usage: 0x40 | 0x08 });
  let bound: Readonly<{ cells: GPUBuffer; group: GPUBindGroup }> | undefined,
    count = 0,
    filled = false;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(wine: FieldWine, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        // Nodes a millimetre, and the picture's middle in nodes.
        perMm = wine.nodes[0] / wineView.width,
        [midX, midY] = wine.nodes.map((n) => (n - 1) / 2),
        first = viewWorldToCss(view, wine.origin),
        { column, row } = wine;
      count = wine.count;
      filled = wine.filled > 0;
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          scale * perMm * column.x,
          scale * perMm * column.y,
          -scale * perMm * row.x,
          -scale * perMm * row.y,
          dense * first.x + scale * (midX * column.x + midY * row.x),
          dense * first.y + scale * (midX * column.y + midY * row.y),
          width,
          height,
          1000 * wine.out * wine.larger,
          1000 * wine.larger,
          1000 * wine.filled * wineGlass.high,
          wine.sings ? 1 : 0,
        ]),
      );
      if (bound?.cells !== wine.cells) {
        const { places, sides, cells, bonds, swings, shape, joints, spots } = wine;
        bound = {
          cells,
          group: gpu.createBindGroup({
            layout,
            entries: [params, places, sides, cells, bonds, swings, shape, joints, spots].map(
              (buffer, binding) => ({
                binding,
                resource: { buffer },
              }),
            ),
          }),
        };
      }
    },
    draw(pass: GPURenderPassEncoder) {
      const body = 6 * smooth.rings * smooth.strips;
      pass.setBindGroup(0, bound!.group);
      pass.setPipeline(room);
      pass.draw(3);
      for (const [pipelineOf, vertices] of [
        [shadow, 3 * count],
        [mirrored, 3 * count],
        [stem, body],
        [far, 3 * count],
        ...(filled ? ([[water, body]] as const) : []),
        [near, 3 * count],
      ] as const) {
        pass.setPipeline(pipelineOf);
        pass.draw(vertices);
      }
    },
    dispose: () => params.destroy(),
  };
}
