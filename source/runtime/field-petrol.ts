import hashWgsl from '../fields/hash.wgsl?raw';
import hotBulbWgsl from '../fields/hot-bulb.wgsl?raw';
import boostWgsl from '../fields/petrol-boost.wgsl?raw';
import dotsWgsl from '../fields/petrol-dots.wgsl?raw';
import hazeWgsl from '../fields/petrol-haze.wgsl?raw';
import lookWgsl from '../fields/petrol-look.wgsl?raw';
import roomWgsl from '../fields/wankel-room.wgsl?raw';
import { turboStart, type MachineName, type TurboBuilt } from '../model/engine-machine';
import type { ExhaustShape } from '../model/exhaust-line';
import { createHotBulbGas } from '../model/hot-bulb-gas';
import { hotBulbAt, hotBulbPlaces, hotBulbWords, layHotBulb } from '../model/hot-bulb-parts';
import { boostGas, boostLayout, boostPlaces, layBoost, unboosted } from '../model/petrol-boost-parts';
import { gapOf, petrol } from '../model/petrol-engine';
import { createPetrolGas } from '../model/petrol-gas';
import {
  layDrive,
  layPetrol,
  petrolCrown,
  petrolGroups,
  petrolPlaces,
  petrolJets,
  petrolWords,
  engineShapes,
  exhaustSeen,
  turboSeen,
  withTurbo,
  withCamshaft,
  withExhaust,
  type EngineShape,
} from '../model/petrol-parts';
import type { PetrolShown } from '../model/petrol-shown';
import { petrolEye, petrolStand } from '../model/petrol-view';
import { solidEyeWords } from '../model/solid-camera';
import type { SurfaceName } from '../model/surfaces';
import type { ViewTransform } from '../model/view-transform';
import { createWankelGas } from '../model/wankel-gas';
import { layWankel, wankelPlaces, wankelWords } from '../model/wankel-parts';
import { createPetrolFlow, kindlesOf, petrolFlow, petrolGrid } from './petrol-flow';
import { createSolidScene, solidShader } from './solid-scene';
import type { WebGpuContext } from './webgpu-context';

const surfaces: readonly SurfaceName[] = ['brick', 'boards'];
/** Where a turbo's wheels are on the shaft and how far out each reaches, the shaft's height and the head's as it was laid, for
 * what is drawn of them at speed; and what the gas's own shaders have of a boosted engine. */
function boostWords(shape: EngineShape) {
  const { cold, compressor, hot, driven, shaft } = boostLayout(shape);
  return [
    `const WHEELS = vec4f(${[cold, compressor, hot, driven].map((v) => v.toFixed(4)).join(', ')}); const SHAFT = ${shaft.toFixed(4)};`,
    `const LAID_RIM = ${(shape.top + (10 * gapOf(shape.machine.begins.compression, shape.machine)) / shape.unit).toFixed(4)};`,
    shape.boost === 'none' ? unboosted : boostGas(shape).words,
  ].join('\n');
}
/** The grid that the haze reads (fields/petrol-haze.wgsl); how deep behind the cut it goes, and
 * how much of what is behind it a head unit of air as in the room hides: of half a bore the same in every engine. */
function gasWords(shape: EngineShape) {
  const deep = shape.kind === 'bulb' ? hotBulbAt.half : shape.half,
    { low, size, cell, planes } = petrolGrid(shape);
  return [
    'struct GasGrid { low: vec2f, size: vec2u, cell: f32, room: u32, petrol: u32, seen: u32, trails: u32 }',
    `const GAS = GasGrid(vec2f(${low.map((v) => v.toFixed(4)).join(', ')}), vec2u(${size.join('u, ')}u), ${cell.toFixed(6)}, ${planes.room}u, ${planes.petrol}u, ${planes.seen}u, ${planes.trails}u);`,
    `const KINDLES = vec2f(${kindlesOf(shape)
      .map((v) => v.toFixed(4))
      .join(', ')});`,
    `const GAS_DEEP = ${(2 * deep).toFixed(4)}; const GAS_HIDES = ${(0.3 / deep).toFixed(4)};`,
  ].join('\n');
}
export const petrolShader = (shape: EngineShape) =>
  [
    'diagnostic(off, derivative_uniformity);',
    petrolWords(shape),
    petrolJets,
    `const TRAIL = ${petrolFlow.trail}u;`,
    'const SUNLIGHT = vec3f(3.9, 3.05, 2.15);',
    hashWgsl,
    solidShader(surfaces),
    boostWords(shape),
    hotBulbWords,
    wankelWords,
    roomWgsl,
    lookWgsl,
    dotsWgsl,
    boostWgsl,
    gasWords(shape),
    hazeWgsl,
    hotBulbWgsl,
  ].join('\n');

