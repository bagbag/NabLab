import type { EmitterProducer } from './complex-field';
/** Steady tones: what someone hears where a picture says "Microphone", and the hum of a wire in the wind. */
import { openSpaceSpeed, emitterDopplerField, emitterRetarded, type EmitterSample } from './emitter';

/** A tone as it is heard now. It keeps its pitch in slow motion, and moves to another one without a step. */
export type Tone = Readonly<{
  /** What it comes from: a tone from something else is another tone, and does not slide to this one. */
  from: string;
  hertz: number;
  /** Its amplitude, 1 the most a loudspeaker takes; how far to the side, -1 to 1. */
  level: number;
  side: number;
}>;

/**
 * Hertz for one turn a second in the picture. Sound in air: a world unit is a metre there, so the pitch is the real one.
 * The others are too slow to hear and are raised: the source that drives by, the plate and the wake of a post.
 */
export const pitches = { air: 343 / openSpaceSpeed, passing: 65, plate: 440, wire: 250 } as const;

/** The most a tone gets to. It never tires, but a listener does; and what the page's limit bends is no pure tone. */
const most = 0.09;
/** A tone as strong as `strength` shares of a usual one; a high one is softer, as ears hear it louder. */
export const tone = (from: string, hertz: number, strength: number, side = 0): Tone => ({
  from,
  hertz,
  level: most * Math.tanh(Math.max(0, strength)) * Math.min(1, (400 / hertz) ** 0.6),
  side,
});

/**
 * The mean square of a wave over its last `turn` seconds, from what a grid keeps: a mean that fades within `fades` seconds,
 * and so lags behind a pulse that has passed. `kept` are its readings, the newest last; before the first there was nothing.
 */
export function lately(
  kept: readonly Readonly<{ time: number; push: number }>[],
  turn: number,
  fades: number,
): number {
  const last = kept.at(-1),
    span = kept.filter(({ time }) => last && time >= last.time - turn);
  if (!last || !span.length) {
    return 0;
  }
  const before = span[0] === kept[0] ? 0 : span[0].push,
    sum = span
      .slice(1)
      .reduce((all, { time, push }, k) => all + ((push + span[k].push) / 2) * (time - span[k].time), 0);
  return Math.max(0, (fades * (last.push - before) + sum) / turn);
}

/** What a source sounds like that moves along `samples`, `sinceStart` scene seconds into its signal: a wave that it sent as it came nearer is higher. */
export function passingTone(
  source: EmitterProducer,
  samples: readonly EmitterSample[],
  [x, y]: readonly [number, number],
  sinceStart: number,
): Readonly<{ turns: number; strength: number; side: number }> {
  const from = emitterRetarded(samples, x, y),
    dx = x - from.x,
    dy = y - from.y,
    away = Math.max(1e-6, Math.hypot(dx, dy)),
    nearing = (from.vx * dx + from.vy * dy) / away / openSpaceSpeed;
  return {
    turns: source.frequency / (1 - nearing),
    strength: Math.hypot(...emitterDopplerField(source, samples, x, y, sinceStart)),
    side: (-0.7 * dx) / away,
  };
}
