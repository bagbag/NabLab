import type { GasSide } from './gas-pipe';

/** A small room full of gas, as openings meet it (`gasThrough` of `model/gas-pipe.ts`): kg, J and the marked kg in so many
 * m³. SI units. */
export function createGasRoom({
  volume,
  gas,
  gamma,
  outside,
}: Readonly<{
  volume: number;
  gas: number;
  gamma: number;
  outside: Readonly<{ pressure: number; heat: number }>;
}>) {
  const cv = gas / (gamma - 1),
    held = { mass: 0, energy: 0, marked: 0 };
  function fill() {
    held.mass = (outside.pressure * volume) / (gas * outside.heat);
    held.energy = held.mass * cv * outside.heat;
    held.marked = 0;
  }
  fill();
  return {
    held,
    volume,
    fill,
    side: (): GasSide & { share: number } => ({
      pressure: (held.energy * (gamma - 1)) / volume,
      heat: held.energy / held.mass / cv,
      gas,
      gamma,
      share: held.marked / held.mass,
    }),
    /** For some s so many kg/s come in, or leave below 0, with W of enthalpy and this marked share. */
    moves(seconds: number, flow: number, power: number, share: number) {
      held.mass += seconds * flow;
      held.energy += seconds * power;
      held.marked += seconds * flow * share;
    },
    /** What such a room of another size had in it, at its pressure and heat. */
    take(old: { held: Readonly<typeof held>; volume: number }) {
      const grows = volume / old.volume;
      Object.assign(held, { mass: grows * old.held.mass, energy: grows * old.held.energy, marked: grows * old.held.marked }); // prettier-ignore
    },
    save: () => [held.mass, held.energy, held.marked],
    load([mass, energy, marked]: readonly number[]) {
      Object.assign(held, { mass, energy, marked });
    },
  };
}
