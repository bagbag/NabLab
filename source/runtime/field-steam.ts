import steamPictureWgsl from '../fields/field-steam.wgsl?raw';
import bakeWgsl from '../fields/loco-bake.wgsl?raw';
import cloudWgsl from '../fields/loco-cloud.wgsl?raw';
import fireWgsl from '../fields/loco-fire.wgsl?raw';
import fluidsWgsl from '../fields/loco-fluids.wgsl?raw';
import gearWgsl from '../fields/loco-gear.wgsl?raw';
import landWgsl from '../fields/loco-land.wgsl?raw';
import lookWgsl from '../fields/loco-look.wgsl?raw';
import lowLookWgsl from '../fields/loco-low-look.wgsl?raw';
import placeWgsl from '../fields/loco-place.wgsl?raw';
import { fireboxWords } from '../model/loco-firebox';
import { locoRodWords } from '../model/loco-gear';
import { layLoco } from '../model/loco-parts';
import { layPlaces, placesShader } from '../model/loco-places';
import { locoRoomsWgsl } from '../model/loco-rooms';
import { locoSizes, locoSizeWords } from '../model/loco-sizes';
import { locoGroups, locoWords, trackLong } from '../model/loco-stuff';
import { solidEyeWords, solidShown } from '../model/solid-camera';
import {
  steamCloseEye,
  steamCloseStand,
  steamColoursWgsl,
  steamEye,
  steamLayout,
  steamSlope,
  steamStand,
  type SteamAxes,
} from '../model/steam-view';
import type { SurfaceName } from '../model/surfaces';
import type { ViewTransform } from '../model/view-transform';
import { createLocoExhaust, exhaustShared } from './loco-exhaust';
import { createLocoFire } from './loco-fire';
import { createLocoFlow, steamFlow } from './loco-flow';
import { createLocoPlaces, paintLocoLand } from './loco-land';
import { createLocoLow, lowShared } from './loco-low';
import { createSolidScene, solidShader } from './solid-scene';
import { steamPictureConstants, steamWaysWgsl, type SteamPicture } from './steam-grid';
import type { WebGpuContext } from './webgpu-context';

/** A locomotive to draw. */
export type FieldSteam = SteamPicture &
  SteamAxes &
  Readonly<{
    /** Temperatures in place of pressures. */
    heat: boolean;
    /** The near cylinder once more, enlarged, beside its diagram. */
    enlarged: boolean;
    /** How many coal wagons follow the tender. */
    wagons: number;
  }>;

