/** Air that rushes: past bodies in the wind, and out of fans. */
import type { SceneHearing } from './scene-hearing';
import { steadyBeds } from './steady-sound';
import { tone } from './tone-sound';

type Steadies = NonNullable<SceneHearing['steady']>;
/** Louder and higher with `strength` and `pace`, 1 for a usual wind. */
const rush = (strength: number, pace: number, side: number, level: number) => ({
  of: steadyBeds.wind,
  level: level * strength,
  side,
  pace,
});

/** A body in the wind: its drag coefficient (runtime/wind-gauge.ts), the wind in world units a second, and its side. */
export type InWind = Readonly<{ id: string; drag: number; wind: number; side: number }>;
/** Scene seconds in which a rush swells up and goes. */
const swelling = 1;
/**
 * How hard the wind pulls at a body, either way, is the power it leaves in swirls, and swirls sound. A wing that lies well
 * in the wind is hardly heard, a stalled one is.
 */
export function createWindListener() {
  let last = 0,
    pulls = new Map<string, number>();
  return (now: number, bodies: readonly InWind[], usual: number): Steadies => {
    if (now < last) {
      pulls.clear();
    }
    const eased = 1 - Math.exp(-Math.max(0, now - last) / swelling);
    last = now;
    pulls = new Map(
      bodies.map(({ id, drag }) => {
        const before = pulls.get(id) ?? 0;
        return [id, before + eased * (Math.abs(drag) - before)];
      }),
    );
    return bodies.map(({ id, wind, side }) => {
      const speed = wind / usual;
      return rush(Math.sqrt(pulls.get(id)!) * speed ** 1.5, 0.6 + 0.4 * speed, side, 0.2);
    });
  };
}

/** Turns a second of a computer's fan at full speed, and its blades (app/chip-skin.ts). */
const fastest = 50,
  blades = 7;
/** A small fan at a share of its full speed: its air, and a faint tone as its blades pass. */
export const fanSounds = (share: number, side: number): Steadies => [
  rush(share ** 1.6, 0.6 + 0.8 * share, side, 0.24),
  tone('fan', fastest * blades * Math.max(0.05, share), 0.4 * share ** 1.6, side),
];

/** An air conditioner that blows so many metres a second into a room. */
export const roomAirSounds = (metres: number, side: number): Steadies => [
  rush(metres / 3, 0.7 + 0.15 * metres, side, 0.08),
];
