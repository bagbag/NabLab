import steamPictureWgsl from '../fields/field-steam.wgsl?raw';
import bakeWgsl from '../fields/loco-bake.wgsl?raw';
import fluidsWgsl from '../fields/loco-fluids.wgsl?raw';
import landWgsl from '../fields/loco-land.wgsl?raw';
import lookWgsl from '../fields/loco-look.wgsl?raw';
import placeWgsl from '../fields/loco-place.wgsl?raw';
import { layLoco, locoGroups, locoWords, trackLong } from '../model/loco-parts';
import { solidEyeWords } from '../model/solid-camera';
import {
  steamCloseEye,
  steamCloseStand,
  steamColoursWgsl,
  steamEye,
  steamLayout,
  steamSlope,
  steamStand,
  steamTells,
  type SteamAxes,
} from '../model/steam-view';
import type { SurfaceName } from '../model/surfaces';
import type { ViewTransform } from '../model/view-transform';
import { paintLocoLand } from './loco-land';
import { createSolidScene, solidShader } from './solid-scene';
import { steamPictureConstants, type SteamPicture } from './steam-grid';
import type { WebGpuContext } from './webgpu-context';

/** A locomotive to draw. */
export type FieldSteam = SteamPicture &
  SteamAxes &
  Readonly<{
    /** Temperatures in place of pressures. */
    heat: boolean;
    /** The near cylinder once more, enlarged, beside its diagram. */
    enlarged: boolean;
  }>;

const fireFormat = 'rgba16float',
  surfaces: readonly SurfaceName[] = ['ballast', 'grass', 'straw', 'soil', 'country'],
  /** Vertices and copies of what grows and lies in the valley, as the numbers in fields/loco-land.wgsl. */
  land = {
    ground: [2 * 97, 84],
    trees: [6, 14 * 8],
    shades: [60, 14 * 8],
    near: [6, 46 * 42],
    beyond: [6, 46 * 30],
  },
  long = Math.hypot(...steamStand.sun.way),
  /** Low in the morning, before the engine and on the eye's side. */
  light = `const SUN_WAY = vec3f(${steamStand.sun.way.map((value) => (value / long).toFixed(5)).join(', ')});
const SUNLIGHT = vec3f(5.2, 3.45, 1.90);
const ZENITH = vec3f(0.150, 0.235, 0.370);
const HORIZON = vec3f(0.92, 0.72, 0.52);
const LAND_COLOR = vec3f(0.080, 0.078, 0.036);
`;
/** What the shader is given in front of itself. */
export const steamPictureShader = [
  // Every pixel of a triangle is of the same material, so its neighbours take the same way through the choice of them.
  'diagnostic(off, derivative_uniformity);',
  steamPictureConstants,
  steamColoursWgsl,
  steamPictureWgsl,
  locoWords,
  light,
  solidShader(surfaces),
  placeWgsl,
  lookWgsl,
  landWgsl,
  fluidsWgsl,
  bakeWgsl,
].join('\n');