const fireFormat = 'rgba16float',
  surfaces: readonly SurfaceName[] = ['ballast', 'grass', 'straw', 'soil', 'country', 'boards'],
  /** Vertices and copies of what grows and lies in the valley, as the numbers in fields/loco-land.wgsl. */
  land = {
    ground: [2 * 97, 84],
    trees: [6, 14 * 8],
    shades: [60, 14 * 8],
    near: [6, 72 * 42],
    beyond: [6, 72 * 30],
  },
  long = Math.hypot(...steamStand.sun.way),
  sunWay = steamStand.sun.way.map((value) => value / long),
  /** Dusk: the last warm light low before the engine and on the eye's side, a band of it left on the horizon, blue above. */
  light = `const SUN_WAY = vec3f(${sunWay.map((value) => value.toFixed(5)).join(', ')});
const SUNLIGHT = vec3f(1.55, 0.80, 0.50);
const ZENITH = vec3f(0.045, 0.100, 0.260);
const HORIZON = vec3f(0.46, 0.31, 0.24);
const LAND_COLOR = vec3f(0.018, 0.023, 0.040);
const DUSK_SKY = vec3f(0.070, 0.120, 0.270); // what the sky alone gives the far land
`;
/** The places along the line, laid once: their shader is told where ferns grow. */
const laid = layPlaces();
/** Drawn pieces of a trail from one of its places to the next. */
const trailParts = 3;
/** What the shader is given in front of itself. */
export const steamPictureShader = [
  // Every pixel of a triangle is of the same material, so its neighbours take the same way through the choice of them.
  'diagnostic(off, derivative_uniformity);',
  steamPictureConstants,
  steamColoursWgsl,
  locoSizeWords,
  locoWords,
  locoRodWords,
  fireboxWords,
  steamWaysWgsl,
  locoRoomsWgsl,
  steamPictureWgsl,
  gearWgsl,
  placesShader(laid),
  light,
  solidShader(surfaces),
  placeWgsl,
  lookWgsl,
  landWgsl,
  fireWgsl,
  `const TRAIL = ${steamFlow.trail}u; const TRAIL_PARTS = ${trailParts}u; const LEADS = ${steamFlow.leads}u;`,
  fluidsWgsl,
  exhaustShared,
  cloudWgsl,
  lowShared,
  lowLookWgsl,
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
        { binding: 2, visibility: 3, buffer: storage },
        { binding: 3, visibility: 2, buffer: storage },
        { binding: 4, visibility: 3, buffer: storage },
        { binding: 5, visibility: 3, buffer: storage },
        ...[6, 7, 8].map((binding) => ({
          binding,
          visibility: 2,
          texture: { viewDimension: '2d-array' as const },
        })),
        ...[28, 31].map((binding) => ({ binding, visibility: 1, buffer: storage })),
        ...[9, 16, 30, 34].map((binding) => ({ binding, visibility: 2, texture: {} })),
        { binding: 19, visibility: 3, buffer: storage },
        ...[26, 33].map((binding) => ({ binding, visibility: 2, buffer: storage })),
        ...[17, 18, 25, 27, 29, 32].map((binding) => ({
          binding,
          visibility: 2,
          texture: { viewDimension: '3d' as const },
        })),
        ...[10, 11].map((binding) => ({ binding, visibility: 2, sampler: {} })),
      ],
    }),
    scene = await createSolidScene(shared, steamPictureShader, own, surfaces),
    [
      valley,
      placing,
      solid,
      ground,
      heavens,
      shades,
      trees,
      near,
      beyond,
      planes,
      motes,
      sky,
      burning,
      billows,
      tufts,
    ] = await Promise.all([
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
      scene.finish('dot', 'dot'),
      scene.finish('air3', 'air3'),
      scene.finish('fire', 'fire', 'triangle-strip', fireFormat),
      scene.finish('cloud', 'cloud', 'triangle-list', fireFormat),
      scene.finish('low', 'low', 'triangle-strip', fireFormat),
    ]),
    along = await createLocoPlaces(scene, laid),
    fire = await createLocoFire(shared, scene.module, scene.chances),
    laidLoco = layLoco(),
    engine = scene.bodies(laidLoco.engine),
    tender = scene.bodies(laidLoco.tender),
    wagon = scene.bodies(laidLoco.wagon),
    track = scene.bodies(laidLoco.track),
    poles = scene.bodies(laidLoco.poles),
    params = gpu.createBuffer({ size: 16, usage: 0x40 | 0x08 }),
    /** `Placed` for each group and the slope. */
    places = gpu.createBuffer({ size: 16 * (locoGroups + 1), usage: 0x80 }),
    cloud = await createLocoExhaust(shared, sunWay),
    low = await createLocoLow(shared, cloud),
    flow = await createLocoFlow(shared),
    whole = scene.picture(),
    close = scene.picture(),
    texture = (width: number, height: number) =>
      gpu.createTexture({ size: [width, height], format: fireFormat, usage: 0x10 | 0x04 }),
    /** For the passes that paint the flames and the open steam, which cannot read them. */
    blank = texture(1, 1);
  let box: Readonly<{ left: number; top: number; wide: number; high: number }> | undefined,
    size = [0, 0],
    /** What the kept picture was drawn from. */
    kept = '',
    bound:
      | Readonly<{
          machine: GPUBuffer;
          group: GPUBindGroup;
          /** The same without the pictures of the flames and the open steam. */
          painting: GPUBindGroup;
          moves: GPUBindGroup;
        }>
      | undefined,
    /** The flames, half as large as the picture; the steam in the open and the puffs low on the engine, about 1280 wide. */
    fires: GPUTexture | undefined,
    steams: readonly GPUTexture[] | undefined;
  shared.assertAlive();
  return {
    prepare(encoder: GPUCommandEncoder, steam: FieldSteam, view: ViewTransform) {
      const { machine, seen, film, puffs, heat } = steam,
        { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        eye = steamEye(steam, view),
        room = steam.enlarged ? steamLayout(view.raster, steam, heat).close : undefined;
      const words = solidEyeWords(eye, view.raster, steamStand, steam.since),
        half = [words[14], words[15]].map((side) => Math.ceil(side / 2));
      const coarse = Math.max(2, Math.round(words[14] / 1280)),
        soft = [words[14], words[15]].map((side) => Math.ceil(side / coarse));
      if (
        bound?.machine !== machine ||
        fires?.width !== half[0] ||
        fires.height !== half[1] ||
        steams?.[0].width !== soft[0] ||
        steams[0].height !== soft[1]
      ) {
        const old = [fires, ...(steams ?? [])],
          made = (fires = texture(half[0], half[1])),
          hangs = (steams = [0, 1].map(() => texture(soft[0], soft[1])));
        shared.deferCleanup(() => old.forEach((one) => one?.destroy()));
        const buffers = (them: readonly (readonly [number, GPUBuffer])[]) =>
          them.map(([binding, buffer]) => ({ binding, resource: { buffer } }));
        const group = (flames: GPUTexture, [steamed, tufted]: readonly GPUTexture[]) =>
          gpu.createBindGroup({
            layout: own,
            entries: [
              // What is coloured by the steam's strips takes them averaged over the eye's exposure.
              ...buffers(
                [params, machine, flow.eased(seen), film, puffs, places].map((buffer, k) => [k, buffer]),
              ),
              { binding: 28, resource: { buffer: flow.dots } },
              { binding: 31, resource: { buffer: low.puffs } },
              ...valley.entries,
              ...fire.entries,
              { binding: 25, resource: cloud.shown.createView() },
              { binding: 26, resource: { buffer: cloud.stream } },
              { binding: 33, resource: { buffer: cloud.work } },
              { binding: 27, resource: cloud.lights.createView() },
              { binding: 32, resource: cloud.chimney.shown.createView() },
              { binding: 29, resource: cloud.eddies.createView() },
              { binding: 16, resource: flames.createView() },
              { binding: 30, resource: steamed.createView() },
              { binding: 34, resource: tufted.createView() },
            ],
          });
        kept = '';
        bound = {
          machine,
          group: group(made, hangs),
          painting: group(blank, [blank, blank]),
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
        perMetre = eye.reach / steamStand.away,
        /** To both sides of the engine's middle, as far as the window shows on its wider side. */
        middle = solidShown(eye, steamStand.middle).x,
        track3 = 3 + 2 * Math.min(14, Math.ceil(Math.max(middle, cssWidth - middle) / perMetre / trackLong)),
        /** Spikes and stones are too small to see from far off. */
        fine = perMetre > 25,
        /** The tender and those wagons whose front end is still in the window; what comes after them lies farther out. */
        inSight = (x: number) =>
          [-1.6, 1.6].some((z) => {
            const shows = solidShown(eye, [x, 2, z]);
            return shows.each > 0 && shows.x > -20;
          }),
        followers = Array.from({ length: steam.wagons }, (_, k) =>
          inSight(locoSizes.tenderEnd - k * locoSizes.wagon),
        ).filter(Boolean).length;
      size = [width, height];
      box = room && {
        left: Math.round(room.left * dense),
        top: Math.round(room.top * dense),
        wide: Math.round((room.right - room.left) * dense),
        high: Math.round((room.bottom - room.top) * dense),
      };
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([steam.since, +heat, fire.run(encoder, machine, steam.since), flow.rate]),
      );
      const // Until it sets off, and while the scene is paused, only steam, water and flames move, and those `draw` draws.
        now = [
          steam.changes,
          heat,
          steam.wagons,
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
        flow.step(encoder, places, seen, machine, steam.moment.time);
        whole.prepare(
          encoder,
          group,
          words,
          (pass) => {
            pass.setPipeline(solid);
            engine.draw(pass);
            tender.draw(pass);
            if (followers) {
              wagon.draw(pass, followers);
            }
            track.draw(pass, track3, fine);
            poles.draw(pass, 3);
            along.draw(pass, steam.moment.place);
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
            engine.draw(pass, 1, false);
            tender.draw(pass, 1, false);
            if (followers) {
              wagon.draw(pass, 1, false);
            }
            track.draw(pass, 3, false);
            along.cast(pass, steam.moment.place);
          },
        );
        if (box) {
          const { left, top, wide, high } = box;
          close.prepare(
            encoder,
            group,
            solidEyeWords(
              steamCloseEye(view, steamSlope(steam.moment), wide / dense, high / dense),
              { width: wide, height: high, cssWidth: wide / dense, cssHeight: high / dense },
              steamCloseStand,
              steam.since,
              [left, top],
            ),
            (pass) => {
              pass.setPipeline(solid);
              engine.draw(pass);
              track.draw(pass, 1);
              pass.setPipeline(ground);
              pass.draw(land.ground[0], land.ground[1]);
              pass.setPipeline(heavens);
              pass.draw(3);
            },
          );
        }
      }
      cloud.step(encoder, machine, puffs, steam.since);
      low.step(encoder, machine, steam.moment.time);
      const paint = (into: GPUTexture, draws: (pass: GPURenderPassEncoder) => void) => {
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: into.createView(), loadOp: 'clear', storeOp: 'store' }],
        });
        whole.bind(pass, painting);
        draws(pass);
        pass.end();
      };
      paint(fires!, (pass) => {
        pass.setPipeline(burning);
        pass.draw(4);
      });
      paint(steams![0], (pass) => {
        pass.setPipeline(billows);
        pass.draw(3);
      });
      paint(steams![1], (pass) => {
        pass.setPipeline(tufts);
        pass.draw(4, low.count);
      });
    },
    draw(pass: GPURenderPassEncoder) {
      const { group } = bound!,
        over = (what: GPURenderPipeline, count: number, first: number, corners = 4) => {
          pass.setPipeline(what);
          pass.draw(corners, count, 0, first);
        };
      whole.show(pass, group);
      over(planes, 4, 0);
      over(motes, steamFlow.dots, 0, 2 * steamFlow.trail * trailParts + 2);
      over(sky, 1, 0);
      if (box) {
        const { left, top, wide, high } = box;
        pass.setViewport(left, top, wide, high, 0, 1);
        pass.setScissorRect(left, top, wide, high);
        close.show(pass, group);
        over(planes, 1, 2);
        over(motes, steamFlow.dots, 0, 2 * steamFlow.trail * trailParts + 2);
        pass.setViewport(0, 0, size[0], size[1], 0, 1);
        pass.setScissorRect(0, 0, size[0], size[1]);
      }
    },
    dispose() {
      [scene, whole, close, valley, fire, engine, tender, wagon, track, poles, along].forEach((one) =>
        one.dispose(),
      );
      [params, blank].forEach((one) => one.destroy());
      fires?.destroy();
      steams?.forEach((one) => one.destroy());
      cloud.dispose();
      low.dispose();
      flow.dispose();
      places.destroy();
    },
  };
}
