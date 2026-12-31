/**
 * What the picture's gas needs of the Wankel, from one picture to the next (fields/petrol-flow.wgsl): the shaft's angle,
 * which moves the rotor, and for each chamber what passes its ports, how its gas swells and where it burns. Flat in the
 * cut: dm² and dm, the housing's width behind each.
 */
import { wankel } from './engine-machine';
import { petrol } from './petrol-engine';
import type { PetrolFlowAsks } from './petrol-gas';
import type { PetrolShown, ShownChamber } from './petrol-shown';

const { PI, log, max, min } = Math,
  cycle = 6 * PI,
  room = petrol.air.pressure / 287 / 300,
  width = 10 * wankel.width;

/** All but burnt out, it burns from end to end. */
export const flameIn = ({ burnt, from, to }: ShownChamber) =>
  burnt > 0.93 ? ([0, 1] as const) : ([from, to] as const);
/** The gas's density over the room's: what burns is hot and thin. */
const denseIn = ({ pressure, heat, hot, burnt }: ShownChamber) =>
  pressure / 287 / (burnt > 0.5 ? hot : heat) / room;

export function createWankelGas() {
  let last: Readonly<{ seconds: number; angle: number; pressures: readonly number[] }> | undefined;
  return {
    /** `passed`: s before the eye since the last picture. Nothing while the engine's time stands. */
    next(shown: PetrolShown, passed: number): PetrolFlowAsks | undefined {
      const { angle, seconds, hands, pipes, rotary } = shown,
        chambers = rotary!.chambers,
        went = last ? seconds - last.seconds : 0,
        turned = last ? (((angle - last.angle) % cycle) + cycle) % cycle : 0,
        // A cycle's end joins the next one's start; anything farther begins anew.
        anew = !last || went < 0 || (turned > 1.5 && shown.blur <= 0.5),
        /** Nobody could see single strokes: nothing is squeezed, and the pipes show what goes through on the whole. */
        smeared = shown.blur > 0.5;
      if (!anew && went === 0 && turned === 0) {
        return undefined;
      }
      const still = anew || !(went > 0),
        /** dm²/s before the eye of the cut, for kg/s of gas so dense over the room's. */
        flat = (flow: number, density: number) =>
          still ? 0 : ((1000 * flow) / (max(0.05, density) * room * width)) * (went / passed),
        thin = min(1.5, pipes.denseIn / room),
        thinOut = max(0.15, min(1.5, pipes.denseOut / room)),
        draws = chambers.map((one) => flat(one.intake, thin)),
        goes = chambers.map((one) => flat(one.exhaust, thinOut)),
        sum = (values: readonly number[]) => values.reduce((all, one) => all + one, 0),
        onward = flat(pipes.onward, thinOut),
        words = [
          ...chambers.flatMap((one, k) => [
            smeared ? 0 : goes[k]! - draws[k]!,
            smeared || still ? 0 : -log(one.pressure / last!.pressures[k]!) / petrol.fresh.gamma / passed,
            ...flameIn(one),
          ]),
          ...chambers.flatMap((one) => [max(one.hot, one.heat), denseIn(one), 0, 1 - one.fresh]),
        ],
        calm = { reach: 0, speed: 0, widens: 0, drives: 0 };
      words[14] = onward;
      last = { seconds, angle, pressures: chambers.map((one) => one.pressure) };
      return {
        seconds: passed,
        pace: smeared ? 0 : shown.pace,
        anew,
        crown: angle,
        liftIn: 0,
        liftOut: 0,
        plate: 0.12 + 1.4 * hands.throttle,
        comes: smeared ? onward : flat(pipes.mouth, thin),
        passes: smeared ? onward : flat(pipes.throttle, thin),
        draws: smeared ? onward : sum(draws),
        goes: smeared ? onward : sum(goes),
        onward,
        swells: 0,
        radius: 0,
        burnt: false,
        heat: shown.burntHeat,
        outHeat: pipes.heatOut,
        dense: 1,
        thin,
        thinOut,
        sprays: 0,
        idles: 0,
        pumps: 0,
        choke: 0,
        bang: 0,
        soot: 0,
        jet: calm,
        chambers: words,
        smeared,
      };
    },
  };
}
