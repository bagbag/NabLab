import { expect, test } from 'vite-plus/test';

import { soundLimit, soundOutput } from '../../app/scene-sound';

test('no sound leaves the page above the limit, and a quiet one leaves it unchanged', async () => {
  const heard = async (loud: number) => {
    const context = new OfflineAudioContext(1, 4800, 48000),
      tone = new OscillatorNode(context, { frequency: 440 }),
      gain = new GainNode(context, { gain: loud });
    tone.connect(gain).connect(soundOutput(context));
    tone.start();
    return (await context.startRendering())
      .getChannelData(0)
      .reduce((peak, value) => Math.max(peak, Math.abs(value)), 0);
  };
  expect(await heard(0.4)).toBeCloseTo(0.4, 3);
  expect(await heard(50)).toBeLessThanOrEqual(soundLimit);
});
