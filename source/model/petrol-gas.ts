import { valveLift } from './engine-gas';
import { petrol } from './petrol-engine';
import { petrolCrown, type EngineShape } from './petrol-parts';
import type { PetrolShown, Spraying } from './petrol-shown';

const { PI, min, max, asin, log, exp } = Math,
  cycle = 4 * PI,
  /** Set: the injector opens this long before the intake does, and full mixture takes it so many drops over such an angle. */
  sprays = { from: (335 * PI) / 180, long: (120 * PI) / 180, drops: 520 },
  /** Drops drawn for a kg of petrol in the small engine: as many as the injector's for the petrol of one full stroke. */
  dropsFor = 1.3e7,
  room = petrol.air.pressure / 287 / 300;

/** In head units: dm² in the cut and dm³ over the crown's edge up to the rim's height that the roof and the bowl add. */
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

/** What the engine tells: lengths in head units (model/petrol-parts.ts), areas flat in the cut, times before the eye. */
export type PetrolFlowAsks = Readonly<{
  /** s before the eye since the last time. */
  seconds: number;
  /** Radians a second of the crank that moves the walls in the grid; 0 where they stand. */
  pace: number;
  /** Begins afresh: nothing of the last picture goes on. */
  anew: boolean;
  /** Of the crown over the bore's rim, and of the valves' lifts. */
  crown: number;
  liftIn: number;
  liftOut: number;
  /** Radians of the throttle's plate from upright. */
  plate: number;
  /** dm²/s that come in at the mouth, pass the throttle and the intake's valve, leave through the exhaust's, and stream
   * on where the drawn exhaust ends. Between two of them the gas is pressed together or swells. */
  comes: number;
  passes: number;
  draws: number;
  goes: number;
  onward: number;
  /** 1/s by which what has not burnt swells; the ball of flame; all has burnt. */
  swells: number;
  radius: number;
  burnt: boolean;
  /** K of the burnt gas in the cylinder and in the exhaust. */
  heat: number;
  outHeat: number;
  /** Densities over the room's: in the cylinder, behind the throttle and in the exhaust. */
  dense: number;
  thin: number;
  thinOut: number;
  /** Drops of petrol a second out of the injector or a carburettor's main jet, out of its idle hole and its pump; and its
   * choke's plate in radians from upright. */
  sprays: number;
  idles: number;
  pumps: number;
  choke: number;
  /** 0 to 1 while what is unburnt in the exhaust burns there. */
  bang: number;
  /** s before the eye that a direct injector's drop lasts, and dm that it flies in that time. */
  life?: number;
  throws?: number;
  /** 0 to 1: how black the diesel's fire leaves the gas. */
  soot: number;
  /** The diesel's jets: dm that they reach, dm/s of their tips before the eye, how much each widens on its way, and
   * 0 to 1 how strongly they still drive the gas. */
  jet: Readonly<{ reach: number; speed: number; widens: number; drives: number }>;
  /** The Wankel's three chambers (model/wankel-gas.ts), as `Asked.chambers` in fields/petrol-flow.wgsl takes them;
   * `crown` is then the shaft's angle. */
  chambers?: readonly number[];
  /** Of the Wankel: its shaft turns too fast for its rotor to be followed. */
  smeared?: boolean;
}>;

