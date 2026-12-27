// Scenes that sound for as long as something goes on in them: silent while nothing does.
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { steadyVoice } from '../../app/steady-voice';
import { steadyBeds } from '../../model/steady-sound';
import { applied } from '../fixtures/frame-pump';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
const host = document.createElement('div');
afterEach(() => {
  mounted?.dispose();
  host.remove();
});

/** Goes through everything in a recipe, to change what a scene starts with. */
type Part = {
  id?: string;
  enabled?: boolean;
  frame?: { x: number };
  grid?: { params: Record<string, number> };
};
const changed = (value: unknown, change: (part: Part) => void) => {
  if (value && typeof value === 'object') {
    change(value);
    Object.values(value).forEach((part) => changed(part, change));
  }
};

const press = (name: string) =>
  [...host.querySelectorAll('button')].find(({ textContent }) => textContent?.trim() === name)!.click();
/** What each scene starts with, what is done in it, and whether it is then heard. */
const scenes: readonly (readonly [
  name: string,
  scene: string,
  heard: boolean,
  change?: (part: Part) => void,
  act?: (controller: MainController) => void,
])[] = [
  ['a calm sea', 'water-beach', false, (part) => part.grid && (part.grid.params.swellHeight = 0)],
  ['a swell on the beach', 'water-beach', true],
  ['a swell around the island', 'water-island', true],
  ['a closed tap', 'splash-pouring', false, (part) => part.id === 'tap' && (part.enabled = false)],
  ['a tap over a glass', 'splash-pouring', true],
  ['ground at rest', 'city-quake', false],
  ['ground that shakes', 'city-quake', true, undefined, () => press('Earthquake')],
  ['a town in its earthquake', 'grid-elastic-earthquake', true, undefined, () => press('Earthquake')],
  ['sand at rest', 'sand-chains', false],
  [
    'sand that is pushed',
    'sand-chains',
    true,
    undefined,
    (controller) => controller.holdBall('sand-chains-grid', [0.4, 0.7], true),
  ],
];

test.for(scenes)('%s', { timeout: 60_000 }, async ([, scene, heard, change, act]) => {
  document.body.append(host);
  const recipe = structuredClone(initialMainRecipe(scene));
  if (change) {
    changed(recipe, change);
  }
  mounted = mountMainExplorer(host, recipe);
  const { controller } = mounted,
    loudest = () => Math.max(0, ...(controller.hearing?.steady ?? []).map(({ level }) => level));
  await controller.ready;
  await applied(controller);
  await expect.poll(() => controller.hearing?.steady, { timeout: 20_000 }).toBeDefined();
  if (heard) {
    act?.(controller);
    await expect.poll(loudest, { timeout: 30_000, interval: 30 }).toBeGreaterThan(0.1);
    return;
  }
  await expect
    .poll(
      () => {
        expect(loudest()).toBe(0);
        return controller.hearing!.now;
      },
      { timeout: 30_000, interval: 30 },
    )
    .toBeGreaterThan(1.5);
});

test('a steady sound follows its strength without a click and goes on past the end of its bed', async () => {
  const context = new OfflineAudioContext(2, 48000, 48000),
    // A bed of a tenth of a second.
    bed = new AudioBuffer({ length: 4800, sampleRate: 48000 }),
    wave = Float32Array.from({ length: 4800 }, (_, i) => Math.sin((2 * Math.PI * 200 * i) / 48000));
  bed.copyToChannel(wave, 0);
  const { steer } = steadyVoice(context, bed, context.destination, 0),
    now = { of: steadyBeds.rush, side: 0 };
  steer({ ...now, level: 1 }, 1, 0);
  steer({ ...now, level: 0 }, 1, 0.6);
  const heard = (await context.startRendering()).getChannelData(0),
    most = (from: number, to: number, step = false) =>
      heard
        .subarray(from * 48000, to * 48000)
        .reduce((peak, v, i, all) => Math.max(peak, Math.abs(step ? v - (all[i - 1] ?? v) : v)), 0);
  expect(most(0.5, 0.55)).toBeGreaterThan(0.6);
  expect(most(0.95, 1)).toBeLessThan(0.01);
  expect(most(0, 1, true)).toBeLessThan(1.1 * most(0.4, 0.6, true));
});

test('the glass rings under the tap, and not when the tap runs beside it', { timeout: 60_000 }, async () => {
  document.body.append(host);
  for (const [x, rings] of [
    [0.5, true],
    [0.25, false],
  ] as const) {
    const recipe = structuredClone(initialMainRecipe('splash-pouring'));
    changed(recipe, (part) => part.id === 'tap' && part.frame && (part.frame.x = x));
    mounted = mountMainExplorer(host, recipe);
    const { controller } = mounted;
    await controller.ready;
    await applied(controller);
    await expect
      .poll(() => controller.hearing?.steady?.[0].level, { timeout: 30_000, interval: 30 })
      .toBeGreaterThan(0.1);
    expect(controller.hearing!.steady![0].column !== undefined).toBe(rings);
    mounted.dispose();
    mounted = undefined;
  }
});

test('a tap that is shut falls silent and stays so', { timeout: 60_000 }, async () => {
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('splash-pouring'));
  const { controller } = mounted,
    level = () => controller.hearing?.steady?.[0].level ?? 0,
    tap = () =>
      [...host.querySelectorAll<HTMLInputElement>('input[role=switch]')].find(
        (one) => one.closest('label')?.textContent?.trim() === 'Tap',
      )!;
  await controller.ready;
  await expect.poll(level, { timeout: 30_000, interval: 30 }).toBeGreaterThan(0.1);
  tap().click();
  const shut = controller.hearing!.now;
  // Drips may pause before; from then on it stays silent, although eddies go on under water.
  await expect.poll(() => controller.hearing!.now, { timeout: 40_000 }).toBeGreaterThan(shut + 6.5);
  while (controller.hearing!.now < shut + 9) {
    await new Promise(requestAnimationFrame);
    expect(level()).toBe(0);
  }
});
