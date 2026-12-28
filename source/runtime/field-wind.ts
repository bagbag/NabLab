import type { CompositionFrame } from '../composition';
import windWgsl from '../fields/field-wind.wgsl?raw';
import nacaWgsl from '../fields/naca-wing.wgsl?raw';
import segmentDistanceWgsl from '../fields/segment-distance.wgsl?raw';
import type { GridDefinition } from '../model/grid-field';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import { labSetup, smokeRakes, windLab, wingHub } from '../model/wind-lab';
import { composeSceneFormat } from './field-compose';
import { lbmInflowSpeed } from './grid-solvers/lbm';
import type { WebGpuContext } from './webgpu-context';
import type { WindBody } from './wind-bodies';

/** A wind tunnel's test section to draw: its grid, where that is in the world, and what stands in it. */
export type FieldWind = Readonly<{
  frame: CompositionFrame;
  grid: GridDefinition;
  nodes: readonly [number, number];
  /** The first word of the pressure in the outputs. */
  word: number;
  /** The wing's tilt now, in degrees. */
  tilt: number;
  bodies: readonly WindBody[];
  /** Scene seconds, by which the belt runs. */
  time: number;
  /** The view colours the air itself, so only what stands before the smoke is drawn over it. */
  open: boolean;
  pressure: boolean;
}>;

const kinds: Partial<Record<WindBody['appearance'], number>> = { 'wind-van': 1, 'wind-ahmed': 2 };
/** The kept pictures: a byte a colour, as fine steps in the dark as a screen has. */
const layerFormat = 'rgba8unorm-srgb' satisfies GPUTextureFormat;

