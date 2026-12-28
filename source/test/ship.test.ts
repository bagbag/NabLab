import { expect, test } from 'vitest';

import { waterDensity } from '../model/floating';
import {
  crateSize,
  crateTonnes,
  isCrate,
  outsideHull,
  restingCrane,
  shipBodies,
  shipCrane,
  shipHull,
  shipLift,
  shipLoad,
  shipTonnes,
  shipView,
  stepCrane,
  type ShipPlace,
} from '../model/ship';

const places: ShipPlace[] = shipBodies(false, false).map(({ body, thing }) => ({ ...body, thing }));
const hull = places.findIndex(({ thing }) => thing === 'hull'),
  crate = places.findIndex(({ thing }) => thing === 'heavy'),
  moved = (k: number, to: Partial<ShipPlace>) =>
    places.map((item, i) => (i === k ? { ...item, ...to } : item));

test('a crate weighs what is written on it, and only the light ones float', () => {
  for (const place of places.filter(isCrate)) {
    const thing = place.thing as keyof typeof crateTonnes;
    expect(shipTonnes(place.mass)).toBeCloseTo(crateTonnes[thing]);
    expect(place.mass < waterDensity * crateSize ** 2).toBe(thing === 'light');
  }
});

test('the plates lie along the outline that is drawn, and all else within it', () => {
  const { centre, plate } = shipHull;
  shipBodies(false, true)[hull].body.slabs.forEach(([x, y], k) => {
    const out = outsideHull(x + centre[0], y + centre[1]);
    if (k < 6) {
      expect(Math.abs(out), `plate ${k}`).toBeLessThan(plate);
    } else {
      expect(out, `slab ${k}`).toBeLessThan(0);
    }
  });
});

test('only what lies in the hold counts, and not while it hangs on the hook', () => {
  expect(shipLoad(places, undefined)).toMatchObject({ load: 0, state: 'floats' });
  const loaded = moved(crate, { x: places[hull].x, y: places[hull].y });
  expect(shipLoad(loaded, undefined).load).toBeCloseTo(places[crate].mass);
  expect(shipLoad(loaded, crate).load).toBe(0);
});

test('weight and buoyancy of the ship and what lies in her act where they are, without what hangs on the hook', () => {
  const { x, y, mass } = places[hull],
    loaded = moved(crate, { x: x + 1, y }),
    whole = mass + places[crate].mass,
    { weight } = shipLoad(loaded, undefined);
  expect(weight.mass).toBeCloseTo(whole);
  expect(weight.x).toBeCloseTo(x + places[crate].mass / whole);
  // 100 N on her as she lies and 50 N on the crate, a length further on; and a turn of 30 Nm.
  const felt = (k: number) =>
      k === hull ? { lift: 100, moment: 30 } : { lift: k === crate ? 50 : 1000, moment: 0 },
    push = shipLift(loaded, undefined, felt);
  expect(push.mass).toBeCloseTo(150 / 9.81);
  expect(push.x).toBeCloseTo(x + 80 / 150);
  expect(shipLift(loaded, crate, felt).mass).toBeCloseTo(100 / 9.81);
});

test('under at one end of the hold she is awash, on the sea bed she has sunk', () => {
  expect(shipLoad(moved(hull, { turn: 0.35 }), undefined).state).toBe('awash');
  const bed = shipView.height + shipHull.centre[1];
  expect(shipLoad(moved(hull, { y: bed }), undefined).state).toBe('sunk');
});

test('the crane fetches a crate and carries it at its own pace', () => {
  const crane = restingCrane(),
    dt = 1 / 120,
    lid = [places[crate].x, places[crate].y - crateSize / 2] as const,
    goal = [shipCrane.to + 1, 2] as const;
  crane.crate = crate;
  let slices = 0;
  while (!crane.holds && slices < 240) {
    stepCrane(crane, goal, lid, dt);
    slices++;
  }
  expect(crane.holds).toBe(true);
  expect(shipCrane.arm + crane.length).toBeCloseTo(lid[1], 1);
  stepCrane(crane, goal, lid, dt);
  expect(Math.abs(crane.x - lid[0])).toBeLessThan(0.1);
  for (let k = 0; k < 600; k++) {
    stepCrane(crane, goal, lid, dt);
  }
  // Its arm ends before the hand.
  expect(crane.x).toBeCloseTo(shipCrane.to, 2);
  expect(shipCrane.arm + crane.length).toBeCloseTo(goal[1], 2);
});
