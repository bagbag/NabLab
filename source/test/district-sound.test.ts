// The district from above as the gauge on its square hears it, fed with pressures from the running scene.
import { expect, test } from 'vite-plus/test';

import { heardLead, type Blast } from '../model/blast-sound';
import { districtCharge, districtHouses, districtScene } from '../model/district-scene';
import { createDistrictListener, districtWalls, type DistrictLook } from '../model/district-sound';
import type { SceneSounding } from '../model/scene-hearing';

const sound = Math.sqrt(1.4 * 0.056),
  charge = { at: 0, ...districtCharge, radius: 0.0125 },
  [street, square, hall] = districtScene().gauges.map(({ frame }) => frame);
/** Percent over the air's own, 60 a second, from a time on. After its first 40 the square's are shortened, with more returns. */
const traces = {
  street: {
    from: 0.97,
    push: [0, 0, 1, 26, 42, 41, 38, 35, 32, 29, 26, 23, 21, 19, 17, 15, 14, 13, 11, 10, 9],
  },
  square: {
    from: 1.03,
    push: [
      0, 0, 4, 16, 19, 18, 16, 14, 12, 10, 9, 7, 6, 5, 4, 3, 2, 2, 1, 1, 1, 0, -1, -1, 1, 5, 6, 4, 3, 2, 1, 0,
      1, 2, 4, 4, 4, 3, 3, 2, 0, -3, -5, -8, -6, -2, 2, 8, 5, 2, 0, 9, 17, 14, 7, 2, 0, 0, 10, 18, 12, 4, 0,
      11, 17, 5,
    ],
  },
  hall: { from: 1.15, push: [0, 0, 1, 6, 9, 8, 8, 7, 6, 5, 5, 4, 3, 3, 2, 2, 1, 1, 0, 0] },
};
/** All that is heard in `seconds`, by one who may be told what else there is at a time. */
function listen(
  gauge: Readonly<{ x: number; y: number }>,
  { from, push }: (typeof traces)['street'],
  more: (since: number) => Partial<DistrictLook> = () => ({}),
  seconds = 5,
  pictures = 60,
) {
  const next = createDistrictListener(),
    all = new Set<SceneSounding>();
  let peak = 0;
  for (let k = 0; k < pictures * seconds; k++) {
    const since = k / pictures,
      first = Math.round((since - 1 / pictures - from) * 60) + 1,
      now = push[Math.round((since - from) * 60)] ?? 0;
    peak = Math.max(
      peak,
      ...push.slice(Math.max(0, first), Math.max(0, Math.round((since - from) * 60) + 1)),
    );
    next({
      since,
      charges: [charge],
      sound,
      gauge: { x: gauge.x, y: gauge.y, at: since, push: now / 100, peak: peak / 100 },
      ...more(since),
    }).forEach((one) => all.add(one));
  }
  return [...all].toSorted((a, b) => a.at - b.at);
}
const bangs = (all: readonly SceneSounding[]) =>
  all.flatMap(({ at, of }) => (of.kind === 'charge' ? [{ at: at + heardLead, of: of.of as Blast }] : []));
const loud = ({ of }: { of: Blast }) => of.heard!.loud;

test('the bang comes when the front does: loudest in the street, later and duller behind the hall', () => {
  const [inStreet, onSquare, behind] = (
    [
      [street, traces.street],
      [square, traces.square],
      [hall, traces.hall],
    ] as const
  ).map(([gauge, trace]) => bangs(listen(gauge, trace))[0]);
  expect(onSquare.at).toBeGreaterThan(1.05);
  expect(onSquare.at).toBeLessThan(1.35);
  expect(behind.at).toBeGreaterThan(onSquare.at + 0.05);
  expect(loud(inStreet)).toBeGreaterThan(1.3 * loud(onSquare));
  expect(loud(onSquare)).toBeGreaterThan(1.3 * loud(behind));
  expect(inStreet.of.heard!.below).toBeUndefined();
  expect(onSquare.of.heard!.below).toBeUndefined();
  expect(behind.of.heard!.below).toBeLessThan(1200);
  expect(inStreet.of.side).toBeGreaterThan(0.7);
  expect(onSquare.of.side).toBeLessThan(-0.7);
});

