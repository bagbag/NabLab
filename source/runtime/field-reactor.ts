import hashWgsl from '../fields/hash.wgsl?raw';
import lookWgsl from '../fields/plant-look.wgsl?raw';
import placeWgsl from '../fields/plant-place.wgsl?raw';
import showWgsl from '../fields/plant-show.wgsl?raw';
import skyWgsl from '../fields/solid-sky.wgsl?raw';
import type { CoreShown } from '../model/core-shown';
import { coreLight, fieldBox, fieldSize, nearSize } from '../model/plant-core';
import {
  fuel,
  layPlant,
  plantCopies,
  plantSpots,
  plantWords,
  vessel,
  type PlantPart,
} from '../model/plant-parts';
import { town, townLamps } from '../model/plant-town';
import { plantEye, stands } from '../model/plant-view';
import { plantLaw } from '../model/power-plant';
import { reactorState, stateHeights } from '../model/reactor-state';
import { solidEyeWords } from '../model/solid-camera';
import type { SurfaceName } from '../model/surfaces';
import type { ViewTransform } from '../model/view-transform';
import type { ReactorPicture } from './reactor-grid';
import { createSolidScene, solidShader } from './solid-scene';
import type { WebGpuContext } from './webgpu-context';

/** The reactor to draw: from the open core or over the whole plant. */
export type FieldReactor = ReactorPicture;

const surfaces: readonly SurfaceName[] = ['concrete', 'worn'],
  bubbles = 5000,
  /** What shows how water and steam go: in the vessel, in the steam generator, through the turbine, off the condenser. */
  traces = { water: 2600, boils: 1100, steam: 6000, drops: 500 },
  traced = Object.values(traces).reduce((sum, one) => sum + one, 0),
  fixed = (value: number) => value.toFixed(5),
  /** What stands still before each eye, and what moves. */
  seen: Readonly<Record<keyof typeof stands, Readonly<Record<'still' | 'moving', readonly PlantPart[]>>>> = {
    core: { still: ['core', 'assembly', 'guide', 'drive'], moving: ['cluster'] },
    plant: { still: ['core', 'assembly', 'guide', 'drive', 'hall'], moving: ['cluster', 'rotor'] },
  };
export const reactorPictureShader = [
  // Every pixel of a triangle is of the same material, so its neighbours take the same way through the choice of them.
  'diagnostic(off, derivative_uniformity);',
  plantWords,
  `const PITCH = ${fuel.pitch};
const ASKEW = ${fuel.askew};
const FUEL_FROM = ${fixed(fuel.from)};
const FUEL_TO = ${fixed(fuel.to)};
const HEIGHTS = ${stateHeights}.0;
const FLOOR = ${fixed(town.floor)};
const BAY = ${fixed(town.bay)};
const TOWN_GROUND = ${town.ground};
const DISTRICTS = ${town.districts}.0;
const WATER_TRACES = ${traces.water}u;
const BOIL_TRACES = ${traces.water + traces.boils}u;
const STEAM_TRACES = ${traces.water + traces.boils + traces.steam}u;
const OPENS = ${vessel.open};
const WATER_ACROSS = ${vessel.inner - 0.02};
const FIELD_ACROSS = ${fieldBox.across};
const FIELD_LOW = ${fieldBox.low};
const FIELD_HIGH = ${fieldBox.high};
`,
  hashWgsl,
  solidShader(surfaces),
  skyWgsl,
  placeWgsl,
  lookWgsl,
  showWgsl,
].join('\n');

