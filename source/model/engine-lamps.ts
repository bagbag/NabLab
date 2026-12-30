/**
 * What loads the engine: a dynamo on a row of lamps. Its torque grows with the speed, so what the lamps take goes as the
 * speed squared. Each is rated for a tenth of the desk's largest load at the engine's full speed; the load switches them
 * on one after another, the last one partly, so that the lever stays smooth.
 */
import type { Machine } from './engine-machine';

export const lampCount = 10;
/** s in which a filament follows its power: set for lamps of some kW, whose glow lags by some tenths of a second. */
export const lampLags = 0.15;

/** How many lamps are switched on, the last in part, for `load` N m on the generator: the free one's, as at full speed.
 * Where it holds the speed, give the mean `rpm`: its voltage is then held too (set), and as many are on as take that
 * torque's power. */
export function lampsOn({ desk, speeds }: Machine, load: number, rpm: number = speeds.full) {
  const on = (load / (desk.load / lampCount)) * (rpm / speeds.full);
  return Math.min(lampCount, Math.max(0, on));
}
