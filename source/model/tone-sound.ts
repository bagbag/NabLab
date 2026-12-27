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
 * Readings `at` another place than the one before, of a dragged microphone, differ by the place and not by time: the
 * step between them does not count as a change.
 */
export function lately(
  kept: readonly Readonly<{ time: number; push: number; at?: number }>[],
  turn: number,
  fades: number,
): number {
  const last = kept.at(-1),
    span = kept.filter(({ time }) => last && time >= last.time - turn);
  if (!last || !span.length) {
    return 0;
  }
  let change = span[0] === kept[0] ? span[0].push : 0,
    sum = 0;
  span.slice(1).forEach(({ time, push, at }, k) => {
    sum += ((push + span[k].push) / 2) * (time - span[k].time);
    change += at === span[k].at ? push - span[k].push : 0;
  });
  return Math.max(0, (fades * change + sum) / turn);
}

/** Where the scenes' microphones start: there they are heard as they were before they could be dragged. */
export const toneMicrophones = {
  openAir: { x: 0.625, y: 0.5 },
  twoSpeakers: { x: 0.5, y: 0.75 },
  passing: { x: 0.5, y: 0.66 },
} as const;

/** World units from its start over which a grid's waves take their side from the speakers: at the start they are centred. */
const leans = 0.1;

/** How far to the side the waves of `speakers` are heard at `at`: that of each, the more the stronger and nearer it is. */
export function aside(
  at: Readonly<{ x: number; y: number }>,
  speakers: readonly Readonly<{ x: number; y: number; strength: number }>[],
  home: Readonly<{ x: number; y: number }>,
): number {
  let side = 0,
    all = 0;
  for (const { x, y, strength } of speakers) {
    const away = Math.max(1e-6, Math.hypot(x - at.x, y - at.y)),
      much = strength / Math.sqrt(away);
    side += (much * (x - at.x)) / away;
    all += much;
  }
  // As far to the side as a moving source is heard (passingTone).
  // Adding 0 makes a -0 at the start the 0 it is.
  return all ? ((0.7 * side) / all) * Math.min(1, Math.hypot(at.x - home.x, at.y - home.y) / leans) + 0 : 0;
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
