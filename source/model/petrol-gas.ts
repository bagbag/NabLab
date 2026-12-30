import { valveLift } from './engine-gas';
import { petrol } from './petrol-engine';
import { petrolCrown, type EngineShape } from './petrol-parts';
import type { PetrolShown } from './petrol-shown';

const { PI, min, max, asin, log, exp } = Math,
  cycle = 4 * PI,
  /** Set: the injector opens this long before the intake does, and full mixture takes it so many drops over such an angle. */
  sprays = { from: (335 * PI) / 180, long: (120 * PI) / 180, drops: 520 },
  /** Drops drawn for a kg of petrol: as many as the injector's for the petrol of one full stroke. */
  dropsFor = 1.3e7,
  room = petrol.air.pressure / 287 / 300;

/** dm² in the cut and dm³ over the crown's edge up to the rim's height that the roof and the bowl add. */
function roomOf({ half, roof, ball, bowl }: EngineShape) {
  let flat = ball * ball * asin(half / ball) - half * (ball - roof),
    whole = (PI * roof * roof * (3 * ball - roof)) / 3;
  bowl.slice(1).forEach(([r, deep], k) => {
    const [from, was] = bowl[k]!;
    flat += (r - from) * (was + deep);
    whole += (PI * (r - from) * (was * (2 * from + r) + deep * (from + 2 * r))) / 3;
  });
  return { flat, whole };
}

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
  /** Drops of petrol a second out of the injector or a carburettor's main jet, out of its idle hole and its pump; and its
   * choke's plate in radians from upright. */
  sprays: number;
  idles: number;
  pumps: number;
  choke: number;
  /** 0 to 1 while what is unburnt in the exhaust burns there. */
  bang: number;
  /** 0 to 1: how black the diesel's fire leaves the gas. */
  soot: number;
  /** The diesel's jets: dm that they reach, dm/s of their tips before the eye, how much each widens on its way, and
   * 0 to 1 how strongly they still drive the gas. */
  jet: Readonly<{ reach: number; speed: number; widens: number; drives: number }>;
}>;

/** What the picture's gas needs of the engine, from one picture to the next: the kept cycle's numbers, flat in the cut. */
export function createPetrolGas(shape: EngineShape) {
  const { half, top } = shape,
    { flat: dome, whole: cap } = roomOf(shape),
    calm = { reach: 0, speed: 0, widens: 0, drives: 0 };
  let last: Readonly<{ seconds: number; angle: number; pressure: number; reach: number }> | undefined,
    thin = 1,
    /** 0 to 1: how black the diesel's fire has left the gas. It goes out with it. */
    soot = 0,
    /** The last picture showed the mean. */
    mean = false;
  return {
    /** `passed`: s before the eye since the last picture. Nothing while the engine's time stands. */
    next(shown: PetrolShown, passed: number): PetrolFlowAsks | undefined {
      const { angle, hands, flame, pressure, heat, seconds, carburettor: mixes } = shown,
        went = last ? seconds - last.seconds : 0,
        choke = 1.5 - 1.4 * (mixes?.choke ?? 0),
        /** Drops a second before the eye. */
        drops = (flow: number) => (went > 0 ? (flow * dropsFor * went) / passed : 0),
        turned = last ? (((angle - last.angle + 3 * cycle) % cycle) + cycle) % cycle : 0,
        // A cycle's end joins the next one's start; anything farther begins anew.
        anew = !last || went < 0 || turned > 1.2;
      if (!anew && went === 0 && turned === 0) {
        return undefined;
      }
      if (shown.blur > 0.5) {
        // Nobody could see single strokes: the pipes show what goes through them on the whole.
        const crown = petrolCrown(shape, PI / 2) - top - 10 * shown.gap,
          flow = last && seconds > last.seconds ? (shown.through / room / (PI * half * half) / 1e-3) * 2 * half * ((seconds - last.seconds) / passed) : 0,
          first = !mean; // prettier-ignore
        last = { seconds, angle, pressure, reach: 0 };
        mean = true;
        return {
          seconds: passed, anew: first, crown, liftIn: 0.05, liftOut: 0.05, plate: 0.12 + 1.4 * hands.throttle, comes: flow, goes: flow,
          swells: 0, radius: 0, burnt: true, heat, outHeat: shown.exhaustHeat, dense: 1, thin, sprays: mixes && !(mixes.main > 0) ? 0 : 1500 * hands.mixture, idles: mixes && !(mixes.main > 0) && mixes.idle > 0 ? 700 : 0, pumps: 0, choke, bang: 0, jet: calm, soot: 0,
        }; // prettier-ignore
      }
      if (mean) {
        last = undefined;
        mean = false;
        return this.next(shown, passed);
      }
      const crown = petrolCrown(shape, angle) - top - 10 * shown.gap,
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
      const jets = shown.diesel,
        reach = 10 * (jets?.reach ?? 0),
        jet = jets
          ? {
              reach,
              speed: still ? 0 : max(0, reach - last!.reach) / passed,
              widens: Math.tan(jets.cone / 2),
              drives: jets.injecting ? 1 : 0,
            }
          : calm,
        // Drawn: the jets' fire spreads through the bowl from the nozzle, and out of it as far as the air is used up.
        fire =
          jets && jets.burnt > 0.002
            ? min(reach, 0.27) * (1 - exp(-12 * jets.burnt)) + 1.4 * jets.burnt ** 2 * (1 - shown.fresh)
            : 0;
      if (jets?.injected) {
        // Drawn: how much of the light so much soot takes, for the eye.
        soot = 1 - exp(-jets.soot / 0.25);
      }
      last = { seconds, angle, pressure, reach };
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
        jet,
        soot,
        radius: jets ? fire : 10 * flame.radius,
        // Where the diesel has air to spare, what refills the picture stays air.
        burnt: jets
          ? shown.fresh < 0.5 && (jets.injected ? jets.burnt > 0.9 : went > 0 && !lifts[0])
          : flame.radius > 0
            ? flame.burnt > 0.93
            : went > 0 && shown.fresh < 0.05 && !lifts[0],
        heat: max(shown.burntHeat, heat),
        outHeat: shown.exhaustHeat,
        dense: mass / ((PI * half * half * -crown + cap) * 1e-3) / room,
        thin,
        bang: shown.bang,
        idles: mixes ? drops(mixes.idle) : 0,
        pumps: mixes ? drops(mixes.pump) : 0,
        choke,
        sprays: mixes
          ? drops(mixes.main)
          : on
            ? ((sprays.drops * hands.mixture) / sprays.long) * (turned / passed)
            : 0,
      };
    },
  };
}
