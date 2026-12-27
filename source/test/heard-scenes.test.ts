// The sounds that the bridge, the pane, the tank and the towers are heard with.
import { expect, test } from 'vite-plus/test';

import { bridgeListener, bridgeSounds, createBridgeListener } from '../model/bridge-sound';
import { createGlassListener, glassListener, glassSounds } from '../model/glass-sound';
import type { SceneSounding, SoundRecipe } from '../model/scene-hearing';
import type { Ears, Point } from '../model/surroundings';
import { towerSceneParts } from '../model/tower-scene';
import { createWaterListener, tankListener, waterSound } from '../model/water-sound';
import { createTowersAdapter } from '../runtime/towers-grid';

const rate = 24000,
  loud = (ear: Float32Array) => Math.sqrt(ear.reduce((sum, v) => sum + v ** 2, 0)),
  both = ([left, right]: Ears) => Math.hypot(loud(left), loud(right)),
  bridge = bridgeSounds(rate),
  of = <K extends SoundRecipe['kind']>(sounds: readonly SceneSounding[], kind: K) =>
    sounds.flatMap(({ of: recipe }) =>
      recipe.kind === kind ? [recipe as Extract<SoundRecipe, { kind: K }>] : [],
    );

test('a torn beam is heard from its side, louder the nearer one listens', () => {
  const tear = (x: number, listener: Point) =>
      bridge({ listener, knocks: [{ kind: 'tear', x, energy: 2e4, length: 4, after: 0 }], seed: 1 }, true)
        .ears,
    [left, right] = tear(0, bridgeListener);
  expect(loud(left)).toBeGreaterThan(1.1 * loud(right));
  expect(both(tear(16, [16, 2, 50]))).toBeGreaterThan(1.5 * both(tear(16, bridgeListener)));
});

test('what tears at once is one sound, which comes when it has crossed to the listener', () => {
  const listen = createBridgeListener(bridgeListener),
    run = {},
    tear = (x: number) => ({ kind: 'tear', x, energy: 2e4, length: 4, ago: 0 }) as const;
  expect(listen(run, [tear(4), tear(20)], 1)).toHaveLength(0);
  const [sound, ...others] = listen(run, [], 1.11);
  expect(others).toHaveLength(0);
  expect(sound.at).toBeCloseTo(1 + 100 / 343, 1);
  expect(of([sound], 'bridge')[0].of.knocks).toHaveLength(2);
  // Another drive starts in silence.
  expect(listen({}, [], 0)).toHaveLength(0);
});

test('a pane bursts once, and far louder than a crack creeps', () => {
  const listen = createGlassListener(glassListener),
    sound = glassSounds(rate);
  listen.blow(0, 1, 0);
  listen.tear(0.1, { at: 0.1, torn: [0, 5, 0, 0] });
  listen.tear(0.3, { at: 0.3, torn: [0, 3000, 3000, 0] });
  listen.tear(0.5, { at: 0.5, torn: [3000, 6000, 6000, 3000] });
  listen.tear(0.7, { at: 0.7, torn: [3000, 6000, 6000, 3000] });
  const [blow, crack, burst, rush, ...others] = of(listen.sounds, 'glass').map((one) => one.of);
  expect(others).toHaveLength(0);
  expect(blow).toHaveProperty('blow', 1);
  expect([crack, burst, rush].map((one) => 'bursts' in one && one.bursts)).toEqual([false, true, false]);
  expect(both(sound(burst))).toBeGreaterThan(4 * both(sound(crack)));
});

test('water is louder the more of it breaks up, and still when none does', () => {
  const listen = createWaterListener(tankListener, 1, 1);
  let sounds: readonly SceneSounding[] = [];
  // The third count has run over the end of its word.
  [2 ** 32 - 4096, 2 ** 32 - 4096, 2 ** 32 - 4086, 90].forEach((sum, k) => {
    sounds = listen(0.15 * k, { at: 0.15 * k, broken: [sum, 0, 0, 0] });
  });
  // The first moment, in which nothing broke up, is none of them.
  const [little, much, ...others] = of(sounds, 'water').map((one) => both(waterSound(one.of, rate)));
  expect(others).toHaveLength(0);
  expect(much).toBeGreaterThan(3 * little);
});

test('towers are silent until the ground shakes, then groan and come down', () => {
  const device = { gpu: { queue: { writeBuffer() {} } } },
    adapter = createTowersAdapter(
      { device } as unknown as Parameters<typeof createTowersAdapter>[0],
      towerSceneParts('save-the-tower').grid,
    ),
    heard = new Set<SceneSounding>(),
    run = (seconds: number) => {
      for (let frame = 0; frame < 30 * seconds; frame++) {
        adapter.advance(1 / 30, null as unknown as GPUBuffer, 0);
        adapter.towers!.sounds.forEach((sound) => heard.add(sound));
      }
    };
  run(2);
  expect(heard.size).toBe(0);
  adapter.trigger!('shake');
  run(12);
  const kinds = of([...heard], 'bridge').flatMap((one) => one.of.knocks.map(({ kind }) => kind));
  expect(kinds).toContain('bend');
  expect(kinds).toContain('truck');
});
