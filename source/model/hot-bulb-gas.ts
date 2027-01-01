/**
 * What the two-stroke tells of the moment it shows (model/gas-asks.ts): the shown cycle's flows, its piston and its fire.
 */
import { hotBulb } from './engine-machine';
import { createGasAsks, outside, type Teller } from './gas-asks';
import { flapsOpen, hotBulbAt, hotBulbCrown } from './hot-bulb-parts';

const { PI, min, max } = Math,
  calm = { reach: 0, speed: 0, widens: 0, drives: 0 },
  /** Set: so long before the top the pump sprays for so many degrees, and drops a second before the eye. */
  sprays = { from: (hotBulb.nozzle.before * 180) / PI, long: 25, drops: 900 };

function twoStroke(): Teller {
  /** dm² of the bulb in the cut, and its m³. */
  const { bulbAcross } = hotBulbAt,
    flat = PI * bulbAcross ** 2,
    round = (4 / 3) * PI * hotBulb.bulb.radius ** 3;
  return (shown, { went }) => {
    const { angle, heat, pressure, pipes } = shown,
      bulb = shown.bulb!,
      smeared = shown.blur > 0.5,
      // Where no single stroke shows, air streams through with both ports open.
      crown = hotBulbCrown(smeared ? PI : angle),
      crankcase = bulb.crankcase / 1.013e5,
      /** Degrees since the top where the pump began, the way the engine counts. */
      since = ((bulb.engine * 180) / PI + sprays.from + 360) % 360,
      burns = bulb.rate > 0 || (bulb.burnt > 0.3 && crown < hotBulbAt.exhaust),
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
          burns,
          dense: smeared ? 1 : pressure / 287 / heat / outside,
          ...(smeared && { heat }),
        },
        {
          // The bulb, behind its neck.
          pressure,
          gamma: 1.33,
          intake: 0,
          exhaust: 0,
          burnt: bulb.inside > 0 ? bulb.within : 0,
          burns,
          dense: bulb.inside > 0 ? bulb.inside / round / outside : pressure / 287 / bulb.heat / outside,
          aside: flat,
        },
      ],
      // Through the air flaps into the crankcase, and from there up the passage.
      comes: bulb.flap,
      passes: shown.intake,
      onward: shown.exhaust,
      crown,
      crank: PI - angle,
      // How far the air flaps stand open.
      liftIn: flapsOpen(shown),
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