/** Built on first use. */
export async function createFieldSteam(shared: WebGpuContext) {
  const { gpu } = shared.device,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    storage = { type: 'read-only-storage' } as const,
    own = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 3, buffer: storage },
        ...[2, 3].map((binding) => ({ binding, visibility: 2, buffer: storage })),
        { binding: 4, visibility: 3, buffer: storage },
        { binding: 5, visibility: 1, buffer: storage },
        ...[6, 7, 8].map((binding) => ({
          binding,
          visibility: 2,
          texture: { viewDimension: '2d-array' as const },
        })),
        ...[9, 16].map((binding) => ({ binding, visibility: 2, texture: {} })),
        ...[10, 11].map((binding) => ({ binding, visibility: 2, sampler: {} })),
      ],
    }),
    scene = await createSolidScene(shared, steamPictureShader, own, surfaces),
    [valley, placing, solid, ground, heavens, shades, trees, near, beyond, planes, air, burning] =
      await Promise.all([
        paintLocoLand(shared, scene.module),
        gpu.createComputePipelineAsync({
          layout: 'auto',
          compute: { module: scene.module, entryPoint: 'loco_place' },
        }),
        scene.pipeline('solid', 'solid', { bodies: true }),
        scene.pipeline('land3', 'land3', { topology: 'triangle-strip' }),
        scene.pipeline('heavens', 'heavens', { behind: true }),
        scene.pipeline('shade', 'shade', { darkens: true }),
        scene.pipeline('tree', 'tree'),
        scene.pipeline('tuft', 'tuft', { constants: { BEYOND: 0 } }),
        scene.pipeline('tuft', 'tuft', { constants: { BEYOND: 1 } }),
        scene.finish('plane', 'plane'),
        scene.finish('air3', 'air3'),
        scene.finish('fire', 'fire', 'triangle-strip', fireFormat),
      ]),
    { engine, track, poles } = layLoco(),
    [machineBodies, trackBodies, poleBodies] = [engine, track, poles].map((made) => scene.bodies(made)),
    params = gpu.createBuffer({ size: 16, usage: 0x40 | 0x08 }),
    /** `Placed` for each group and the slope. */
    places = gpu.createBuffer({ size: 16 * (locoGroups.length + 1), usage: 0x80 }),
    whole = scene.picture(),
    close = scene.picture(),
    texture = (width: number, height: number) =>
      gpu.createTexture({ size: [width, height], format: fireFormat, usage: 0x10 | 0x04 }),
    /** For the pass that paints the flames, which cannot read them. */
    blank = texture(1, 1);
  let box: Readonly<{ left: number; top: number; wide: number; high: number }> | undefined,
    size = [0, 0],
    /** What the kept picture was drawn from. */
    kept = '',
    bound:
      | Readonly<{
          machine: GPUBuffer;
          group: GPUBindGroup;
          /** The same without the picture of the flames. */
          painting: GPUBindGroup;
          moves: GPUBindGroup;
        }>
      | undefined,
    /** The flames, half as large as the picture. */
    fires: GPUTexture | undefined;
  shared.assertAlive();
  return {
    prepare(encoder: GPUCommandEncoder, steam: FieldSteam, view: ViewTransform) {
      const { machine, seen, film, puffs, heat } = steam,
        { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        eye = steamEye(steam, view),
        room =
          steam.enlarged && steamTells(steam, heat) ? steamLayout(view.raster, steam, heat).close : undefined;
      const words = solidEyeWords(eye, view.raster, steamStand, steam.since),
        half = [words[14], words[15]].map((side) => Math.ceil(side / 2));
      if (bound?.machine !== machine || fires?.width !== half[0] || fires.height !== half[1]) {
        const old = fires,
          made = (fires = texture(half[0], half[1]));
        shared.deferCleanup(() => old?.destroy());
        const buffers = (them: readonly (readonly [number, GPUBuffer])[]) =>
          them.map(([binding, buffer]) => ({ binding, resource: { buffer } }));
        const group = (flames: GPUTexture) =>
          gpu.createBindGroup({
            layout: own,
            entries: [
              ...buffers([params, machine, seen, film, puffs, places].map((buffer, k) => [k, buffer])),
              ...valley.entries,
              { binding: 16, resource: flames.createView() },
            ],
          });
        kept = '';
        bound = {
          machine,
          group: group(made),
          painting: group(blank),
          moves: gpu.createBindGroup({
            layout: placing.getBindGroupLayout(0),
            entries: buffers([
              [1, machine],
              [13, places],
            ]),
          }),
        };
      }
      const { group, painting, moves } = bound,
        /** To both sides of the middle, as far as the window shows. */
        track3 = 3 + 2 * Math.min(4, Math.ceil(((cssWidth / eye.reach) * steamStand.away) / 2 / trackLong));
      size = [width, height];
      box = room && {
        left: Math.round(room.left * dense),
        top: Math.round(room.top * dense),
        wide: Math.round((room.right - room.left) * dense),
        high: Math.round((room.bottom - room.top) * dense),
      };
      gpu.queue.writeBuffer(params, 0, new Float32Array([steam.since, +heat, 0, 0]));
      const // Until it sets off, and while the scene is paused, only steam, water and flames move, and those `draw` draws.
        now = [
          steam.changes,
          heat,
          ...words.filter((_, k) => k !== 3),
          box?.left,
          box?.top,
          box?.wide,
          box?.high,
        ].join();
      if (now !== kept) {
        kept = now;
        const moving = encoder.beginComputePass();
        moving.setPipeline(placing);
        moving.setBindGroup(0, moves);
        moving.dispatchWorkgroups(1);
        moving.end();
        whole.prepare(
          encoder,
          group,
          words,
          (pass) => {
            pass.setPipeline(solid);
            machineBodies.draw(pass);
            trackBodies.draw(pass, track3);
            poleBodies.draw(pass, 3);
            for (const [what, [corners, copies]] of [
              [near, land.near],
              [ground, land.ground],
              [shades, land.shades],
              [beyond, land.beyond],
              [trees, land.trees],
              [heavens, [3, 1]],
            ] as const) {
              pass.setPipeline(what);
              pass.draw(corners, copies);
            }
          },
          (pass) => {
            machineBodies.draw(pass, 1, false);
            trackBodies.draw(pass, 3, false);
          },
        );
        if (box) {
          const { left, top, wide, high } = box;
          close.prepare(
            encoder,
            group,
            solidEyeWords(
              steamCloseEye(view, steamSlope(steam.reading), wide / dense, high / dense),
              { width: wide, height: high, cssWidth: wide / dense, cssHeight: high / dense },
              steamCloseStand,
              steam.since,
              [left, top],
            ),
            (pass) => {
              pass.setPipeline(solid);
              machineBodies.draw(pass);
              trackBodies.draw(pass, 1);
              pass.setPipeline(ground);
              pass.draw(land.ground[0], land.ground[1]);
              pass.setPipeline(heavens);
              pass.draw(3);
            },
          );
        }
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: fires!.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      whole.bind(pass, painting);
      pass.setPipeline(burning);
      pass.draw(4);
      pass.end();
    },
    draw(pass: GPURenderPassEncoder) {
      const { group } = bound!,
        over = (what: GPURenderPipeline, count: number, first: number) => {
          pass.setPipeline(what);
          pass.draw(4, count, 0, first);
        };
      whole.show(pass, group);
      over(planes, 2, 0);
      over(planes, 1, 3);
      over(air, 1, 0);
      over(air, 1, 2);
      over(planes, 1, 2);
      over(air, 1, 1);
      if (box) {
        const { left, top, wide, high } = box;
        pass.setViewport(left, top, wide, high, 0, 1);
        pass.setScissorRect(left, top, wide, high);
        close.show(pass, group);
        over(planes, 1, 2);
        over(air, 1, 1);
        pass.setViewport(0, 0, size[0], size[1], 0, 1);
        pass.setScissorRect(0, 0, size[0], size[1]);
      }
    },
    dispose() {
      [scene, whole, close, valley, machineBodies, trackBodies, poleBodies].forEach((one) => one.dispose());
      [params, blank].forEach((one) => one.destroy());
      fires?.destroy();
      places.destroy();
    },
  };
}
