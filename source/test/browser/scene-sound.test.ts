import { expect, test, vi } from 'vite-plus/test';
import { userEvent } from 'vite-plus/test/browser';

import { SceneSound, soundLimit, soundOutput } from '../../app/scene-sound';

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
  expect(await heard(0.3)).toBeCloseTo(0.3, 3);
  expect(await heard(50)).toBeLessThanOrEqual(soundLimit);
});

test('two sounds of a scene run beside each other, each from its own start', async () => {
  const pieces = [
      { from: [0, 200], to: [0, 188], energy: 1, born: 0, way: 0, after: 0, inside: false },
    ] as const,
    sound = (listener: readonly [number, number]) =>
      ({
        kind: 'thunder',
        places: { soundSpeed: 343, strike: { pieces, strokes: [[0, 1]] }, mountains: [], listener },
      }) as const,
    sounds = [
      { at: 0, of: sound([100, 6]) },
      { at: 0.5, of: sound([200, 6]) },
    ];
  localStorage.setItem('nablab:sound', '{"on":true,"volume":0}');
  const starts: [offset: number, seconds: number][] = [],
    start = vi.spyOn(AudioBufferSourceNode.prototype, 'start').mockImplementation(function (
      this: AudioBufferSourceNode,
      ...[, offset = 0]
    ) {
      starts.push([offset, this.buffer!.duration]);
    });
  vi.spyOn(AudioBufferSourceNode.prototype, 'stop').mockImplementation(() => {});
  const player = new SceneSound();
  // A browser lets a page sound only after a press.
  await userEvent.click(document.body);
  try {
    const from = performance.now();
    await expect
      .poll(
        async () => {
          await new Promise(requestAnimationFrame);
          player.follow({ now: 1 + (performance.now() - from) / 1000, sounds }, 1);
          return new Set(starts.map(([, seconds]) => seconds.toFixed(2))).size;
        },
        { interval: 1, timeout: 8000 },
      )
      .toBeGreaterThanOrEqual(2);
    expect(start).toHaveBeenCalled();
    const [first, second] = starts.slice(-2).map(([offset]) => offset);
    expect(Math.abs(Math.abs(first - second) - 0.5)).toBeLessThan(0.3);
  } finally {
    player.dispose();
    localStorage.removeItem('nablab:sound');
    vi.restoreAllMocks();
  }
});