/** What the picture's gas needs of the engine, from one picture to the next: the kept cycle's numbers, flat in the cut. */
export function createPetrolGas(shape: EngineShape) {
  const { half, top, unit, machine, bowlAcross } = shape,
    /** dm³ that a head unit cubed is, and head units that a metre is. */
    large = unit ** 3,
    units = 10 / unit,
    { whole: cap } = roomOf(shape),
    calm = { reach: 0, speed: 0, widens: 0, drives: 0 },
    /** s before the eye that an injector's drop flies: the true time, slowed as the picture is. Set for the diesel, whose
     * drops the model does not follow one by one: 0.4 ms. */
    flies = (injects: Spraying | undefined, passed: number, went: number) =>
      injects && went > 0 ? ((injects.life || 4e-4) * passed) / went : 0,
    /** dm that it flies, as the run works out. */
    throwsOf = (injects: Spraying | undefined) => (injects ? units * injects.reach : 0);
  let last: Readonly<{ seconds: number; angle: number; pressure: number; reach: number }> | undefined,
    /** 0 to 1: how black the diesel's fire has left the gas. It goes out with it. */
    soot = 0,
    /** The last picture showed the mean. */
    mean = false;
  return {
    /** `passed`: s before the eye since the last picture. Nothing while the engine's time stands. */
    next(shown: PetrolShown, passed: number): PetrolFlowAsks | undefined {
      const { angle, hands, flame, pressure, heat, seconds, carburettor: mixes, pipes } = shown,
        thin = min(1.5, pipes.denseIn / room),
        thinOut = min(1.5, pipes.denseOut / room),
        went = last ? seconds - last.seconds : 0,
        choke = 1.5 - 1.4 * (mixes?.choke ?? 0),
        /** Drops a second before the eye. */
        drops = (flow: number) => (went > 0 ? (flow * dropsFor * went) / passed / large : 0),
        /** An injector in the head: the drops for what it sprayed since the last picture. */
        injects: Spraying | undefined = shown.diesel
          ? {
              gone: shown.diesel.gone,
              lift: shown.diesel.lift,
              life: 0,
              // The jets' tips, at most at the bowl's wall.
              reach: Math.min(shown.diesel.tips, (0.945 * bowlAcross) / units),
            }
          : shown.direct,
        poured = injects && passed > 0 ? (injects.gone * dropsFor) / passed / large : 0,
        turned = last ? (((angle - last.angle + 3 * cycle) % cycle) + cycle) % cycle : 0,
        // A cycle's end joins the next one's start; anything farther begins anew.
        anew = !last || went < 0 || turned > 1.2;
      if (!anew && went === 0 && turned === 0) {
        return undefined;
      }
      if (shown.blur > 0.5) {
        // Nobody could see single strokes: the pipes show what goes through them on the whole.
        const crown = petrolCrown(shape, PI / 2) - top - units * shown.gap,
          flow = last && seconds > last.seconds ? (shown.through / room / (PI * half * half) / 1e-3 / large) * 2 * half * ((seconds - last.seconds) / passed) : 0,
          first = !mean; // prettier-ignore
        last = { seconds, angle, pressure, reach: 0 };
        mean = true;
        return {
          seconds: passed, pace: 0, anew: first, crown, liftIn: 0.05, liftOut: 0.05, plate: 0.12 + 1.4 * hands.throttle, comes: flow, passes: flow, draws: flow, goes: flow, onward: flow,
          swells: 0, radius: 0, burnt: true, heat, outHeat: shown.exhaustHeat, dense: 1, thin, thinOut, sprays: injects ? poured : mixes && !(mixes.main > 0) ? 0 : 1500 * hands.mixture, idles: mixes && !(mixes.main > 0) && mixes.idle > 0 ? 700 : 0, pumps: 0, choke, bang: 0, jet: calm, soot: 0, life: flies(injects, passed, went), throws: throwsOf(injects),
        }; // prettier-ignore
      }
      if (mean) {
        last = undefined;
        mean = false;
        return this.next(shown, passed);
      }
      const crown = petrolCrown(shape, angle) - top - units * shown.gap,
        mass = (pressure * (PI * half * half * -crown + cap) * large * 1e-3) / 287 / heat,
        lifts = (['intake', 'exhaust'] as const).map((name) => {
          const open = units * valveLift(machine[name], angle);
          // Less than the cells can tell is shut.
          return open < 0.015 ? 0 : open;
        }),
        still = anew || !(went > 0),
        /** dm²/s of the cut for kg/s of gas so dense, before the eye: as if a pipe were as deep behind the cut as the
         * cylinder, so that what passes a valve is as much on both sides. */
        flat = (flow: number, density: number) =>
          still ? 0 : ((2000 * flow) / (PI * half * density * large)) * (went / passed),
        swells = still ? 0 : -log(pressure / last!.pressure) / petrol.fresh.gamma / passed;
      const on = angle > sprays.from && angle < sprays.from + sprays.long * thin && went > 0;
      const jets = shown.diesel,
        reach = units * (jets?.reach ?? 0),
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
            ? min(reach, bowlAcross) * (1 - exp(-12 * jets.burnt)) + 1.4 * jets.burnt ** 2 * (1 - shown.fresh)
            : 0;
      if (jets?.injected) {
        // Drawn: how much of the light so much soot takes, for the eye.
        soot = 1 - exp(-jets.soot / 0.25);
      }
      last = { seconds, angle, pressure, reach };
      return {
        seconds: passed,
        pace: shown.pace,
        anew,
        crown,
        liftIn: lifts[0]!,
        liftOut: lifts[1]!,
        plate: 0.12 + 1.4 * hands.throttle,
        // Behind a tank, what comes to the throttle comes out of that, not from the mouth.
        comes: flat(shown.boost ? pipes.throttle : pipes.mouth, pipes.denseIn),
        passes: flat(pipes.throttle, pipes.denseIn),
        draws: lifts[0] ? flat(shown.intake, pipes.denseIn) : 0,
        goes: lifts[1] ? flat(shown.exhaust, pipes.denseOut) : 0,
        onward: flat(pipes.onward, pipes.denseOut),
        swells,
        jet,
        soot,
        radius: jets ? fire : units * flame.radius,
        // Where the diesel has air to spare, what refills the picture stays air.
        burnt: jets
          ? shown.fresh < 0.5 && (jets.injected ? jets.burnt > 0.9 : went > 0 && !lifts[0])
          : flame.radius > 0
            ? flame.burnt > 0.93
            : went > 0 && shown.fresh < 0.05 && !lifts[0],
        heat: max(shown.burntHeat, heat),
        outHeat: pipes.heatOut,
        dense: mass / ((PI * half * half * -crown + cap) * large * 1e-3) / room,
        thin,
        thinOut,
        bang: shown.bang,
        idles: mixes ? drops(mixes.idle) : 0,
        pumps: mixes ? drops(mixes.pump) : 0,
        choke,
        life: flies(injects, passed, went),
        throws: throwsOf(injects),
        sprays: injects
          ? poured
          : mixes
            ? drops(mixes.main)
            : on
              ? ((sprays.drops * hands.mixture) / sprays.long) * (turned / passed)
              : 0,
      };
    },
  };
}
