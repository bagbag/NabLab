// The sounds of the falling city in the running app: its charge first, then what breaks and lands, moment by moment.
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { Blast } from '../../model/blast-sound';
import { cityBlock, cityView, soilDepth, soils, soilStreet, streetWidth } from '../../model/city-block';
import type { Rubble } from '../../model/rubble-sound';
import type { SceneSounding, StreetRecipe } from '../../model/scene-hearing';
import { viewWorldToCss, type ViewPoint } from '../../model/view-transform';
import { applied } from '../fixtures/frame-pump';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
const host = document.createElement('div');
afterEach(() => {
  mounted?.dispose();
  host.remove();
});

/** Drags what stands at a place of the world to another. */
async function drag(from: ViewPoint, to: ViewPoint) {
  const { view } = mounted!.controller.presentedScene(0)!,
    stage = host.querySelector<HTMLElement>('[aria-label^="Field canvas"]')!,
    { left, top } = stage.getBoundingClientRect(),
    fire = (type: string, share: number) => {
      const css = viewWorldToCss(view, {
        x: from.x + share * (to.x - from.x),
        y: from.y + share * (to.y - from.y),
      });
      stage.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 7,
          button: 0,
          clientX: left + css.x,
          clientY: top + css.y,
        }),
      );
    };
  fire('pointerdown', 0);
  for (const share of [0.3, 0.7, 1]) {
    fire('pointermove', share);
    // A bar that changes its height meanwhile, as the first press does to the sound's part of it, does not end the drag.
    host.querySelector<HTMLElement>('.explorer-playback')!.style.paddingTop = `${20 * share}px`;
    await new Promise((done) => setTimeout(done, 150));
  }
  fire('pointerup', 1);
}

test('a charge in the city is heard, then what breaks and lands', { timeout: 90_000 }, async () => {
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('city-collapse'));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const now = () => controller.hearing?.now ?? 0;
  await expect.poll(now, { timeout: 20_000 }).toBeGreaterThan(0.5);
  // A street that stands is silent.
  expect(controller.hearing!.sounds).toHaveLength(0);
  const before = now(),
    [button] = [...host.querySelectorAll('button')].filter(
      ({ textContent }) => textContent?.trim() === 'Foot',
    );
  button.click();
  // Sounds leave the list once they have died away, so each is kept as it comes.
  const heard = new Set<SceneSounding<StreetRecipe>>(),
    ofKind = (kind: 'charge' | 'rubble') => [...heard].filter(({ of }) => of.kind === kind);
  while (ofKind('rubble').length < 6) {
    await new Promise(requestAnimationFrame);
    (controller.hearing!.sounds as readonly SceneSounding<StreetRecipe>[]).forEach((one) => heard.add(one));
  }
  const [charge, ...others] = ofKind('charge'),
    moments = ofKind('rubble');
  expect(others).toHaveLength(0);
  expect(charge.of).toMatchObject({ town: true, of: { within: 'building' } });
  expect(charge.at - before).toBeGreaterThan(0.3);
  expect(charge.at - before).toBeLessThan(0.8);
  // In their order, and none before the charge.
  moments.forEach(({ at }, k) => {
    expect(at).toBeGreaterThanOrEqual(charge.at);
    expect(at).toBeLessThan(moments[k + 1]?.at ?? Infinity);
  });
  const sum = (key: 'broken' | 'landed') =>
    moments.reduce((all, { of }) => all + (of.of as Rubble)[key].reduce((own, v) => own + v, 0), 0);
  expect(sum('broken')).toBeGreaterThan(300);
  expect(sum('landed')).toBeGreaterThan(3000);
});

