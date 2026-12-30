import { gapOf, petrol, valveLift } from './petrol-engine';
import { petrolCrown, petrolShape } from './petrol-parts';
import type { PetrolShown } from './petrol-shown';

const { half, roof, ball, top } = petrolShape,
  { PI, min, max, asin, log } = Math,
  cycle = 4 * PI,
  /** dm² of the roof's segment in the cut, and dm³ of its cap. */
  dome = ball * ball * asin(half / ball) - half * (ball - roof),
  cap = (PI * roof * roof * (3 * ball - roof)) / 3,
  /** Set: the injector opens this long before the intake does, and full mixture takes it so many drops over such an angle. */
  sprays = { from: (335 * PI) / 180, long: (120 * PI) / 180, drops: 520 },
  room = petrol.air.pressure / 287 / 300;

/** What the engine tells: lengths in dm, areas flat in the cut, times before the eye. */
export type PetrolFlowAsks = Readonly<{
  /** s before the eye since the last time. */
  seconds: number;
  /** Begins afresh: nothing of the last picture goes on. */
  anew: boolean;
  /** Of the crown over the bore's rim, and of the valves' lifts. */
  crown: number;
  liftIn: number;
  liftOut: number;
  /** Radians of the throttle's plate from upright. */
  plate: number;
  /** dm²/s that come in and go out through the valves. */
  comes: number;
  goes: number;
  /** 1/s by which what has not burnt swells; the ball of flame; all has burnt. */
  swells: number;
  radius: number;
  burnt: boolean;
  /** K of the burnt gas in the cylinder and in the exhaust. */
  heat: number;
  outHeat: number;
  /** Densities over the room's: in the cylinder, and behind the throttle. */
  dense: number;
  thin: number;
  /** Drops of petrol a second. */
  sprays: number;
  /** 0 to 1 while what is unburnt in the exhaust burns there. */
  bang: number;
}>;

/** What the picture's gas needs of the engine, from one picture to the next: the kept cycle's numbers, flat in the cut. */
export function createPetrolGas() {
  let last: Readonly<{ seconds: number; angle: number; pressure: number }> | undefined,
    thin = 1,
    /** The last picture showed the mean. */
    mean = false;
  return {
    /** `passed`: s before the eye since the last picture. Nothing while the engine's time stands. */
    next(shown: PetrolShown, passed: number): PetrolFlowAsks | undefined {
      const { angle, hands, flame, pressure, heat, seconds } = shown,
        went = last ? seconds - last.seconds : 0,
        turned = last ? (((angle - last.angle + 3 * cycle) % cycle) + cycle) % cycle : 0,
        // A cycle's end joins the next one's start; anything farther begins anew.
        anew = !last || went < 0 || turned > 1.2;
      if (!anew && went === 0 && turned === 0) {
        return undefined;
      }
      if (shown.blur > 0.5) {
        // Nobody could see single strokes: the pipes show what goes through them on the whole.
        const crown = petrolCrown(PI / 2) - top - 10 * gapOf(hands.compression),
          flow = last && seconds > last.seconds ? (shown.through / room / (PI * half * half) / 1e-3) * 2 * half * ((seconds - last.seconds) / passed) : 0,
          first = !mean; // prettier-ignore
        last = { seconds, angle, pressure };
        mean = true;
        return {
          seconds: passed, anew: first, crown, liftIn: 0.05, liftOut: 0.05, plate: 0.12 + 1.4 * hands.throttle, comes: flow, goes: flow,
          swells: 0, radius: 0, burnt: true, heat, outHeat: shown.exhaustHeat, dense: 1, thin, sprays: 1500 * hands.mixture, bang: 0,
        }; // prettier-ignore
      }
      if (mean) {
        last = undefined;
        mean = false;
        return this.next(shown, passed);
      }
      const crown = petrolCrown(angle) - top - 10 * gapOf(hands.compression),
        mass = (pressure * (PI * half * half * -crown + cap) * 1e-3) / 287 / heat,
        lifts = (['intake', 'exhaust'] as const).map((name) => {
          const open = 10 * valveLift(petrol[name], angle);
          // Less than the cells can tell is shut.
          return open < 0.015 ? 0 : open;
        }),
        /** dm²/s of the cut for kg/s through a valve, before the eye. */
        flat = ((2 * half * -crown + dome) / mass) * (went / passed),
        still = anew || !(went > 0),
        swells = still ? 0 : -log(pressure / last!.pressure) / petrol.fresh.gamma / passed;
      if (lifts[0]! > 0.03 && shown.intake > 0) {
        thin += (max(0.15, min(1, pressure / petrol.air.pressure)) - thin) * (1 - Math.exp(-turned / 0.3));
      }
      const on = angle > sprays.from && angle < sprays.from + sprays.long * thin && went > 0;
      last = { seconds, angle, pressure };
      return {
        seconds: passed,
        anew,
        crown,
        liftIn: lifts[0]!,
        liftOut: lifts[1]!,
        plate: 0.12 + 1.4 * hands.throttle,
        comes: still || !lifts[0] ? 0 : flat * shown.intake,
        goes: still || !lifts[1] ? 0 : flat * shown.exhaust,
        swells,
        radius: 10 * flame.radius,
        burnt: flame.radius > 0 ? flame.burnt > 0.93 : went > 0 && shown.fresh < 0.05 && !lifts[0],
        heat: max(shown.burntHeat, heat),
        outHeat: shown.exhaustHeat,
        dense: mass / ((PI * half * half * -crown + cap) * 1e-3) / room,
        thin,
        bang: shown.bang,
        sprays: on ? ((sprays.drops * hands.mixture) / sprays.long) * (turned / passed) : 0,
      };
    },
  };
}
