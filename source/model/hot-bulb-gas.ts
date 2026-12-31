/**
 * What the two-stroke's gas in the cut needs of the engine from one picture to the next (runtime/petrol-flow.ts, which
 * reckons the four-strokes' in the same way, model/petrol-gas.ts): the shown cycle's flows, flat in the cut.
 */
import { hotBulb } from './engine-machine';
import { hotBulbAt, hotBulbCrown } from './hot-bulb-parts';
import type { PetrolFlowAsks } from './petrol-gas';
import type { PetrolShown } from './petrol-shown';

const { PI, min, max, log } = Math,
  calm = { reach: 0, speed: 0, widens: 0, drives: 0 },
  /** kg/m³ of the air outside. */
  room = 1.013e5 / 287 / 300,
  /** Set: so long before the top the pump sprays for so many degrees, and drops a second before the eye. */
  sprays = { from: (hotBulb.nozzle.before * 180) / PI, long: 25, drops: 900 };

export function createHotBulbGas() {
  let last: Readonly<{ seconds: number; engine: number; pressure: number; angle: number }> | undefined;
  let mean = false;
  return {
    /** `passed`: s before the eye since the last picture. Nothing while the picture stands. */
    next(shown: PetrolShown, passed: number): PetrolFlowAsks | undefined {
      const { angle, seconds, heat, pressure, pipes } = shown,
        bulb = shown.bulb!,
        went = last ? seconds - last.seconds : 0,
        turned = last ? Math.abs(Math.atan2(Math.sin(angle - last.angle), Math.cos(angle - last.angle))) : 0,
        anew = !last || went < 0 || turned > 1.2,
        crown = hotBulbCrown(angle),
        still = anew || !(went > 0),
        /** dm²/s of the cut for kg/s of gas of so many kg/m³, before the eye: as if a pipe were as deep behind the cut as the bore. */
        flat = (flow: number, density: number) =>
          still ? 0 : ((2000 * flow) / (PI * hotBulbAt.half * max(0.2, density))) * (went / passed),
        shut = crown < hotBulbAt.exhaust;
      if (!anew && went === 0 && turned === 0) {
        return undefined;
      }
      if (shown.blur > 0.5) {
        // Nobody could see single strokes: air streams through, both ports open, as much burnt gas in it as the run has.
        // (The crank turns too far from one picture to the next for `flat` to know it from a jump.)
        const flow =
            mean && went > 0 ? ((2000 * bulb.through) / (PI * hotBulbAt.half * room)) * (went / passed) : 0,
          first = !mean;
        last = { seconds, engine: bulb.engine, pressure, angle };
        mean = true;
        return {
          seconds: passed, pace: 0, anew: first, crown: hotBulbCrown(PI), liftIn: 1, liftOut: 0, plate: 0, comes: flow, passes: flow, draws: flow, goes: flow, onward: flow,
          swells: 0, radius: 0, burnt: false, heat: 900, outHeat: pipes.heatOut, dense: 1, thin: 1, thinOut: 0.6, jet: { ...calm, reach: flow }, soot: bulb.spent, bang: 0, sprays: 0, idles: 0, pumps: 0, choke: 0, life: 0.25, throws: 1,
        }; // prettier-ignore
      }
      if (mean) {
        last = undefined;
        mean = false;
        return this.next(shown, passed);
      }
      const transfer = flat(shown.intake, (room * bulb.crankcase) / 1.013e5),
        out = flat(shown.exhaust, pipes.denseOut),
        burning = bulb.rate > 0 || (bulb.burnt > 0.3 && shut),
        /** Degrees since the top where the pump began, the way the engine counts. */
        since = ((bulb.engine * 180) / PI + sprays.from + 360) % 360,
        swells = still ? 0 : -log(pressure / last!.pressure) / 1.33 / passed;
      last = { seconds, engine: bulb.engine, pressure, angle };
      return {
        seconds: passed,
        pace: shown.pace,
        anew,
        crown,
        // Whether the air flaps stand open.
        liftIn: bulb.flap > 1e-3 ? 1 : 0,
        liftOut: 0,
        plate: 0,
        comes: flat(bulb.flap, room),
        passes: transfer,
        draws: transfer,
        goes: out,
        onward: out,
        swells: burning ? swells : 0,
        // The fire's ball grows from the middle of the bulb, out of its neck and on into the cylinder.
        radius: burning ? 0.3 + 3.2 * bulb.burnt ** 1.5 : 0,
        burnt: burning && bulb.burnt > 0.92,
        heat: max(900, bulb.hottest),
        outHeat: pipes.heatOut,
        dense: min(6, max(0.3, ((pressure / 1.013e5) * 300) / heat)),
        thin: min(2, bulb.crankcase / 1.013e5),
        thinOut: 0.6,
        // Where the exhaust leaves the picture.
        jet: { ...calm, reach: out },
        soot: 0,
        bang: 0,
        sprays: bulb.fuel > 0 && since < sprays.long && went > 0 ? sprays.drops : 0,
        idles: 0,
        pumps: 0,
        choke: 0,
        life: 0.25,
        throws: 1.0,
      };
    },
  };
}
