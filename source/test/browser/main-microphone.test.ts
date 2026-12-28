// The microphone in the running app: at first a scene sounds as it does without one, then as it is heard where it is dragged.
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { viewWorldToCss } from '../../model/view-transform';
import { applied } from '../fixtures/frame-pump';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
const host = document.createElement('div');
afterEach(() => {
  mounted?.dispose();
  host.remove();
});

async function open(scene: Parameters<typeof initialMainRecipe>[0]) {
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe(scene));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.3);
  const icon = () => host.querySelector<HTMLElement>('[data-microphone]')!,
    at = () => ({ x: Number.parseFloat(icon().style.left), y: Number.parseFloat(icon().style.top) });
  return {
    controller,
    icon,
    at,
    /** What a press on the middle of the microphone reaches. */
    pressed: () => {
      const { left, top } = host.querySelector('[aria-label^="Field canvas"]')!.getBoundingClientRect(),
        { x, y } = at();
      return document.elementFromPoint(left + x, top + y)!;
    },
    press: (name: string) =>
      [...host.querySelectorAll('button')].find(({ textContent }) => textContent?.trim() === name)!.click(),
    drag: async (x: number, y: number, on?: Element) => {
      const stage = host.querySelector('[aria-label^="Field canvas"]')!,
        { left, top } = stage.getBoundingClientRect(),
        from = at(),
        to = viewWorldToCss(controller.presentedScene(0)!.view, { x, y }),
        fire = (type: string, share: number) =>
          (on ?? stage).dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              isPrimary: true,
              pointerId: 7,
              clientX: left + from.x + share * (to.x - from.x),
              clientY: top + from.y + share * (to.y - from.y),
            }),
          );
      fire('pointerdown', 0);
      for (const share of [0.3, 0.7, 1]) {
        fire('pointermove', share);
        await new Promise(requestAnimationFrame);
      }
      fire('pointerup', 1);
    },
  };
}

test.for([
  // Into the house or the church, and into the air before the wall.
  [
    'grid-gas-blast-wave',
    'Set it off',
    [1.13, 0.74],
    [0.6, 0.6],
    { blast: { nearer: 1, over: 0, side: -0.6 } },
  ],
  [
    'grid-growth-lightning',
    'Strike',
    [0.222, 0.919],
    [0.3, 0.8],
    { places: { listener: [expect.closeTo(325), 6] } },
  ],
] as const)(
  '%s is heard in the house and from the open air',
  { timeout: 60_000 },
  async ([scene, start, house, air, first]) => {
    const { controller, press, drag, icon } = await open(scene);
    press(start);
    await expect.poll(() => controller.hearing?.sounds.length, { timeout: 20_000 }).toBe(1);
    const [before] = controller.hearing!.sounds;
    expect(before.of).toMatchObject(first);
    expect(controller.hearing!.room).toBeUndefined();
    await drag(house[0], house[1]);
    await expect.poll(() => controller.hearing!.room?.room).toBe(1);
    expect(icon().textContent).toBe('Indoors');
    await drag(air[0], air[1]);
    await expect.poll(() => controller.hearing!.room).toBeUndefined();
    // The same sound, heard from elsewhere; the drags set nothing off.
    const [after, ...more] = controller.hearing!.sounds;
    expect(more).toHaveLength(0);
    expect(after.same).toBe(before.same);
    expect(after.of).not.toEqual(before.of);
  },
);

test('thunder is heard from where the microphone is dragged, also past the edge of the unit field', async () => {
  const { controller, press, drag } = await open('thunder-valley');
  press('Same strike again');
  const places = () =>
    controller.hearing!.sounds.flatMap(({ of }) => (of.kind === 'thunder' ? [of.places] : []));
  await expect.poll(() => places().length, { timeout: 20_000 }).toBeGreaterThan(0);
  const [{ listener, strike }] = places();
  expect(listener).toEqual([760, 6]);
  await drag(1.2, 0.5);
  await expect.poll(() => places()[0].listener[0]).toBeGreaterThan(1200);
  expect(places()[0].strike).toBe(strike);
});

test('under the jet it goes up and runs on with the land', async () => {
  const { at, drag } = await open('grid-gas-sonic-boom'),
    before = at();
  await drag(0.5, 0.64);
  await expect.poll(() => at().y).toBeLessThan(before.y - 50);
  const { x } = at();
  await expect.poll(() => at().x, { timeout: 20_000 }).toBeGreaterThan(x + 20);
});

/** The tone at the microphone now. */
const toneOf = ({ controller }: Awaited<ReturnType<typeof open>>) => {
  const now = controller.hearing?.steady?.[0];
  return now && 'hertz' in now ? now : { hertz: 0, level: 0, side: 0 };
};
/** The loudest it gets until the scene's clock has run that much further. */
async function loudestFor(scene: Awaited<ReturnType<typeof open>>, seconds: number) {
  const until = scene.controller.committed.value!.time + seconds;
  let most = 0;
  await expect
    .poll(
      () => {
        most = Math.max(most, toneOf(scene).level);
        return scene.controller.committed.value!.time;
      },
      { timeout: 30_000, interval: 30 },
    )
    .toBeGreaterThan(until);
  return most;
}