/** Built on first use. */
export async function createFieldWind(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    number = (value: number) => value.toFixed(5),
    pair = ({ x, y }: Readonly<{ x: number; y: number }>) => `vec2f(${number(x)}, ${number(y)})`,
    tubes = ({ from, to, lines }: (typeof smokeRakes)[keyof typeof smokeRakes]) =>
      `vec3f(${number(from)}, ${number(to)}, ${lines}.0)`,
    constants = [
      `const EYE = ${pair(windLab.eye)};`,
      `const FAR = ${number(windLab.wall)};`,
      `const MOUNT = ${number(windLab.mount)};`,
      `const FLOOR = ${number(windLab.floor)};`,
      `const WEST = ${number(windLab.west)};`,
      `const EAST = ${number(windLab.east)};`,
      `const RAKE = ${number(windLab.rake)};`,
      `const CM = ${number(windLab.centimetre)};`,
      `const PITOT = ${pair(windLab.pitot)};`,
      `const WING = ${pair(wingHub)};`,
      `const WING_SMOKE = ${tubes(smokeRakes.wing)};`,
      `const CAR_SMOKE = ${tubes(smokeRakes.cars)};`,
    ].join('\n'),
    module = shared.device.createShader(`${constants}\n${nacaWgsl}\n${segmentDistanceWgsl}\n${windWgsl}`).gpu,
    pipeline = (vertex: string, fragment: string, targets: GPUColorTargetState[]) =>
      gpu.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: vertex },
        fragment: { module, entryPoint: fragment, targets },
        primitive: { topology: 'triangle-list' },
      }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    [layers, back, front] = await Promise.all([
      pipeline('all_vertex', 'layers_fragment', [{ format: layerFormat }, { format: layerFormat }]),
      pipeline('back_vertex', 'back_fragment', [{ format: composeSceneFormat }]),
      pipeline('all_vertex', 'front_fragment', [
        { format: composeSceneFormat, blend: { color: over, alpha: over } },
      ]),
    ]);
  shared.assertAlive();
  // GPUTextureUsage and GPUBufferUsage values as numbers: the globals are not in this build's types.
  const texture = (width: number, height: number) =>
      gpu.createTexture({ size: [width, height], format: layerFormat, usage: 0x10 | 0x04 }),
    words = new Float32Array(24),
    params = gpu.createBuffer({ size: words.byteLength, usage: 0x40 | 0x08 }),
    group = (of: GPURenderPipeline, entries: readonly (readonly [number, GPUBuffer | GPUTexture])[]) =>
      gpu.createBindGroup({
        layout: of.getBindGroupLayout(0),
        entries: entries.map(([binding, item]) => ({
          binding,
          resource: 'createView' in item ? item.createView() : { buffer: item },
        })),
      });
  let kept: readonly [GPUTexture, GPUTexture] | undefined,
    /** What the kept pictures were drawn from. */
    drawn = '',
    looks: Readonly<{ back: GPUBindGroup; front: GPUBindGroup }> | undefined;
  return {
    /** Draws the room and what stands in it anew where something has moved; `outputs` are the planes of all grids. */
    prepare(encoder: GPUCommandEncoder, wind: FieldWind, outputs: GPUBuffer, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        { frame, grid, nodes, bodies } = wind,
        corner = viewWorldToCss(view, {
          x: frame.x - windLab.middle.x * frame.size,
          y: frame.y - windLab.middle.y * frame.size,
        }),
        cars = labSetup(grid) === 'cars',
        still = [
          dense * corner.x,
          dense * corner.y,
          dense * view.pixelsPerWorld * frame.size,
          // A coarse screen shows the steps of a thin edge.
          width > 3200 ? 1 : 2,
          (wind.tilt * Math.PI) / 180,
          Number(cars),
        ],
        cast = [0, 1].flatMap((k) => {
          const body = cars ? bodies[k] : undefined;
          return body
            ? [
                (body.frame.x - frame.x) / frame.size + windLab.middle.x,
                (body.frame.y - frame.y) / frame.size + windLab.middle.y,
                body.rotation - frame.rotation,
                kinds[body.appearance] ?? 0,
              ]
            : [0, 0, 0, 0];
        });
      words.set([
        ...still,
        Number(wind.pressure),
        (grid.params.inflow * wind.time) % 0.24,
        ...cast,
        wind.word,
        nodes[0],
        nodes[1],
        grid.size,
        windLab.middle.x - nodes[0] / (2 * grid.size),
        0.5 * lbmInflowSpeed(grid) ** 2,
        grid.params.chord,
        0,
      ]);
      gpu.queue.writeBuffer(params, 0, words);
      if (kept?.[0].width !== width || kept[0].height !== height) {
        const old = kept;
        shared.deferCleanup(() => old?.forEach((item) => item.destroy()));
        kept = [texture(width, height), texture(width, height)];
        looks = undefined;
        drawn = '';
      }
      const now = JSON.stringify([still, cast, grid.params.chord]);
      if (drawn !== now) {
        drawn = now;
        const pass = encoder.beginRenderPass({
          colorAttachments: kept.map((item) => ({
            view: item.createView(),
            loadOp: 'clear' as const,
            storeOp: 'store' as const,
          })),
        });
        pass.setPipeline(layers);
        pass.setBindGroup(0, group(layers, [[0, params]]));
        pass.draw(3);
        pass.end();
      }
      looks = {
        back: group(back, [
          [0, params],
          [1, outputs],
          [2, kept[0]],
        ]),
        front: looks?.front ?? group(front, [[2, kept[1]]]),
      };
    },
    /** What lies behind the smoke, or the pressure. */
    drawBack(pass: GPURenderPassEncoder) {
      pass.setPipeline(back);
      pass.setBindGroup(0, looks!.back);
      pass.draw(3);
    },
    /** The wing or the cars, the rake, the pitot tube and the frame, over what has been drawn. */
    drawFront(pass: GPURenderPassEncoder) {
      pass.setPipeline(front);
      pass.setBindGroup(0, looks!.front);
      pass.draw(3);
    },
    dispose() {
      [params, ...(kept ?? [])].forEach((item) => item.destroy());
    },
  };
}
