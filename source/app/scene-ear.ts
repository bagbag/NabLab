import { dryRoom, fronts, throughFront, type Room } from '../model/microphone';

/** Seconds in which what is heard follows a drag or a pane that breaks: too short to notice, too long to click. */
const eases = 0.03;
/** Of what comes into a room, the amplitude that is heard straight; the rest comes from its walls, as loud together. */
const usual = 0.6;

/** What every sound of a scene goes through on its way to a microphone: nothing outdoors, the front and the walls of a room. */
export function sceneEar(context: BaseAudioContext, output: AudioNode) {
  const input = context.createGain(),
    outside = context.createGain();
  input.connect(outside).connect(output);
  let ways: Readonly<Record<(typeof fronts)[number] | 'open' | 'straight' | 'echoes', GainNode>> | undefined;
  /** Built once a microphone first comes into a room. */
  const build = () => {
    const { sampleRate } = context,
      inside = context.createGain(),
      convolver = (channels: readonly Float32Array<ArrayBuffer>[]) => {
        const buffer = new AudioBuffer({
          numberOfChannels: channels.length,
          length: channels[0].length,
          sampleRate,
        });
        channels.forEach((channel, k) => buffer.copyToChannel(channel, k));
        return new ConvolverNode(context, { buffer, disableNormalization: true });
      },
      way = (before: AudioNode) => {
        const gain = new GainNode(context, { gain: 0 });
        before.connect(gain).connect(inside);
        return gain;
      },
      through = (of: (typeof fronts)[number]) =>
        way(input.connect(convolver([throughFront(of, sampleRate)])));
    const straight = new GainNode(context, { gain: usual }),
      echoes = new GainNode(context, { gain: Math.sqrt(1 - usual ** 2) });
    inside.connect(straight).connect(output);
    inside
      .connect(convolver(dryRoom(sampleRate)))
      .connect(echoes)
      .connect(output);
    return {
      straight,
      echoes,
      open: way(input),
      glass: through('glass'),
      panel: through('panel'),
      wall: through('wall'),
    };
  };
  return {
    input,
    /** The room from `at` on, by the context's time. */
    set(room: Room | undefined, at = context.currentTime) {
      if (!room && !ways) {
        return;
      }
      ways ??= build();
      const indoors = room?.room ?? 0;
      if (room) {
        const { straight = usual } = room;
        ways.straight.gain.setTargetAtTime(straight, at, eases);
        ways.echoes.gain.setTargetAtTime(Math.sqrt(1 - straight ** 2), at, eases);
      }
      outside.gain.setTargetAtTime(1 - indoors, at, eases);
      for (const of of [...fronts, 'open'] as const) {
        // Shares are of the energy; half of their decibels count, as of all differences.
        ways[of].gain.setTargetAtTime(room ? indoors * room[of] ** 0.25 : 0, at, eases);
      }
    },
  };
}
