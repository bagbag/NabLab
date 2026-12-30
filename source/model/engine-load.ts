/**
 * What loads the engine: a dynamo on a load bank of ten coils of resistance wire in open air, as generators are tested on,
 * and one 100 W bulb that is always on it. The coils' torque grows with the speed, so what they take goes as the speed
 * squared. Each is rated for a tenth of the desk's largest load at the engine's full speed; the load switches them on one
 * after another, the last one partly, so that the lever stays smooth. The bulb's 100 W is left out of the load.
 */
import type { Machine } from './engine-machine';

export const coilCount = 10;
/** Set: K of a coil at its rating; s in which its wire would reach that if it gave none of its power off; s in which the
 * bulb's filament follows. */
export const coilRated = 1173,
  coilHeats = 4,
  bulbLags = 0.15;
/** K of the workshop's air. */
export const coilCold = 293;

/** kW that a coil takes at its rating. */
export const coilKilowatts = ({ desk, speeds }: Machine) =>
  (desk.load * speeds.full * Math.PI) / (coilCount * 3e4);

/** How many coils are switched on, the last in part, for `torque` N m on the generator, and the share of its rating that
 * each gets. A free generator's voltage goes with the speed: `torque` is what it would take at full speed, `rpm` the
 * speed now. A holding one's voltage is held (set): `torque` is what it takes, `rpm` the mean speed. A coil or filament
 * beyond its rating would burn through; that is left out, and its power held at 1.6 times. */
export function loadOn({ desk, speeds }: Machine, held: boolean, torque: number, rpm: number) {
  const on = (torque / (desk.load / coilCount)) * (held ? rpm / speeds.full : 1);
  return {
    on: Math.min(coilCount, Math.max(0, on)),
    share: held ? 1 : Math.min(1.6, (rpm / speeds.full) ** 2),
  };
}

/** K of a coil `seconds` after it had `kelvin`, on `share` of its rated power, all of which it gives off as radiation. */
export function coilWarmed(kelvin: number, share: number, seconds: number) {
  const steps = Math.ceil(seconds / 0.1);
  let now = kelvin;
  for (let k = 0; k < steps; k++) {
    const off = (now ** 4 - coilCold ** 4) / (coilRated ** 4 - coilCold ** 4);
    now += (((coilRated - coilCold) * (share - off)) / coilHeats) * (seconds / steps);
  }
  return now;
}