test(
  'between two speakers there is a quiet place where the picture is dark',
  { timeout: 60_000 },
  async () => {
    const scene = await open('grid-sound-two-speakers');
    await expect.poll(() => scene.controller.committed.value!.time, { timeout: 30_000 }).toBeGreaterThan(9);
    const middle = toneOf(scene);
    expect(middle.level).toBeGreaterThan(0.02);
    expect(middle.side).toBe(0);
    // Half a wave farther from the left speaker than from the right one.
    await scene.drag(0.75, 0.75);
    await loudestFor(scene, 3);
    expect(toneOf(scene).level).toBeLessThan(0.4 * middle.level);
    expect(toneOf(scene).side).toBeLessThan(0);
    expect(toneOf(scene).hertz).toBe(middle.hertz);
    await scene.drag(0.5, 0.75);
    await expect.poll(() => toneOf(scene).level, { timeout: 30_000 }).toBeGreaterThan(0.8 * middle.level);
    // One speaker switched off moves nobody.
    document.querySelector<HTMLElement>('[aria-label="Right speaker"]')!.click();
    await expect.poll(() => toneOf(scene).level).not.toBe(middle.level);
    await loudestFor(scene, 3);
    // Dragged back to the start, to a rounded pixel.
    expect(toneOf(scene).side).toBeCloseTo(0, 3);
  },
);

test('farther from the speaker in open air its pulse is softer', { timeout: 60_000 }, async () => {
  const scene = await open('grid-sound-open-air');
  // Two pulses each.
  const near = await loudestFor(scene, 12);
  expect(toneOf(scene).side).toBe(0);
  await scene.drag(1.6, 0.5);
  await loudestFor(scene, 2);
  const far = await loudestFor(scene, 12);
  expect(far).toBeGreaterThan(0);
  expect(far).toBeLessThan(0.8 * near);
  expect(toneOf(scene).side).toBeLessThan(0);
});

test('the passing source is higher at the end it heads for', { timeout: 60_000 }, async () => {
  const scene = await open('wave-doppler'),
    base = 65 * (0.25 / 0.06),
    off = () => toneOf(scene).hertz - base;
  await scene.drag(0.05, 0.5);
  await expect.poll(() => toneOf(scene).side > 0 && Math.abs(off()) > 40, { timeout: 30_000 }).toBe(true);
  const left = off();
  await scene.drag(0.95, 0.5);
  await expect.poll(() => toneOf(scene).side).toBeLessThan(0);
  await expect.poll(() => off() * left).toBeLessThan(0);
});

test.for([
  ['bridge-trucks', [0.3, 0.45], [0.7, 0.45]],
  ['save-the-tower', [0.3, 0.4], [0.7, 0.4]],
  ['tree-storm', [0.42, 0.45], [0.5, 0.45]],
] as const)(
  '%s: a microphone over what the hand takes there can be taken again',
  { timeout: 60_000 },
  async ([id, over, away]) => {
    const { at, drag, pressed, controller } = await open(id);
    await drag(over[0], over[1]);
    const there = viewWorldToCss(controller.presentedScene(0)!.view, { x: over[0], y: over[1] });
    await expect.poll(() => Math.hypot(at().x - there.x, at().y - there.y)).toBeLessThan(3);
    await drag(away[0], away[1], pressed());
    await expect.poll(() => at().x).toBeGreaterThan(there.x + 30);
  },
);

test('a bridge that breaks is heard from close by', { timeout: 60_000 }, async () => {
  const { controller, press, drag, icon } = await open('bridge-trucks');
  expect(icon().textContent).toBe('100 m');
  await drag(0.5, 0.45);
  await expect.poll(() => icon().textContent).toBe('At the bridge');
  press('Drive');
  await expect
    .poll(
      () => controller.hearing!.sounds.some(({ of }) => of.kind === 'bridge' && of.of.listener.away === 4),
      { timeout: 30_000 },
    )
    .toBe(true);
});

/** The mean level of the first bed on each side until the scene's clock has run that much further. */
async function meanFor(scene: Awaited<ReturnType<typeof open>>, bed: string, seconds: number) {
  const until = scene.controller.committed.value!.time + seconds,
    sums = { left: 0, right: 0 };
  let looks = 0;
  await expect
    .poll(
      () => {
        looks++;
        for (const one of scene.controller.hearing?.steady ?? []) {
          if ('of' in one && one.of.bed === bed) {
            sums[one.side < 0 ? 'left' : 'right'] += one.level;
          }
        }
        return scene.controller.committed.value!.time;
      },
      { timeout: 40_000, interval: 30 },
    )
    .toBeGreaterThan(until);
  return { left: sums.left / looks, right: sums.right / looks };
}

test('the surf is louder at the shore and comes from the side it is on', { timeout: 120_000 }, async () => {
  const scene = await open('water-beach');
  await expect.poll(() => scene.controller.committed.value!.time, { timeout: 40_000 }).toBeGreaterThan(8);
  const start = await meanFor(scene, 'roar', 4);
  // Out at sea, then on the sand behind the surf.
  await scene.drag(-0.3, 0.5);
  await meanFor(scene, 'roar', 1);
  const sea = await meanFor(scene, 'roar', 4);
  expect(sea.right).toBeLessThan(0.9 * (start.left + start.right));
  expect(sea.left).toBeLessThan(0.1 * sea.right);
  await scene.drag(1.25, 0.5);
  await meanFor(scene, 'roar', 1);
  const sand = await meanFor(scene, 'roar', 4);
  expect(sand.left).toBeGreaterThan(sea.right);
  expect(sand.right).toBeLessThan(0.1 * sand.left);
});

test('a campfire is softer from afar and comes from its side', { timeout: 90_000 }, async () => {
  const scene = await open('grid-fluid-campfire');
  await expect.poll(() => scene.controller.committed.value!.time, { timeout: 40_000 }).toBeGreaterThan(5);
  const start = await meanFor(scene, 'fire', 3);
  expect(start.left).toBeGreaterThan(0.05);
  expect(start.right).toBeGreaterThan(0.05);
  await scene.drag(-0.25, 0.9);
  await meanFor(scene, 'fire', 1);
  const far = await meanFor(scene, 'fire', 3);
  expect(far.left).toBeLessThan(0.02);
  expect(far.right).toBeLessThan(0.8 * (start.left + start.right));
});
