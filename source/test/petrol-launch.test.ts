// Launch control and anti-lag: what they do to a turbo, in the one run.
import { expect, test } from 'vite-plus/test';

import { createPetrolRun, petrolSettings, type PetrolSettings } from '../model/petrol-run';

const turbo: PetrolSettings = { ...petrolSettings, boost: 'turbo', load: 10 };
function started() {
  const run = createPetrolRun(turbo);
  run.order('crank');
  const on = (seconds: number, next: Partial<PetrolSettings> = {}) => {
    run.set({ ...turbo, ...next });
    let bangs = 0;
    for (let k = 0; k < 30 * seconds; k++) {
      run.advance(1 / 30);
      bangs += +!!run.take()?.bang;
    }
    return { ...run.moment, bar: run.moment.boost!.bar, shaft: run.moment.boost!.rpm, bangs };
  };
  on(6);
  return on;
}

test('launch control holds the speed by sparks alone and has the boost there before the release', () => {
  const on = started(),
    held = on(5, { throttle: 1, launch: 3300 }),
    gone = on(1, { throttle: 1 }),
    other = started(),
    byFoot = other(5, { throttle: 0.25, hold: true, speed: 3300 });
  expect(Math.abs(held.evenRpm - 3300)).toBeLessThan(150);
  expect(held.takes).toBe(0);
  expect(held.bangs).toBeGreaterThan(5);
  expect(held.bar).toBeGreaterThan(byFoot.bar + 0.3);
  // Let go, it pulls away at once, and the controller has learnt nothing wrong from the late sparks.
  expect(gone.evenRpm).toBeGreaterThan(3900);
  expect(gone.retard).toBeLessThan(20);
});

test('anti-lag keeps the turbine hot and turning, and both fall once no petrol burns in the exhaust', () => {
  const on = started();
  on(4, { throttle: 1 });
  const fed = on(1.5, { antiLag: true }),
    cut = on(1);
  expect(fed.bangs).toBeGreaterThan(8);
  expect(fed.bar).toBeGreaterThan(0.3);
  expect(cut.shaft).toBeLessThan(0.75 * fed.shaft);
  // It is still warm from what dries off the port's wall.
  expect(cut.reading.exhaustHeat).toBeLessThan(fed.reading.exhaustHeat - 100);
});
