import { expect, test, vi } from 'vite-plus/test';
import { userEvent } from 'vite-plus/test/browser';

import { sceneEar } from '../../app/scene-ear';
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

test('a room muffles, a broken pane lets the sound in, and going from one to the other makes no click', async () => {
  const room = (glass: number) => ({ glass, panel: 0, wall: 0.3, open: 0.7 - glass, room: 1 }),
    context = new OfflineAudioContext(1, 48000, 48000),
    ear = sceneEar(context, context.destination),
    tone = new OscillatorNode(context, { frequency: 200 });
  tone.connect(ear.input);
  tone.start();
  ear.set(room(0.7), 0.25);
  ear.set(room(0), 0.5);
  ear.set(undefined, 0.75);
  const heard = (await context.startRendering()).getChannelData(0),
    most = (from: number, to: number, of = (i: number) => heard[i]) => {
      let peak = 0;
      for (let i = from * 48000; i < to * 48000 - 1; i++) {
        peak = Math.max(peak, Math.abs(of(i)));
      }
      return peak;
    },
    step = (i: number) => heard[i + 1] - heard[i];
  expect(most(0.1, 0.2)).toBeCloseTo(1, 2);
  expect(most(0.42, 0.5)).toBeLessThan(0.35);
  expect(most(0.65, 0.75)).toBeGreaterThan(0.4);
  expect(most(0.95, 1)).toBeCloseTo(1, 1);
  expect(most(0.2, 1, step)).toBeLessThan(2 * most(0.1, 0.2, step));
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

test('a sound heard from another place goes on until it is worked out from there, then the other takes over', async () => {
  const pieces = [
      { from: [0, 200], to: [0, 188], energy: 1, born: 0, way: 0, after: 0, inside: false },
    ] as const,
    same = {},
    sound = (listener: readonly [number, number]) =>
      ({
        at: 0,
        same,
        of: {
          kind: 'thunder',
          places: { soundSpeed: 343, strike: { pieces, strokes: [[0, 1]] }, mountains: [], listener },
        },
      }) as const;
  localStorage.setItem('nablab:sound', '{"on":true,"volume":0}');
  // Which sounds run, by when they were told to begin and end.
  const running = new Set<AudioBufferSourceNode>(),
    begun: number[] = [];
  vi.spyOn(AudioBufferSourceNode.prototype, 'start').mockImplementation(function (
    this: AudioBufferSourceNode,
  ) {
    running.add(this);
    begun.push(this.buffer!.duration);
  });
  vi.spyOn(AudioBufferSourceNode.prototype, 'stop').mockImplementation(function (
    this: AudioBufferSourceNode,
  ) {
    running.delete(this);
  });
  const player = new SceneSound();
  await userEvent.click(document.body);
  try {
    const from = performance.now(),
      show = async (one: ReturnType<typeof sound>) => {
        await new Promise(requestAnimationFrame);
        player.follow({ now: 1 + (performance.now() - from) / 1000, sounds: [one] }, 1);
      },
      near = sound([100, 6]),
      whole = () => Math.max(0, ...begun) > 10;
    await expect.poll(async () => (await show(near), whole()), { interval: 1, timeout: 8000 }).toBe(true);
    const before = begun.length,
      far = sound([400, 6]);
    while (begun.length === before) {
      await show(far);
      expect(running.size).toBe(1);
    }
    expect(running.size).toBe(1);
    // All of it, not a beginning that ends before its echoes come.
    expect(begun.at(-1)).toBeGreaterThan(10);
  } finally {
    player.dispose();
    localStorage.removeItem('nablab:sound');
    vi.restoreAllMocks();
  }
});
