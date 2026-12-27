import { expect, test } from 'vite-plus/test';

import type { Blast } from '../model/blast-sound';
import { buildingKinds } from '../model/building';
import { buildingPlaces } from '../model/building-block';
import { buildingLandedUnits, createBuildingListener, type BuildingCharge } from '../model/building-sound';
import { cityKinds } from '../model/city-block';
import { cityQuarters, type Rubble } from '../model/rubble-sound';
import type { SceneSounding, StreetRecipe } from '../model/scene-hearing';

/** What is counted by quarters and kinds, and how much more of it each quarter second from a time on. */
type Falls = Readonly<{
  from: number;
  to: number;
  quarter: number;
  kind: number;
  joints: number;
  energy: number;
}>;
const [, place] = buildingPlaces,
  charge: BuildingCharge = { since: 1, x: 5, y: 3.8, z: 1, reach: 23 },
  /** Runs the listener for some seconds and returns all it has heard. */
  listen = (
    falls: readonly Falls[],
    right: readonly [number, number] = [1, 0],
    charges = [charge],
    seconds = 6,
  ) => {
    const hear = createBuildingListener(),
      all = new Set<SceneSounding<StreetRecipe>>();
    for (let since = 0; since < seconds; since += 1 / 60) {
      // The reading shows what was a few pictures ago, and starts near the end of its 32 bits.
      const at = Math.max(0, since - 0.05),
        totals = new Uint32Array(2 * buildingKinds.length * place.quarters.length).fill(4294967000);
      falls.forEach(({ from, to, quarter, kind, joints, energy }) => {
        const share = Math.max(0, Math.min(at, to) - from) / 0.25,
          first = 2 * (quarter * buildingKinds.length + kind);
        totals[first] += share * joints;
        totals[first + 1] += share * energy * buildingLandedUnits;
      });
      hear(
        { charges: charges.filter((one) => one.since <= at), heard: { at, totals }, each: [1], place },
        since,
        right,
      ).forEach((one) => all.add(one as SceneSounding<StreetRecipe>));
    }
    return [...all];
  },
  ofKind = (all: readonly SceneSounding<StreetRecipe>[], kind: StreetRecipe['kind']) =>
    all.filter(({ of }) => of.kind === kind),
  /** Of what lands, how much is to the right less how much to the left. */
  aside = (all: readonly SceneSounding<StreetRecipe>[]) =>
    ofKind(all, 'rubble').reduce(
      (sum, { of }) =>
        sum +
        (of.of as Rubble).landed.reduce(
          (own, amount, k) => own + amount * (Math.floor(k / cityKinds.length) - (cityQuarters - 1) / 2),
          0,
        ),
      0,
    ),
  collapse: Falls = { from: 1.02, to: 3, quarter: 1, kind: 0, joints: 200, energy: 2000 };

test('a house that stands is silent, and trembling pieces are no sound', () => {
  expect(listen([{ from: 0, to: 5, quarter: 0, kind: 1, joints: 1, energy: 1 }], [1, 0], [])).toHaveLength(0);
});

test('a charge is heard once from as far off as the city, and what it breaks never before it', () => {
  const all = listen([collapse]),
    [bang, ...others] = ofKind(all, 'charge');
  expect(others).toHaveLength(0);
  expect(bang.at - charge.since).toBeCloseTo(0.34, 2);
  expect((bang.of.of as Blast).within).toBe('building');
  const falls = ofKind(all, 'rubble');
  expect(falls.length).toBeGreaterThan(5);
  falls.forEach(({ at }) => expect(at).toBeGreaterThanOrEqual(bang.at));
  // All of it is heard, as what it is made of.
  const { broken } = falls[2].of.of as Rubble;
  expect(broken.reduce((sum, own) => sum + own, 0)).toBeGreaterThan(150);
  broken.forEach((amount, k) =>
    expect(amount === 0 || cityKinds[k % cityKinds.length] === 'concrete').toBe(true),
  );
});

test('after Replay only the new charge is heard', () => {
  const hear = createBuildingListener(),
    totals = new Uint32Array(2 * buildingKinds.length * place.quarters.length),
    fallen = totals.map(() => 90_000);
  hear({ charges: [charge], heard: { at: 1, totals }, each: [1], place }, 1.1, [1, 0]);
  expect(
    hear({ charges: [charge], heard: { at: 1.3, totals: fallen }, each: [0.2], place }, 1.4, [1, 0]),
  ).toHaveLength(2);
  expect(hear({ charges: [], heard: undefined, each: [1], place }, 0, [1, 0])).toHaveLength(0);
  const again = { ...charge, since: 0.2 };
  hear({ charges: [], heard: { at: 0.1, totals }, each: [1], place }, 0.15, [1, 0]);
  const [bang, ...others] = hear(
    { charges: [again], heard: { at: 0.3, totals }, each: [1], place },
    0.35,
    [1, 0],
  );
  expect(others).toHaveLength(0);
  expect(bang.of.kind).toBe('charge');
  expect(bang.at).toBeLessThan(0.6);
});

test('left and right are those of the turned picture', () => {
  const side = (all: readonly SceneSounding<StreetRecipe>[]) =>
      (ofKind(all, 'charge')[0].of.of as Blast).side,
    front = listen([collapse]),
    behind = listen([collapse], [-1, 0]);
  expect(side(front)).toBeGreaterThan(0.1);
  expect(side(behind)).toBeCloseTo(-side(front));
  expect(aside(front)).toBeGreaterThan(0);
  expect(aside(behind)).toBeCloseTo(-aside(front));
});

test('a single piece that lands late is a sound of its own', () => {
  const falls = ofKind(
    listen([collapse, { from: 5, to: 5.1, quarter: 2, kind: 1, joints: 0, energy: 25 }]),
    'rubble',
  );
  expect(falls.filter(({ at }) => at > 4.5)).toHaveLength(1);
});
