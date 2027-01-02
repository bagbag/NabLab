/**
 * Petrol that leaves an engine unburnt and lights in its hot header: it heats the gas there, and the blow, its sound and
 * what it does to a turbine follow from the gas line (`model/gas-line.ts`). SI units.
 */
import type { GasLine } from './gas-line';
import { petrol } from './petrol-engine';

const { min, PI } = Math;

/** s it burns (set: a flame of 50 m/s along the header that it fills), m of that header, and the share that burns before
 * it leaves it (set); K from which the gas lights it (set). */
const fire = {
  lasts: 6e-3,
  along: 0.3,
  share: 0.15,
  lights: 750,
} as const;

/** kg of petrol in a kg of fresh gas of this mixture, as far as its air can burn it. Thinner than some 0.6 of the right
 * mixture it does not light (set, near petrol's lean limit of flammability). */
export const burnable = (mixture: number) => (mixture < 0.6 ? 0 : min(1, mixture) / (mixture + petrol.fuel.air)); // prettier-ignore

/** `size`: of the engine's stroke by the small one's; `opens`: where on its cycle the exhaust does. */
export function createExhaustFire(
  size: number,
  opens: number,
  chance: () => number,
  line: () => GasLine['after'],
) {
  /** kg of unburnt petrol in the exhaust, and what it takes to light. */
  let pooled = 0,
    needs = 5e-6 * size,
    /** What lights in this cycle's exhaust, and kg of it still to burn. */
    bang: Readonly<{ angle: number; fuel: number }> | undefined,
    left = 0;
  return {
    /** On by so many s to this angle. */
    step(seconds: number, angle: number) {
      if (bang && left > 0 && angle >= bang.angle) {
        const kg = min(left, (bang.fuel * seconds) / fire.lasts);
        left -= kg;
        line().heats(fire.share * kg * petrol.fuel.heat, fire.along);
      }
    },
    /** A cycle ends in which so much came out unburnt and the gas left the cylinder so hot: gives what burnt in it. */
    turn({ heat, fuel }: Readonly<{ heat: number; fuel: number }>) {
      // A quarter of what lay in the pipe is blown out; enough of it lights where a hot charge follows and meets it.
      pooled = 0.75 * pooled + fuel;
      const was = bang,
        lights = pooled > needs && heat > fire.lights;
      // It lights in the cycle that now begins.
      bang = lights ? { angle: opens + (0.12 + 0.3 * chance()) * PI, fuel: pooled } : undefined;
      left = bang?.fuel ?? 0;
      if (lights) {
        pooled = 0;
        needs = size * (3e-6 + 8e-6 * chance());
      }
      return was;
    },
  };
}