/** The petrol engine to draw. */
export type FieldPetrol = PetrolShown;

export async function createFieldPetrol(
  shared: WebGpuContext,
  machine: MachineName,
  kind: EngineShape['kind'],
  boost: EngineShape['boost'],
  exhaust: ExhaustShape,
  camshaft: PetrolShown['camshaft'],
  built: TurboBuilt = turboStart,
) {
  const shape: EngineShape = withTurbo(
      withCamshaft(withExhaust({ ...engineShapes[machine][kind], boost }, exhaust), camshaft),
      built,
    ),
    { half, unit } = shape,
    /** The two-stroke has its own bodies and its own flows of gas. */
    bulbous = kind === 'bulb',
    /** So has the Wankel. */
    rotary = kind === 'wankel',
    { gpu } = shared.device,
    storage = { type: 'read-only-storage' } as const,
    own = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 1, buffer: storage },
        { binding: 2, visibility: 2, buffer: storage },
        { binding: 3, visibility: 1, buffer: storage },
        { binding: 4, visibility: 2, buffer: storage },
      ],
    }),
    scene = await createSolidScene(shared, petrolShader(shape), own, surfaces),
    [front, solid, haze, grain, bulb, veil, torch] = await Promise.all([
      scene.pipeline('solid', 'front', { bodies: true, unpainted: true }),
      scene.pipeline('solid', 'solid', { bodies: true, again: true }),
      scene.finish('haze', 'haze'),
      scene.finish('grain', 'grain'),
      scene.finish('bulb', 'bulb'),
      scene.finish('veil', 'grain'),
      scene.finish('torch', 'torch'),
    ]),
    bodies = scene.bodies(bulbous ? layHotBulb(shape) : rotary ? layWankel(shape) : layPetrol(shape)),
    engine = gpu.createBuffer({ size: 4 * 40, usage: 0x40 | 0x08 }),
    places = gpu.createBuffer({ size: 16 * petrolGroups.length, usage: 0x80 | 0x08 }),
    field = gpu.createBuffer({ size: 8 * 64 * 32, usage: 0x80 | 0x08 }),
    flow = await createPetrolFlow(shared, shape),
    gas = bulbous ? createHotBulbGas() : rotary ? createWankelGas() : createPetrolGas(shape),
    group = gpu.createBindGroup({
      layout: own,
      entries: [engine, places, field, flow.dots, flow.grid].map((buffer, binding) => ({
        binding,
        resource: { buffer },
      })),
    }),
    picture = scene.picture();
  /** ms at the last picture. */
  let drawn = 0,
    /** The flywheel and belt, laid for so many kg m². */
    drive: Readonly<{ inertia: number; bodies: ReturnType<typeof scene.bodies> }> | undefined,
    /** The exhaust beyond its cut and what boosts the engine, laid for one kind of it. */
    beside:
      | Readonly<{
          /** The kind, and with one the gap that its head stands over the crown. */
          laid: string;
          bodies: ReturnType<typeof scene.bodies>;
        }>
      | undefined;
  /** Bytes of the places before those of a boosted engine's groups. */
  const petrolPlaced = 16 * petrolGroups.indexOf('turbo');
  const all = (pass: GPURenderPassEncoder) => {
    picture.show(pass, group);
    pass.setPipeline(haze);
    pass.draw(4);
    if (bulbous) {
      pass.setPipeline(torch);
      pass.draw(4);
    }
    pass.setPipeline(grain);
    pass.draw(2 * (petrolFlow.trail + 2), flow.gases + petrolFlow.drops);
    if (boost === 'turbo') {
      // Its two wheels too fast to be seen: eight bands round each.
      pass.setPipeline(veil);
      pass.draw(2 * 65, 16);
    }
    pass.setPipeline(bulb);
    pass.draw(4);
  };
  shared.assertAlive();
  return {
    machine,
    kind,
    boost,
    /** What one sees of its exhaust: with another it is to be made anew. */
    exhaust: exhaustSeen(exhaust, boost),
    camshaft,
    built: turboSeen(built),
    prepare(encoder: GPUCommandEncoder, shown: PetrolShown, view: ViewTransform) {
      const { angle, flame: fire } = shown,
        rim = shape.top + (10 * shown.gap) / unit,
        units = 10 / unit,
        jets = shown.diesel,
        mixes = shown.carburettor,
        crown = petrolCrown(shape, angle),
        stand = petrolStand(shown.stand, shape, shown.boost?.kind),
        /** How brightly the burnt gas glows, also once the flame has reached all of it; less where strokes only flash by. */
        glows = (1 - 0.7 * shown.blur) * Math.min(1, Math.max(0, (shown.burntHeat - 1150) / 1250) ** 2),
        /** All but burnt out, the gas glows as far as the walls, which its ball no longer reaches as the piston sinks. */
        filled = fire.radius ? Math.max(0, Math.min(1, (fire.burnt - 0.9) / 0.08)) : +(glows > 0);
      // By the clock before the screen, so the gas moves alike at any frame rate. Since the gas last moved: a hand's crank
      // is told less often than the screen draws, and what it went in that time took all of it.
      const at = performance.now(),
        passed = Math.max(0.004, Math.min(0.034, (at - drawn) / 1000)),
        asks = gas.next(shown, passed);
      if (asks) {
        drawn = at;
        flow.step(encoder, asks);
      }
      if (drive?.inertia !== shown.flywheel) {
        const old = drive;
        shared.deferCleanup(() => old?.bodies.dispose());
        drive = { inertia: shown.flywheel, bodies: scene.bodies(layDrive(shape, shown.flywheel)) };
      }
      const wheels = drive.bodies,
        kind = shown.boost?.kind ?? 'none';
      const laid = kind === 'none' ? kind : `${kind} ${shown.gap}`;
      if (!bulbous && (!rotary || kind !== 'none') && beside?.laid !== laid) {
        const old = beside;
        shared.deferCleanup(() => old?.bodies.dispose());
        beside = { laid, bodies: scene.bodies(layBoost(shape, kind, shown.gap)) };
      }
      const around = beside?.bodies;
      if (rotary) {
        // (It has places for all groups.)
        gpu.queue.writeBuffer(places, 0, wankelPlaces(shape, shown));
        if (shown.boost) {
          gpu.queue.writeBuffer(places, petrolPlaced, boostPlaces(shape, shown.boost, shown.gap));
        }
      } else if (bulbous) {
        gpu.queue.writeBuffer(places, 0, hotBulbPlaces(shape, shown));
      } else {
        gpu.queue.writeBuffer(places, petrolPlaced, boostPlaces(shape, shown.boost, shown.gap));
        gpu.queue.writeBuffer(places, 0, petrolPlaces(shape, shown));
      }
      gpu.queue.writeBuffer(
        engine,
        0,
        new Float32Array([
          shown.seconds, crown, rim, units * fire.radius + 4 * half * filled,
          glows, Math.max(0.03, units * fire.fine), shown.field ? (shown.rings ? 1 : 2) : 0,
          +(shown.boost?.kind === 'turbo' && shown.boost.smeared), shown.pressure / petrol.air.pressure * 300 / shown.heat, shown.exhaustHeat,
          shown.damage, +shown.spark, shown.blur,
          jets ? Math.tan(jets.cone / 2) : 0, jets?.glow ?? shown.bulb?.heat ?? 293,
          // The bowl's level over its floor, what flows from its jets, and how wet the pipe's wall is.
          units * (mixes?.level ?? 0), +((mixes?.main ?? 0) > 0), +((mixes?.idle ?? 0) > 0), Math.min(1, (mixes?.film ?? 0) / 3e-4),
          jets && (jets.injecting || jets.gone > 0) ? units * jets.tips : 0,
          ['turbo', 'belt'].indexOf(shown.boost?.kind ?? '') + 1, +(shown.bulb?.lamp ?? false), shown.boost?.angle ?? 0,
          // Padded to the next four.
          shown.bulb?.film ?? 0, shown.bulb?.vapor ?? 0, 0, 0, 0,
          // Ten coils, the bulb and the switches, in three vectors of four.
          ...shown.bank.coils, shown.bank.bulb, shown.bank.on,
        ]),
      ); // prettier-ignore
      if (shown.field) {
        gpu.queue.writeBuffer(field, 0, shown.field as Float32Array<ArrayBuffer>);
      }
      picture.prepare(
        encoder,
        group,
        solidEyeWords(petrolEye(stand, view), view.raster, stand, shown.seconds),
        (pass) => {
          for (const what of [front, solid]) {
            pass.setPipeline(what);
            bodies.draw(pass);
            wheels.draw(pass);
            around?.draw(pass);
          }
        },
        (pass) => {
          bodies.draw(pass, 1, false);
          wheels.draw(pass, 1, false);
          around?.draw(pass, 1, false);
        },
      );
    },
    draw(pass: GPURenderPassEncoder) {
      all(pass);
    },
    dispose() {
      [
        scene,
        picture,
        bodies,
        flow,
        ...(drive ? [drive.bodies] : []),
        ...(beside ? [beside.bodies] : []),
      ].forEach((one) => one.dispose());
      [engine, places, field].forEach((one) => one.destroy());
    },
  };
}
export type FieldPetrolArt = Awaited<ReturnType<typeof createFieldPetrol>>;
