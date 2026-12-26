import { expect, test } from 'vite-plus/test';

import type { FieldGroupDefinition } from '../model/field-document';
import { sliceRateOf } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { createFieldScene } from '../model/field-scenes';
import {
  dropTestBody,
  lagrangeLimit,
  lagrangeNow,
  lagrangePoints,
  lagrangeSystem,
  setPlanetRatio,
  turnStarts,
} from '../model/lagrange';
import {
  advanceSpatialState,
  createSpatialState,
  reconcileSpatialTopology,
  type SpatialRuntimeState,
} from '../runtime/spatial-state';

const scene = () => createFieldScene('gravity-lagrange').document;
const rate = sliceRateOf(scene());
const run = (root: FieldGroupDefinition, seconds: number, state: SpatialRuntimeState) => {
  const end = state.time + seconds;
  while (state.time < end - 1e-9) {
    state = advanceSpatialState(root, state, 1 / 60, rate);
  }
  return state;
};

/** The marks now, and how far a body is from one of them. */
const away = (root: FieldGroupDefinition, state: SpatialRuntimeState, id: string, point: string) => {
  const { sun, planet } = lagrangeNow(lagrangeSystem(root)!, state.poses),
    mark = lagrangePoints(sun, planet).find(({ name }) => name === point)!,
    { x, y } = state.poses[id].frame;
  return Math.hypot(x - mark.x, y - mark.y);
};

/** The scene for a planet of `ratio` Suns with one more body let go `off` from a point's mark at `time`. */
function letGo(ratio: number, point: string, off: number, time = 0) {
  const { group } = lagrangeSystem(scene().root)!,
    // Only the one body under test, which keeps the long runs quick.
    document = applyFieldEdits(scene(), [
      ...setPlanetRatio(scene().root, ratio),
      ...group.children.slice(2).map(({ id }) => ({ kind: 'remove-object' as const, target: id })),
    ]).document;
  let state = createSpatialState(document.root);
  if (time) {
    state = run(document.root, time, state);
  }
  const { sun, planet } = lagrangeNow(lagrangeSystem(document.root)!, state.poses),
    mark = lagrangePoints(sun, planet).find(({ name }) => name === point)!,
    edited = applyFieldEdits(
      document,
      dropTestBody(document.root, state.poses, { x: mark.x + off, y: mark.y }, 'dropped'),
    ),
    { root } = edited.document;
  state = reconcileSpatialTopology(root, state, edited);
  return { root, state: turnStarts(root, state, edited.addedIds) };
}

test('the five points lie where theory puts them for the Earth and the Moon', () => {
  const share = 0.0121505856,
    points = lagrangePoints({ x: -share, y: 0, mass: 1 - share }, { x: 1 - share, y: 0, mass: share });
  const expected = { L1: 0.8369151, L2: 1.1556822, L3: -1.0050626 };
  for (const { name, x, y } of points) {
    if (name === 'L4' || name === 'L5') {
      expect(x).toBeCloseTo(0.5 - share, 9);
      expect(y).toBeCloseTo(name === 'L4' ? -Math.sqrt(0.75) : Math.sqrt(0.75), 9);
    } else {
      expect(x).toBeCloseTo(expected[name], 6);
      expect(y).toBe(0);
    }
  }
});

test('a body at any point turns with the planet, whatever the planet weighs', () => {
  for (const ratio of [0.002, 0.02, 0.2]) {
    for (const point of ['L1', 'L2', 'L3', 'L4', 'L5']) {
      const { root, state } = letGo(ratio, point, 0);
      expect(away(root, run(root, 1, state), 'dropped', point), `${point} at ${ratio}`).toBeLessThan(5e-4);
    }
  }
});

test('L4 and L5 hold a body below the mass limit and lose it above; L1 to L3 always lose it', () => {
  // The planet's share of both masses at the limit, from the ratio of the two.
  expect(lagrangeLimit / (1 + lagrangeLimit)).toBeCloseTo(0.03852, 5);
  const farthest = (ratio: number, point: string, seconds: number) => {
    let { root, state } = letGo(ratio, point, 0.004),
      far = 0;
    for (let second = 0; second < seconds; second++) {
      state = run(root, 1, state);
      far = Math.max(far, away(root, state, 'dropped', point));
    }
    return far;
  };
  const measured = [
    farthest(1 / 30, 'L4', 120),
    farthest(1 / 30, 'L5', 120),
    farthest(1 / 15, 'L4', 120),
    farthest(1 / 15, 'L5', 120),
    farthest(1 / 50, 'L1', 15),
    farthest(1 / 50, 'L2', 10),
    farthest(1 / 50, 'L3', 40),
  ];
  // The planet is 0.3 from the Sun; a body that stays swings along the orbit by up to 0.1.
  expect(Math.max(...measured.slice(0, 2))).toBeLessThan(0.12);
  expect(Math.min(...measured.slice(2, 4))).toBeGreaterThan(0.25);
  // From L1 a body may fall into a round about the planet, which is 0.05 away.
  expect(Math.min(...measured.slice(4))).toBeGreaterThan(0.05);
  // Half a dozen minutes of flight; slow on a busy machine.
}, 30_000);

test('letting go near L4 or L5 is near enough by eye: a tenth of the distance beside it stays', () => {
  for (const point of ['L4', 'L5']) {
    for (const off of [-0.03, 0.03]) {
      let { root, state } = letGo(0.02, point, off);
      for (let second = 0; second < 40; second++) {
        state = run(root, 1, state);
        expect(away(root, state, 'dropped', point), `${point} ${off}`).toBeLessThan(0.3);
      }
    }
  }
});

test('a body let go mid-run is beside its point then and after a restart', () => {
  const { root, state } = letGo(0.02, 'L4', 0, 3);
  expect(away(root, state, 'dropped', 'L4')).toBeLessThan(1e-3);
  expect(away(root, createSpatialState(root), 'dropped', 'L4')).toBeLessThan(1e-3);
  expect(away(root, run(root, 20, state), 'dropped', 'L4')).toBeLessThan(0.02);
});

test('past the most let go by hand, the oldest goes', () => {
  let { document } = { document: scene() };
  const poses = createSpatialState(document.root).poses;
  for (let n = 0; n < 15; n++) {
    document = applyFieldEdits(
      document,
      dropTestBody(document.root, poses, { x: 0.3, y: 0.3 }, `d${n}`),
    ).document;
  }
  const ids = lagrangeSystem(document.root)!.group.children.map(({ id }) => id);
  expect(ids.filter((id) => /^d\d/.test(id))).toEqual(Array.from({ length: 12 }, (_, n) => `d${n + 3}`));
  expect(ids).toContain('leading');
});