/** Built on first use. */
export async function createFieldReactor(shared: WebGpuContext) {
  const { gpu } = shared.device,
    // GPUShaderStage, GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    own = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 1, buffer: { type: 'read-only-storage' } },
        ...[2, 3].map((binding) => ({ binding, visibility: 3, texture: { viewDimension: '3d' as const } })),
        { binding: 4, visibility: 3, sampler: {} },
        { binding: 5, visibility: 2, texture: { sampleType: 'depth' as const } },
      ],
    }),
    scene = await createSolidScene(shared, reactorPictureShader, own, surfaces),
    [solid, evening, answer, moving, show, bubble, lamp, trace] = await Promise.all([
      scene.pipeline('solid', 'solid', { bodies: true }),
      scene.pipeline('evening', 'evening', { behind: true }),
      scene.pipeline('solid', 'answer', { bodies: true, again: true }),
      scene.pipeline('solid', 'moving', { bodies: true }),
      scene.over('finish', 'show', 'triangle-list'),
      scene.over('bubble', 'bubble'),
      scene.over('lamp', 'lamp'),
      scene.over('trace', 'trace'),
    ]),
    parts = Object.entries(layPlant()).map(
      ([name, made]) => [name as PlantPart, scene.bodies(made)] as const,
    ),
    bodies = new Map(parts),
    words = new Float32Array(20),
    params = gpu.createBuffer({ size: words.byteLength, usage: 0x40 | 0x08 }),
    spots = gpu.createBuffer({ size: plantSpots.byteLength, usage: 0x80 | 0x08 }),
    [near, field] = [nearSize, fieldSize].map((size) =>
      gpu.createTexture({ size: [...size], dimension: '3d', format: 'rgba16float', usage: 0x04 | 0x02 }),
    ),
    blank = gpu.createTexture({ size: [1, 1], format: 'depth32float', usage: 0x04 | 0x10 }),
    sampler = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    group = (far: GPUTexture) =>
      gpu.createBindGroup({
        layout: own,
        entries: [
          { buffer: params },
          { buffer: spots },
          near.createView(),
          field.createView(),
          sampler,
          far.createView(),
        ].map((resource, binding) => ({ binding, resource })),
      }),
    plain = group(blank),
    picture = scene.still(),
    draw = (pass: GPURenderPassEncoder, what: GPURenderPipeline | undefined, names: readonly PlantPart[]) => {
      if (what) {
        pass.setPipeline(what);
      }
      for (const name of names) {
        bodies.get(name)!.draw(pass, plantCopies[name]);
      }
    };
  let whole = plain,
    shown = '',
    lit: CoreShown | undefined,
    boils = false,
    far = false,
    frames = 0,
    /** Seconds of the scene at the last picture, and how far shaft, water and steam have come since the first. */
    last = 0,
    [spin, water, steam] = [0, 0, 0];
  gpu.queue.writeBuffer(spots, 0, plantSpots);
  shared.assertAlive();
  return {
    prepare(encoder: GPUCommandEncoder, { moment, core, time, plant }: FieldReactor, view: ViewTransform) {
      const stand = plant ? 'plant' : 'core',
        { still, moving: turning } = seen[stand],
        eye = solidEyeWords(plantEye(stand, view), view.raster, stands[stand], 0),
        { plant: value } = reactorState(moment.block),
        passed = Math.max(0, Math.min(0.1, time - last)),
        wanted = value('wanted');
      last = time;
      far = plant;
      // Slowed to where one sees it turn; a real one makes 25 turns a second.
      spin = (spin + 2.4 * passed * value('speed')) % (2 * Math.PI);
      water += passed * value('flow');
      steam += passed * Math.sqrt(Math.max(0, value('steam') + value('dumped')));
      if (picture.resize(eye[14], eye[15])) {
        whole = group(picture.depth);
        shown = '';
      }
      // Every fourth picture is soon enough for the light.
      if (core !== lit && (!lit || frames++ % 4 === 0)) {
        lit = core;
        const made = coreLight(core);
        for (const [texture, data, [wide, high, deep]] of [
          [near, made.near, nearSize],
          [field, made.field, fieldSize],
        ] as const) {
          gpu.queue.writeTexture({ texture }, data, { bytesPerRow: 8 * wide, rowsPerImage: high }, [
            wide,
            high,
            deep,
          ]);
        }
      }
      boils = core.steam.some((share) => share > 0.02);
      words.set([
        time,
        value('power'),
        core.level,
        +plant,
        spin,
        +boils,
        wanted / plantLaw.electric,
        wanted > 0 ? value('supplied') / wanted : 0,
        ...core.depths.map((depth) => (1 - depth) * (fuel.to - fuel.from)),
        water,
        steam,
        value('steam'),
        value('boilers'),
        value('steam') + value('dumped'),
      ]);
      gpu.queue.writeBuffer(params, 0, words);
      const now = eye.join() + stand;
      picture.prepare(encoder, [plain, whole], eye, now !== shown, {
        throwing: (pass) => draw(pass, undefined, still),
        drawing: (pass) => {
          draw(pass, solid, still);
          pass.setPipeline(evening);
          pass.draw(3);
        },
        answering: (pass) => draw(pass, answer, still),
        moving: (pass) => draw(pass, moving, turning),
      });
      shown = now;
    },
    draw(pass: GPURenderPassEncoder) {
      picture.bind(pass, whole);
      pass.setPipeline(show);
      pass.draw(3);
      if (boils) {
        pass.setPipeline(bubble);
        pass.draw(4, bubbles);
      }
      if (far) {
        pass.setPipeline(lamp);
        pass.draw(4, townLamps.length);
      }
      pass.setPipeline(trace);
      pass.draw(4, far ? traced : traces.water);
    },
    dispose() {
      [scene, picture, ...bodies.values()].forEach((one) => one.dispose());
      [params, spots, near, field, blank].forEach((one) => one.destroy());
    },
  };
}
