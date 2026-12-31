import hashWgsl from '../fields/hash.wgsl?raw';
import flameWgsl from '../fields/petrol-flame.wgsl?raw';
import lookWgsl from '../fields/petrol-look.wgsl?raw';
import type { MachineName } from '../model/engine-machine';
import { petrol } from '../model/petrol-engine';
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
  type EngineShape,
} from '../model/petrol-parts';
import type { PetrolShown } from '../model/petrol-shown';
import { petrolEye, petrolStand } from '../model/petrol-view';
import { solidEyeWords } from '../model/solid-camera';
import type { SurfaceName } from '../model/surfaces';
import type { ViewTransform } from '../model/view-transform';
import { createPetrolFlow, petrolFlow } from './petrol-flow';
import { createSolidScene, solidShader } from './solid-scene';
import type { WebGpuContext } from './webgpu-context';

const surfaces: readonly SurfaceName[] = ['brick', 'boards'];
export const petrolShader = (shape: EngineShape) =>
  [
    'diagnostic(off, derivative_uniformity);',
    petrolWords(shape),
    petrolJets,
    `const TRAIL = ${petrolFlow.trail}u;`,
    'const SUNLIGHT = vec3f(3.9, 3.05, 2.15);',
    hashWgsl,
    solidShader(surfaces),
    lookWgsl,
    flameWgsl,
  ].join('\n');

/** The petrol engine to draw. */
export type FieldPetrol = PetrolShown;

export async function createFieldPetrol(
  shared: WebGpuContext,
  machine: MachineName,
  kind: EngineShape['kind'],
) {
  const shape = engineShapes[machine][kind],
    { half, unit } = shape,
    { gpu } = shared.device,
    storage = { type: 'read-only-storage' } as const,
    own = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 1, buffer: storage },
        { binding: 2, visibility: 2, buffer: storage },
        { binding: 3, visibility: 1, buffer: storage },
      ],
    }),
    scene = await createSolidScene(shared, petrolShader(shape), own, surfaces),
    [front, solid, flame, grain, glow, bulb] = await Promise.all([
      scene.pipeline('solid', 'front', { bodies: true, unpainted: true }),
      scene.pipeline('solid', 'solid', { bodies: true, again: true }),
      scene.finish('flame', 'flame'),
      scene.finish('grain', 'grain'),
      scene.finish('glow', 'glow'),
      scene.finish('bulb', 'bulb'),
    ]),
    bodies = scene.bodies(layPetrol(shape)),
    engine = gpu.createBuffer({ size: 176, usage: 0x40 | 0x08 }),
    places = gpu.createBuffer({ size: 16 * petrolGroups.length, usage: 0x80 | 0x08 }),
    field = gpu.createBuffer({ size: 8 * 64 * 32, usage: 0x80 | 0x08 }),
    flow = await createPetrolFlow(shared, shape),
    gas = createPetrolGas(shape),
    group = gpu.createBindGroup({
      layout: own,
      entries: [engine, places, field, flow.dots].map((buffer, binding) => ({
        binding,
        resource: { buffer },
      })),
    }),
    picture = scene.picture();
  /** ms at the last picture. */
  let drawn = 0,
    /** The flywheel and belt, laid for so many kg m². */
    drive: Readonly<{ inertia: number; bodies: ReturnType<typeof scene.bodies> }> | undefined;
  const all = (pass: GPURenderPassEncoder) => {
    picture.show(pass, group);
    pass.setPipeline(flame);
    pass.draw(4);
    pass.setPipeline(glow);
    pass.draw(4, petrolFlow.gases);
    pass.setPipeline(grain);
    pass.draw(2 * (petrolFlow.trail + 2), petrolFlow.gases + petrolFlow.drops);
    pass.setPipeline(bulb);
    pass.draw(4);
  };
  shared.assertAlive();
  return {
    machine,
    kind,
    prepare(encoder: GPUCommandEncoder, shown: PetrolShown, view: ViewTransform) {
      const { angle, flame: fire } = shown,
        rim = shape.top + (10 * shown.gap) / unit,
        units = 10 / unit,
        jets = shown.diesel,
        mixes = shown.carburettor,
        crown = petrolCrown(shape, angle),
        stand = petrolStand(shown.stand, shape),
        /** How brightly the burnt gas glows, also once the flame has reached all of it; less where strokes only flash by. */
        glows = (1 - 0.7 * shown.blur) * Math.min(1, Math.max(0, (shown.burntHeat - 1150) / 1250) ** 2),
        /** All but burnt out, the gas glows as far as the walls, which its ball no longer reaches as the piston sinks. */
        filled = fire.radius ? Math.max(0, Math.min(1, (fire.burnt - 0.9) / 0.08)) : +(glows > 0);
      // By the clock before the screen, so the gas moves alike at any frame rate.
      const at = performance.now(),
        passed = Math.max(0.004, Math.min(0.034, (at - drawn) / 1000)),
        asks = gas.next(shown, passed);
      drawn = at;
      if (asks) {
        flow.step(encoder, asks);
      }
      if (drive?.inertia !== shown.flywheel) {
        const old = drive;
        shared.deferCleanup(() => old?.bodies.dispose());
        drive = { inertia: shown.flywheel, bodies: scene.bodies(layDrive(shape, shown.flywheel)) };
      }
      const wheels = drive.bodies;
      gpu.queue.writeBuffer(places, 0, petrolPlaces(shape, shown));
      gpu.queue.writeBuffer(
        engine,
        0,
        new Float32Array([
          shown.seconds, crown, rim, units * fire.radius + 4 * half * filled,
          glows, Math.max(fire.burnt, filled), Math.max(0.03, units * fire.fine), shown.field ? (shown.rings ? 1 : 2) : 0,
          shown.fresh, shown.pressure / petrol.air.pressure * 300 / shown.heat, shown.heat, shown.exhaustHeat,
          shown.damage, +shown.spark, shown.blur, +fire.burning,
          units * (jets?.reach ?? 0), jets ? Math.tan(jets.cone / 2) : 0, jets ? (jets.injecting ? 1 : jets.injected && Math.max(0, 1 - jets.evaporated / jets.injected)) : 0, (jets?.rate ?? 0) / 1e5,
          jets?.burnt ?? 0, jets?.soot ?? 0, jets?.glow ?? 293, jets?.injected ?? 0,
          // The bowl's level over its floor, what flows from its jets, and how wet the pipe's wall is.
          units * (mixes?.level ?? 0), +((mixes?.main ?? 0) > 0), +((mixes?.idle ?? 0) > 0), Math.min(1, (mixes?.film ?? 0) / 3e-4),
          // Padded to the next four.
          jets && (jets.injecting || jets.gone > 0) ? units * jets.tips : 0, 0, 0, 0,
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
          }
        },
        (pass) => {
          bodies.draw(pass, 1, false);
          wheels.draw(pass, 1, false);
        },
      );
    },
    draw(pass: GPURenderPassEncoder) {
      all(pass);
    },
    dispose() {
      [scene, picture, bodies, flow, ...(drive ? [drive.bodies] : [])].forEach((one) => one.dispose());
      [engine, places, field].forEach((one) => one.destroy());
    },
  };
}
export type FieldPetrolArt = Awaited<ReturnType<typeof createFieldPetrol>>;
