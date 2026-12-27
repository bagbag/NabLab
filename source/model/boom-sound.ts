/**
 * One bang of a sonic boom as two ears hear it: the pressure jumps and falls back evenly, half of an N wave (Whitham 1952),
 * and the houses around and the country far off throw it on.
 */
import { draws } from './sound-tools';
import { heardAround, type Ears, type Surroundings } from './surroundings';

/** What the scene knows of a bang: how far to the side it comes from over how far from above, and its strength, 1 for a usual one. */
export type Boom = Readonly<{ across: number; loud: number }>;
/**
 * Metres up. The picture has room for a jet as low as 48 m, whose real bang would hurt; those that fly this fast are
 * kilometres up.
 */
const height = 7000;
/** Milliseconds in which a front rises. */
const rise = 0.2;
/** Seconds in which the pressure falls back, about what a jet of 17 m takes to pass. */
const falls = 0.1;
const boomSeconds = 6;
/** Pressure to loudspeaker: beside a thunder near by. The page's limit rounds the bangs, as recordings have them rounded. */
const loudness = 4;

/** The town under the jet, imitated: houses by chance and three walls near the listener. */
function town(): Surroundings {
  const chance = draws(12),
    wall = (x: number, z: number, turn: number) =>
      ({ at: [x, 0, z], face: [Math.sin(turn), 0, Math.cos(turn)], hard: 0.8 }) as const;
  return {
    obstacles: Array.from({ length: 3400 }, () => {
      const near = chance.even(),
        away = 12 + 1000 * Math.sqrt(near),
        turn = 2 * Math.PI * chance.even();
      return {
        at: [away * Math.sin(turn), 0, away * Math.cos(turn)],
        wide: chance.log(9, 24),
        tall: chance.log(5, 14) * (1.02 - near),
        hard: 0.9,
      };
    }),
    walls: [wall(-16, 10, 1.5), wall(24, 25, -1.8), wall(0, -30, 0.1)],
    hilly: 0.8,
  };
}

/** The bang and what follows it at both ears, `rate` samples a second. */
export function boomSound({ across, loud }: Boom, rate: number): Ears {
  const wave = Float64Array.from({ length: falls * rate }, (_, i) => {
    const t = i / rate;
    return loud * loudness * (1 - Math.exp((-2200 * t) / rise)) * (1 - t / falls);
  });
  return heardAround(wave, town(), [height * across, height, height], true, boomSeconds, rate);
}