test('it is as loud where pictures come slowly', () => {
  const [fast, slow] = [60, 9].map((pictures) =>
    bangs(listen(square, traces.square, undefined, 5, pictures)),
  );
  expect(loud(slow[0])).toBeCloseTo(loud(fast[0]));
  expect(Math.abs(slow[0].at - fast[0].at)).toBeLessThan(0.3);
});

test('houses send a bang back twice at the most, softer', () => {
  const [first, ...back] = bangs(listen(square, traces.square));
  expect(back).toHaveLength(2);
  expect(back.every((one) => loud(one) < 0.5 * loud(first))).toBe(true);
});

test('a reading from before a Restart that comes after it hides no bang', () => {
  const all = listen(square, traces.square, (since) =>
    since < 0.02 ? { gauge: { ...square, at: 7, push: 0.1, peak: 0.2 } } : {},
  );
  expect(bangs(all)).toHaveLength(3);
});

test('a gauge that is dragged through uneven pressure or stands in a house hears no bang', () => {
  const still = { from: 0, push: [] };
  expect(
    listen(square, still, (since) => ({
      gauge: { x: 0.9 + since / 50, y: 0.5, at: since, push: 0.2 * Math.sin(9 * since), peak: 0.2 },
    })),
  ).toHaveLength(0);
  expect(listen(square, traces.square, () => ({ gauge: undefined }))).toHaveLength(0);
});

test('panes and walls sound from where they break, never before the bang, and not for a house that is moved', () => {
  const places = districtWalls([[0.8, 0.2, 0.1, 0.05]]),
    walls = (since: number, peak: number, key = 'a') => ({
      walls: { at: since, key, places, peaks: places.map(() => peak) },
    }),
    rubble = (all: readonly SceneSounding[]) =>
      all.flatMap(({ at, of }) => (of.kind === 'rubble' && 'broken' in of.of ? [{ at, ...of.of }] : [])),
    all = listen(square, traces.square, (since) => walls(since, since < 0.4 ? 0 : 0.5)),
    [bang] = bangs(all),
    broken = rubble(all);
  expect(broken.length).toBeGreaterThan(1);
  expect(Math.min(...broken.map(({ at }) => at))).toBeGreaterThanOrEqual(bang.at);
  // Something lands after the panes have gone.
  expect(broken.at(-1)!.landed.some((much) => much > 0)).toBe(true);
  expect(
    rubble(
      listen(square, traces.square, (since) => walls(since, since < 0.4 ? 0 : 0.5, since < 0.4 ? 'a' : 'b')),
    ),
  ).toHaveLength(0);
});

test('many charges one after the other stay few sounds at a time', () => {
  const charges = Array.from({ length: 12 }, (_, k) => ({ ...charge, at: k / 6 })),
    all = listen(
      square,
      {
        from: 1.03,
        push: Array.from({ length: 150 }, (_, k) => [0, 4, 16, 19, 16, 12, 8, 5, 3, 1][k % 10]),
      },
      () => ({ charges }),
    );
  for (let t = 0; t < 5; t += 0.05) {
    const now = bangs(all).filter(({ at }) => at <= t && t < at + 0.8);
    expect(now.reduce((sum, one) => sum + loud(one) ** 2, 0)).toBeLessThan(3 * loud(bangs(all)[0]) ** 2);
  }
});

test('the places before the walls stand outside of every house', () => {
  const houses = Object.values(districtHouses).map(({ x, y }) => [
    (x[0] + x[1]) / 2,
    (y[0] + y[1]) / 2,
    (x[1] - x[0]) / 2,
    (y[1] - y[0]) / 2,
  ]);
  for (const { x, y } of districtWalls(houses)) {
    expect(houses.some(([a, b, wide, deep]) => Math.abs(x - a) < wide && Math.abs(y - b) < deep)).toBe(false);
  }
});
