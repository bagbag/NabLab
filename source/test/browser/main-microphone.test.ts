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
    press: (name: string) =>
      [...host.querySelectorAll('button')].find(({ textContent }) => textContent?.trim() === name)!.click(),
    drag: async (x: number, y: number) => {
      const stage = host.querySelector('[aria-label^="Field canvas"]')!,
        { left, top } = stage.getBoundingClientRect(),
        from = at(),
        to = viewWorldToCss(controller.presentedScene(0)!.view, { x, y }),
        fire = (type: string, share: number) =>
          stage.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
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
  // Into the house, and into the air before the wall.
  [
    'grid-gas-blast-wave',
    'Set it off',
    [1.13, 0.74],
    [0.6, 0.6],
    { blast: { nearer: 1, over: 0, side: -0.6 } },
  ],
  ['grid-growth-lightning', 'Strike', [0.12, 0.88], [0.3, 0.8], { places: { listener: [-400, 6] } }],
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

test('under the jet it goes up and runs on with the town', async () => {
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
