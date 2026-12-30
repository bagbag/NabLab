import hashWgsl from '../fields/hash.wgsl?raw';
import flameWgsl from '../fields/petrol-flame.wgsl?raw';
import lookWgsl from '../fields/petrol-look.wgsl?raw';
import { gapOf, petrol } from '../model/petrol-engine';
import { createPetrolGas } from '../model/petrol-gas';
import {
  layPetrol,
  petrolCrown,
  petrolGroups,
  petrolPlaces,
  petrolShape,
  petrolWords,
} from '../model/petrol-parts';
import type { PetrolShown } from '../model/petrol-shown';
import { petrolEye, petrolStands } from '../model/petrol-view';
import { solidEyeWords } from '../model/solid-camera';
import type { SurfaceName } from '../model/surfaces';
import type { ViewTransform } from '../model/view-transform';
import { createPetrolFlow, petrolFlow } from './petrol-flow';
import { createSolidScene, solidShader } from './solid-scene';
import type { WebGpuContext } from './webgpu-context';

const surfaces: readonly SurfaceName[] = ['brick', 'boards'],
  { half } = petrolShape;
export const petrolShader = [
  'diagnostic(off, derivative_uniformity);',
  petrolWords,
  `const TRAIL = ${petrolFlow.trail}u;`,
  'const SUNLIGHT = vec3f(3.9, 3.05, 2.15);',
  hashWgsl,
  solidShader(surfaces),
  lookWgsl,
  flameWgsl,
].join('\n');

/** The petrol engine to draw. */
export type FieldPetrol = PetrolShown;

export async function createFieldPetrol(shared: WebGpuContext) {
  const { gpu } = shared.device,
    storage = { type: 'read-only-storage' } as const,
    own = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 1, buffer: storage },
        { binding: 2, visibility: 2, buffer: storage },
        { binding: 3, visibility: 1, buffer: storage },
      ],
    }),
    scene = await createSolidScene(shared, petrolShader, own, surfaces),
    [solid, flame, grain] = await Promise.all([
      scene.pipeline('solid', 'solid', { bodies: true }),
      scene.finish('flame', 'flame'),
      scene.finish('grain', 'grain'),
    ]),
    bodies = scene.bodies(layPetrol()),
    engine = gpu.createBuffer({ size: 64, usage: 0x40 | 0x08 }),
    places = gpu.createBuffer({ size: 16 * petrolGroups.length, usage: 0x80 | 0x08 }),
    field = gpu.createBuffer({ size: 8 * 64 * 32, usage: 0x80 | 0x08 }),
    flow = await createPetrolFlow(shared),
    gas = createPetrolGas(),
    group = gpu.createBindGroup({
      layout: own,
      entries: [engine, places, field, flow.dots].map((buffer, binding) => ({
        binding,
        resource: { buffer },
      })),
    }),
    picture = scene.picture();
  /** ms at the last picture. */
  let drawn = 0;
  shared.assertAlive();
  return {
    prepare(encoder: GPUCommandEncoder, shown: PetrolShown, view: ViewTransform) {
      const { angle, hands, flame: fire } = shown,
        rim = petrolShape.top + 10 * gapOf(hands.compression),
        crown = petrolCrown(angle),
        stand = petrolStands[shown.stand],
        /** How brightly the burnt gas glows, also once the flame has reached all of it. */
        glows = Math.min(1, Math.max(0, (shown.burntHeat - 1300) / 1100)),
        /** All but burnt out, the gas glows as far as the walls, which its ball no longer reaches as the piston sinks. */
        filled = fire.radius ? Math.max(0, Math.min(1, (fire.burnt - 0.9) / 0.08)) : +(glows > 0);
      // By the clock before the screen, so the gas moves alike at any frame rate.
      const at = performance.now(),
        asks = gas.next(shown, Math.max(0.004, Math.min(0.034, (at - drawn) / 1000)));
      drawn = at;
      if (asks) {
        flow.step(encoder, asks);
      }
      gpu.queue.writeBuffer(places, 0, petrolPlaces(shown));
      gpu.queue.writeBuffer(
        engine,
        0,
        new Float32Array([
          shown.seconds, crown, rim, 10 * fire.radius + 4 * half * filled,
          glows, Math.max(fire.burnt, filled), Math.max(0.03, 10 * fire.fine), shown.field ? (shown.rings ? 1 : 2) : 0,
          shown.fresh, shown.pressure / petrol.air.pressure * 300 / shown.heat, shown.heat, shown.exhaustHeat,
          shown.damage, +shown.spark, 0, 0,
        ]),
      ); // prettier-ignore
      if (shown.field) {
        gpu.queue.writeBuffer(field, 0, shown.field as Float32Array<ArrayBuffer>);
      }
      picture.prepare(
        encoder,
        group,
        solidEyeWords(petrolEye(shown.stand, view), view.raster, stand, shown.seconds),
        (pass) => {
          pass.setPipeline(solid);
          bodies.draw(pass);
        },
        (pass) => bodies.draw(pass, 1, false),
      );
    },
    draw(pass: GPURenderPassEncoder) {
      picture.show(pass, group);
      pass.setPipeline(flame);
      pass.draw(4);
      pass.setPipeline(grain);
      pass.draw(2 * (petrolFlow.trail + 2), petrolFlow.gases + petrolFlow.drops);
    },
    dispose() {
      [scene, picture, bodies, flow].forEach((one) => one.dispose());
      [engine, places, field].forEach((one) => one.destroy());
    },
  };
}
export type FieldPetrolArt = Awaited<ReturnType<typeof createFieldPetrol>>;
