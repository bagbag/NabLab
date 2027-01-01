/**
 * What the two-stroke tells of the moment it shows (model/gas-asks.ts): the shown cycle's flows, its piston and its fire.
 */
import { hotBulb } from './engine-machine';
import { createGasAsks, createReach, outside, type Teller } from './gas-asks';
import { hotBulbAt, hotBulbCrown } from './hot-bulb-parts';

const { PI, min, max } = Math,
  calm = { reach: 0, speed: 0, widens: 0, drives: 0 },
  /** Set: so long before the top the pump sprays for so many degrees, and drops a second before the eye. */
  sprays = { from: (hotBulb.nozzle.before * 180) / PI, long: 25, drops: 900 };

function twoStroke(): Teller {
  const { head, bulb: at, bulbAcross, half } = hotBulbAt,
    /** The fire, from the middle of the bulb. */
    reaching = createReach(
      [at[0], at[1]],
      [at[0] - bulbAcross, hotBulbCrown(PI), Math.min(-half, at[1] - bulbAcross), Math.max(half, at[1] + bulbAcross)],
      (x, y) => (x > head && Math.abs(y) < half) || Math.hypot(x - at[0], y - at[1]) < bulbAcross,
    ); // prettier-ignore
  return (shown, { went }) => {
    const { angle, heat, pressure, pipes } = shown,
      bulb = shown.bulb!,
      smeared = shown.blur > 0.5,
      // Where no single stroke shows, air streams through with both ports open.
      crown = hotBulbCrown(smeared ? PI : angle),
      crankcase = bulb.crankcase / 1.013e5,
      /** Degrees since the top where the pump began, the way the engine counts. */
      since = ((bulb.engine * 180) / PI + sprays.from + 360) % 360,
      denseOut = pipes.denseOut / outside;
    return {
      angle,
      turn: 2 * PI,
      jump: 1.2,
      smeared,
      through: bulb.through,
      // As if a pipe were as deep behind the cut as the bore.
      deep: PI * hotBulbAt.half,
      thin: crankcase,
      thinOut: denseOut,
      mouth: 1,
      dense: [min(2, crankcase), min(2, crankcase), max(0.15, denseOut)],
      chambers: [
        {
          pressure,
          gamma: 1.33,
          // What goes up the passage, and out of the port.
          intake: shown.intake,
          exhaust: shown.exhaust,
          burnt: smeared ? bulb.spent : bulb.share,
          burns: bulb.rate > 0 || (bulb.burnt > 0.3 && crown < hotBulbAt.exhaust),
          fire: (share) => [reaching(share, (x) => x < crown), 0],
          dense: smeared ? 1 : min(6, max(0.3, ((pressure / 1.013e5) * 300) / heat)),
          heat: bulb.hottest,
        },
      ],
      // Through the air flaps into the crankcase, and from there up the passage.
      comes: bulb.flap,
      passes: shown.intake,
      onward: shown.exhaust,
      crown,
      crank: PI - angle,
      // Whether the air flaps stand open.
      liftIn: smeared || bulb.flap > 1e-3 ? 1 : 0,
      liftOut: 0,
      plate: 0,
      jet: calm,
      soot: 0,
      bang: 0,
      sprays: !smeared && bulb.fuel > 0 && since < sprays.long && went > 0 ? sprays.drops : 0,
      idles: 0,
      pumps: 0,
      choke: 0,
      life: 0.25,
      throws: 1,
    };
  };
}
export const createHotBulbGas = () => createGasAsks(twoStroke());