test(
  'the microphone is dragged into a building while it is heard, and a pane that breaks opens the room',
  { timeout: 60_000 },
  async () => {
    document.body.append(host);
    mounted = mountMainExplorer(host, initialMainRecipe('city-collapse'));
    const { controller } = mounted;
    await controller.ready;
    await applied(controller);
    const hearing = () => controller.hearing!;
    await expect.poll(() => controller.hearing?.now ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.3);
    const [[surface, { view }]] = controller.presentedScenes.peek(),
      stage = host.querySelector<HTMLElement>('[aria-label^="Field canvas"]')!,
      start = controller.acceptedView.document.root.children.find(
        ({ appearance }) => appearance === 'microphone',
      )!.frame,
      // A room in the steel tower.
      room = { x: 0.8, y: 0.62 },
      fire = (type: string, at: Readonly<{ x: number; y: number }>) => {
        const css = viewWorldToCss(view, at),
          { left, top } = stage.getBoundingClientRect();
        stage.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 7,
            button: 0,
            clientX: left + css.x,
            clientY: top + css.y,
          }),
        );
      };
    expect(controller.dropRipple(surface, [0.1, 0.7])).toBe(true);
    await expect.poll(() => hearing().sounds.length, { timeout: 20_000 }).toBeGreaterThan(0);
    const [charge] = hearing().sounds,
      before = hearing().now;
    expect(charge.of).not.toHaveProperty('from');
    expect(hearing().room).toBeUndefined();
    fire('pointerdown', start);
    fire('pointermove', { x: (start.x + room.x) / 2, y: (start.y + room.y) / 2 });
    fire('pointermove', room);
    fire('pointerup', room);
    await expect.poll(() => hearing().room?.glass ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.4);
    // What sounds goes on, and the drag was no charge.
    expect(hearing().now).toBeGreaterThan(before);
    expect(hearing().sounds).toContain(charge);
    expect(hearing().sounds.filter(({ of }) => of.kind === 'charge')).toHaveLength(1);
    expect(hearing().room!.open).toBeLessThan(0.05);
    expect(controller.dropRipple(surface, [room.x, room.y])).toBe(true);
    await expect.poll(() => hearing().room?.open ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.2);
    expect(hearing().sounds.at(-1)!.of).toHaveProperty('from');
  },
);

test(
  'a charge in the ground is heard as a thump, and one over it as a blast',
  { timeout: 60_000 },
  async () => {
    document.body.append(host);
    mounted = mountMainExplorer(host, initialMainRecipe('city-ground'));
    const { controller } = mounted;
    await controller.ready;
    await applied(controller);
    await expect.poll(() => controller.hearing?.now ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.3);
    const [surface] = controller.presentedScenes.peek().keys(),
      blasts = () =>
        controller.hearing!.sounds.flatMap(({ of }) =>
          of.kind === 'charge' ? [(of.of as Blast).within] : [],
        );
    expect(controller.dropRipple(surface, [0.5, 0.724])).toBe(true);
    await expect.poll(blasts, { timeout: 20_000 }).toEqual(['ground']);
    expect(controller.dropRipple(surface, [0.5, 0.34])).toBe(true);
    await expect.poll(blasts, { timeout: 20_000 }).toEqual(['ground', undefined]);
  },
);

test.for([
  // Into the offices of the long street, and into the first house on the soil.
  ['city-big', cityBlock(1, 6).buildings[7], 6, 0],
  ['city-ground', soilStreet(1, soils[1]).buildings[0], 0, soilDepth],
] as const)(
  'in %s the microphone is dragged into a house away from the middle',
  { timeout: 60_000 },
  async ([scene, { left, right }, street, soil]) => {
    await page.viewport(1280, 900);
    document.body.append(host);
    mounted = mountMainExplorer(host, initialMainRecipe(scene));
    const { controller } = mounted;
    await controller.ready;
    await applied(controller);
    await expect.poll(() => controller.hearing?.now ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.3);
    expect(controller.hearing!.room).toBeUndefined();
    const start = controller.acceptedView.document.root.children.find(
        ({ appearance }) => appearance === 'microphone',
      )!.frame,
      // Two metres over the street.
      house = {
        x: 0.5 + ((left + right) / 2 - streetWidth({ street, ground: soil }) / 2) / cityView.width,
        y: 0.5 + (cityView.height / 2 - cityView.ground - soil - 2) / cityView.width,
      };
    await drag(start, house);
    await expect.poll(() => controller.hearing!.room?.room ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.5);
    // Its windows, which soil or an empty place would not have.
    await new Promise((done) => setTimeout(done, 500));
    expect(controller.hearing!.room!.glass).toBeGreaterThan(0.02);
    expect(host.querySelector('[data-microphone]')!.textContent).toBe('Indoors');
  },
);

test(
  'a gauge of the town that listens in a house hears the charge through its walls',
  { timeout: 60_000 },
  async () => {
    document.body.append(host);
    mounted = mountMainExplorer(host, initialMainRecipe('grid-gas-district'));
    const { controller } = mounted;
    await controller.ready;
    await applied(controller);
    await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.3);
    expect(controller.hearing!.room).toBeUndefined();
    // From the square into the town hall.
    await drag({ x: 0.88, y: 0.5 }, { x: 0.6, y: 0.27 });
    await expect.poll(() => controller.hearing!.room?.room, { timeout: 20_000 }).toBe(1);
    expect(host.querySelector('[data-peak-gauge="gauge-square"]')!.textContent).toContain('in a house');
    [...host.querySelectorAll('button')]
      .find(({ textContent }) => textContent?.trim() === 'Set it off')!
      .click();
    await expect.poll(() => controller.hearing!.sounds.length, { timeout: 20_000 }).toBeGreaterThan(0);
  },
);
