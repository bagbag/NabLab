import type { Steady } from '../model/steady-sound';

/** Seconds in which a sound follows what happens: no step is heard, and none is missed. */
const eases = 0.06;

/** A bed that runs round and round into `output`, silent until it is told how loud it is. `slot` sets where in it it starts. */
export function steadyVoice(context: BaseAudioContext, buffer: AudioBuffer, output: AudioNode, slot: number) {
  const source = new AudioBufferSourceNode(context, { buffer, loop: true }),
    level = new GainNode(context, { gain: 0 }),
    aside = new StereoPannerNode(context);
  source.connect(level).connect(aside).connect(output);
  // The first two tones of a pipe with one end shut.
  let column: ReturnType<typeof ring> | undefined;
  const ring = () =>
    [1, 3].map((over) => {
      const tone = new BiquadFilterNode(context, { type: 'bandpass', Q: 14 }),
        gain = new GainNode(context, { gain: 0 });
      level.connect(tone).connect(gain).connect(aside);
      return { tone, gain, over };
    });
  // Two of one bed side by side must not run in step.
  source.start(0, ((slot * 0.37) % 1) * buffer.duration);
  let fresh = true;
  return {
    source,
    /** How it is heard from `at` on, in the context's time; `speed` is that of the picture. */
    steer(now: Steady, speed: number, at = context.currentTime) {
      const follow = (param: AudioParam, value: number) =>
        fresh ? param.setValueAtTime(value, at) : param.setTargetAtTime(value, at, eases);
      follow(aside.pan, now.side);
      follow(source.playbackRate, speed * (now.pace ?? 1));
      if (now.column) {
        column ??= ring();
      }
      column?.forEach(({ tone, gain, over }) => {
        follow(gain.gain, now.column ? 4 / over : 0);
        if (now.column) {
          follow(tone.frequency, Math.min(0.45 * context.sampleRate, speed * over * now.column));
        }
      });
      fresh = false;
      level.gain.setTargetAtTime(now.level, at, eases);
    },
  };
}
