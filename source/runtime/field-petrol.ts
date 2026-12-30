import hashWgsl from '../fields/hash.wgsl?raw';
import flameWgsl from '../fields/petrol-flame.wgsl?raw';
import lookWgsl from '../fields/petrol-look.wgsl?raw';
import { gapOf, petrol } from '../model/petrol-engine';
import {
  layPetrol,
  petrolCrown,
  petrolGroups,
  petrolPlaces,
  petrolShape,
  petrolWays,
  petrolWords,
} from '../model/petrol-parts';
import type { PetrolShown } from '../model/petrol-shown';
import { petrolEye, petrolStands } from '../model/petrol-view';
import { solidEyeWords } from '../model/solid-camera';
import type { SurfaceName } from '../model/surfaces';
import type { ViewTransform } from '../model/view-transform';
import { createSolidScene, solidShader } from './solid-scene';
import type { WebGpuContext } from './webgpu-context';

const surfaces: readonly SurfaceName[] = ['brick', 'boards'],
  /** Grains of gas on their way in, on their way out, and in a full cylinder. */
  grains = { in: 700, out: 900, cylinder: 2200 },
  /** ms that the eye adds up. */
  exposure = 1000 / 15,
  { half, roof } = petrolShape,
  /** kg of fresh air that fill the cylinder at its largest. */
  full = (petrol.air.pressure / 287 / 330) * 2 * petrol.crank.radius * (Math.PI / 4) * petrol.bore ** 2;
export const petrolShader = [
  'diagnostic(off, derivative_uniformity);',
  petrolWords,
  `const GRAINS_IN = ${grains.in}u; const GRAINS_OUT = ${grains.out}u;`,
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
    engine = gpu.createBuffer({ size: 128, usage: 0x40 | 0x08 }),
    places = gpu.createBuffer({ size: 16 * petrolGroups.length, usage: 0x80 | 0x08 }),
    field = gpu.createBuffer({ size: 8 * 64 * 32, usage: 0x80 | 0x08 }),
    steps = Float32Array.from(petrolWays.flatMap((way) => way.steps.flat())),
    ways = gpu.createBuffer({ size: steps.byteLength, usage: 0x80 | 0x08 }),
    group = gpu.createBindGroup({
      layout: own,
      entries: [engine, places, field, ways].map((buffer, binding) => ({
        binding,
        resource: { buffer },
      })),
    }),
    picture = scene.picture();
  gpu.queue.writeBuffer(ways, 0, steps);
  /** How far the gas has got, summed up from what flows; and how that was over the eye's last moments: its grains leave streaks from there. */
  let now = { seconds: 0, crown: 0, share: 0, came: 0, went: 0, stir: 0, spin: 0 },
    before = now,
    leaves = 0,
    /** ms at the last picture. */
    drawn = 0;
  const goOn = (shown: PetrolShown, crown: number, rim: number) => {
    const { seconds, heat, pressure } = shown,
      dt = seconds - now.seconds;
    if (!dt && now.share) {
      return;
    }
    const volume = Math.PI * half * half * (rim - crown + roof / 2) * 1e-3,
      share = Math.min(1.05, (pressure * volume) / 287 / heat / full),
      /** Channel lengths that this much gas fills a second. */
      ways = (flow: number, k: 0 | 1, kelvin: number) => {
        const { long, wide } = petrolWays[k];
        return (flow * 287 * kelvin) / petrol.air.pressure / (Math.PI * wide * wide * 1e-2) / (long * 0.1);
      },
      still = dt <= 0 || dt > 0.02,
      step = still ? 0 : dt;
    leaves = shown.exhaust > Math.abs(shown.intake) ? 1 : shown.intake > 0 ? 0 : leaves;
    // What streams in makes the gas tumble, and that dies away within a stroke or two.
    const spin = now.spin + step * (Math.max(0, shown.intake) * 2.5e6 - now.spin * 90),
      next = {
        seconds,
        crown,
        share,
        came: now.came + step * ways(shown.intake, 0, 320),
        went: now.went + step * ways(shown.exhaust, 1, shown.exhaustHeat),
        stir: now.stir + step * spin,
        spin,
      };
    // By the clock before the screen, so a streak is as long at any frame rate.
    const passed = performance.now() - drawn,
      follows = still ? 1 : 1 - Math.exp(-passed / exposure);
    drawn += passed;
    before = {
      ...next,
      crown: before.crown + (crown - before.crown) * follows,
      share: before.share + (share - before.share) * follows,
      came: before.came + (next.came - before.came) * follows,
      went: before.went + (next.went - before.went) * follows,
      stir: before.stir + (next.stir - before.stir) * follows,
    };
    now = next;
  };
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
      goOn(shown, crown, rim);
      gpu.queue.writeBuffer(places, 0, petrolPlaces(shown));
      gpu.queue.writeBuffer(
        engine,
        0,
        new Float32Array([
          shown.seconds, crown, rim, 10 * fire.radius + 4 * half * filled,
          glows, Math.max(fire.burnt, filled), Math.max(0.03, 10 * fire.fine), shown.field ? (shown.rings ? 1 : 2) : 0,
          shown.fresh, shown.pressure / petrol.air.pressure * 300 / shown.heat, shown.heat, shown.exhaustHeat,
          shown.damage, +shown.spark, leaves, 0,
          ...[now, before].flatMap((one) => [one.crown, one.share, one.came, one.went, one.stir, 0, 0, 0]),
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
      pass.draw(4, grains.in + grains.out + grains.cylinder);
    },
    dispose() {
      [scene, picture, bodies].forEach((one) => one.dispose());
      [engine, places, field, ways].forEach((one) => one.destroy());
    },
  };
}
export type FieldPetrolArt = Awaited<ReturnType<typeof createFieldPetrol>>;
