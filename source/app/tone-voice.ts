import type { Tone } from '../model/tone-sound';

/** Seconds in which a tone slides to another pitch or side. */
const eases = 0.1;
/** Seconds in which it gets louder or softer: a beginning must not be noticed as one. */
const swells = 0.25;

/** A pure tone into `output`, silent until it is told what it is. */
export function toneVoice(context: BaseAudioContext, output: AudioNode) {
  const source = new OscillatorNode(context),
    level = new GainNode(context, { gain: 0 }),
    aside = new StereoPannerNode(context);
  source.connect(level).connect(aside).connect(output);
  source.start();
  /** When it was last to be heard. */
  let heard = -Infinity;
  return {
    source,
    /** How it is heard from `at` on, in the context's time. */
    steer({ hertz, level: loud, side }: Tone, _speed?: number, at = context.currentTime) {
      // One that is silent has no pitch to slide from or to; the last one still fades.
      if (loud > 0) {
        for (const [param, value] of [
          [source.frequency, hertz],
          [aside.pan, side],
        ] as const) {
          if (at - heard > 4 * swells) {
            param.setValueAtTime(value, at);
          } else {
            param.setTargetAtTime(value, at, eases);
          }
        }
        heard = at;
      }
      level.gain.setTargetAtTime(loud, at, swells);
    },
  };
}
