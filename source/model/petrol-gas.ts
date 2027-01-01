import { valveLift } from './engine-gas';
import { createGasAsks, createReach, outside, type Teller } from './gas-asks';
import { petrol } from './petrol-engine';
import { petrolCrown, type EngineShape } from './petrol-parts';
import type { Spraying } from './petrol-shown';

const { PI, min, max, asin, exp, atan2, sin, cos } = Math,
  cycle = 4 * PI,
  /** Set: the injector opens this long before the intake does, and full mixture takes it so many drops over such an angle. */
  sprays = { from: (335 * PI) / 180, long: (120 * PI) / 180, drops: 520 },
  /** Drops drawn for a kg of petrol in the small engine: as many as the injector's for the petrol of one full stroke. */
  dropsFor = 1.3e7;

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

/** What the engine tells of the four-stroke's moment: the kept cycle's numbers, its sprays and the diesel's jets. */
function fourStroke(shape: EngineShape): Teller {
  const { half, top, unit, machine, bowlAcross } = shape,
    /** dm³ that a head unit cubed is, and head units that a metre is. */
    large = unit ** 3,
    units = 10 / unit,
    { whole: cap } = roomOf(shape),
    calm = { reach: 0, speed: 0, widens: 0, drives: 0 },
    deep = (r: number) => {
      const k = shape.bowl.findIndex(([at]) => at >= r);
      if (k <= 0) {
        return k === 0 ? shape.bowl[0]![1] : 0;
      }
      const [from, was] = shape.bowl[k - 1]!,
        [to, is] = shape.bowl[k]!;
      return was + ((r - from) / (to - from)) * (is - was);
    },
    /** The diesel's fire, from its nozzle. */
    reaching = createReach(
      [0, shape.roof - 0.03],
      [-half, half, petrolCrown(shape, PI) - top - units * 0.05, shape.roof],
      (x, y) => Math.hypot(x, y - shape.roof + shape.ball) < shape.ball,
    ),
    /** s before the eye that an injector's drop flies: the true time, slowed as the picture is. Set for the diesel, whose
     * drops the model does not follow one by one: 0.4 ms. */
    flies = (injects: Spraying | undefined, passed: number, went: number) =>
      injects && went > 0 ? ((injects.life || 4e-4) * passed) / went : 0,
    /** dm that it flies, as the run works out. */
    throwsOf = (injects: Spraying | undefined) => (injects ? units * injects.reach : 0);
  /** dm that the jets reached at the last picture, and 0 to 1 how black the diesel's fire has left the gas: it goes out
   * with it. */
  let reached = 0,
    soot = 0,
    /** The crank's angle at the last picture. */
    was: number | undefined;
  return (shown, { went, passed, anew, still }) => {
    const { angle, hands, flame, pressure, heat, carburettor: mixes, pipes } = shown,
      /** Radians the crank has gone on since the last picture. */
      turned = max(0, 2 * atan2(sin((angle - (was ?? angle)) / 2), cos((angle - (was ?? angle)) / 2))),
      smeared = shown.blur > 0.5,
      thin = pipes.denseIn / outside,
      thinOut = pipes.denseOut / outside,
      crown = petrolCrown(shape, smeared ? PI / 2 : angle) - top - units * shown.gap,
      mass = (pressure * (PI * half * half * -crown + cap) * large * 1e-3) / 287 / heat,
      lifts = (['intake', 'exhaust'] as const).map((name) => {
        const open = units * valveLift(machine[name], angle);
        // Less than the cells can tell is shut.
        return smeared ? 0.05 : open < 0.015 ? 0 : open;
      }),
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
      on = angle > sprays.from && angle < sprays.from + sprays.long * min(1.5, thin) && went > 0,
      jets = smeared ? undefined : shown.diesel,
      reach = units * (jets?.reach ?? 0),
      jet = jets
        ? {
            reach,
            speed: still || anew ? 0 : max(0, reach - reached) / passed,
            widens: Math.tan(jets.cone / 2),
            drives: jets.injecting ? 1 : 0,
          }
        : calm;
    reached = reach;
    was = angle;
    if (jets?.injected) {
      // Drawn: how much of the light so much soot takes, for the eye.
      soot = 1 - exp(-jets.soot / 0.25);
    }
    return {
      angle,
      turn: cycle,
      jump: 1.2,
      smeared,
      through: shown.through,
      // As if a pipe were as deep behind the cut as the cylinder, so that what passes a valve is as much on both sides.
      deep: PI * half * large,
      thin: pipes.denseIn / outside,
      thinOut: pipes.denseOut / outside,
      mouth: pipes.denseIn / outside,
      dense: [shown.boost ? pipes.denseCharge / outside : 1, thin, thinOut],
      chambers: [
        {
          pressure,
          gamma: petrol.fresh.gamma,
          intake: lifts[0] ? shown.intake : 0,
          exhaust: lifts[1] ? shown.exhaust : 0,
          burnt: 1 - shown.fresh,
          // The diesel's fire is all the burning gas; a flame's ball is what the run gives.
          burns: shown.diesel ? shown.diesel.burnt > 0.002 : flame.burning,
          had: shown.diesel ? undefined : flame.burnt,
          fire: (share) => [
            shown.diesel ? reaching(share, (x, y) => y > crown - deep(Math.abs(x))) : units * flame.radius,
            0,
          ],
          // The mean has no stroke that presses its gas.
          dense: smeared ? 1 : mass / ((PI * half * half * -crown + cap) * large * 1e-3) / outside,
          heat: smeared ? heat : max(shown.burntHeat, heat),
        },
      ],
      comes: pipes.mouth,
      passes: pipes.throttle,
      onward: pipes.onward,
      ...(shown.boost && {
        boost: {
          turbo: shown.boost.kind === 'turbo',
          charge: pipes.charge,
          spent: pipes.turbine,
          tank: pipes.denseCharge / outside,
          header: pipes.denseSpent / outside,
          rear: pipes.denseRear / outside,
        },
        rotor: shown.boost.kind === 'belt' && !shown.boost.smeared ? shown.boost.angle : undefined,
      }),
      crown,
      liftIn: lifts[0]!,
      liftOut: lifts[1]!,
      plate: 0.12 + 1.4 * hands.throttle,
      jet,
      soot: smeared ? 0 : soot,
      bang: smeared ? 0 : shown.bang,
      idles: smeared
        ? mixes && !(mixes.main > 0) && mixes.idle > 0 ? 700 : 0
        : mixes ? drops(mixes.idle) : 0, // prettier-ignore
      pumps: smeared || !mixes ? 0 : drops(mixes.pump),
      choke: shown.boost ? 0.9 * shown.boost.gate : 1.5 - 1.4 * (mixes?.choke ?? 0),
      life: flies(injects, passed, went),
      throws: throwsOf(injects),
      sprays: injects
        ? poured
        : smeared
          ? mixes && !(mixes.main > 0) ? 0 : 1500 * hands.mixture // prettier-ignore
          : mixes
            ? drops(mixes.main)
            : on
              ? ((sprays.drops * hands.mixture) / sprays.long) * (turned / passed)
              : 0,
    };
  };
}
export const createPetrolGas = (shape: EngineShape) => createGasAsks(fourStroke(shape));
