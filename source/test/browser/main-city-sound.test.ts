// The sounds of the falling city in the running app: its charge first, then what breaks and lands, moment by moment.
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { Blast } from '../../model/blast-sound';
import type { Rubble } from '../../model/rubble-sound';
import type { SceneSounding, StreetRecipe } from '../../model/scene-hearing';
import { applied } from '../fixtures/frame-pump';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
const host = document.createElement('div');
afterEach(() => {
  mounted?.dispose();
  host.remove();
});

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
