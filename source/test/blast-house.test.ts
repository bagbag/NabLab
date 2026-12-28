import { expect, test } from 'vite-plus/test';

import { grabAt } from '../app/source-marker-plan';
import { createHouseDamage, houseLosses, houseWindows, roofRows, type HouseAir } from '../model/blast-house';
import { createFieldScene } from '../model/field-scenes';
import { blastSceneId } from '../model/gas-blast-scene';
import { createViewTransform, viewWorldToCss } from '../model/view-transform';
import type { AirPicture } from '../runtime/air-pictures';
import { withCharges } from '../runtime/blast-charges';
import { houseNodes } from '../runtime/blast-house-air';
import type { GridAdapter } from '../runtime/grid-webgpu';
import { createSpatialState } from '../runtime/spatial-state';

const calm = { push: 0, right: 0, up: 0 },
  air = (left: number, roof = 0): HouseAir => ({
    walls: [
      { low: left, high: left },
      { low: 0, high: 0 },
    ],
    roof: [Array(roofRows).fill({ ...calm, push: roof }), Array(roofRows).fill(calm)],
  });
/** What a push of so many kPa on the left wall breaks, that jumps up and falls off evenly over `ms`. */
function after(push: number, ms: number, step = 0.75) {
  const house = createHouseDamage();
  for (let t = 0; t < 120; t += step) {
    house.step(air(push * Math.max(0, 1 - t / ms)), step / 1000, t);
  }
  return houseLosses(house.damage);
}

test('how long a push lasts counts as well as how strong it is, at any frame rate', () => {
  expect(after(16, 40).sides.left).toBe(8);
  expect(after(16, 1.5).sides.left).toBe(0);
  expect(after(100, 1.5).sides.left).toBe(8);
  // A pane bears some 12 kPa; one that swings under a jump feels up to twice the push.
  expect(after(3, 100).broken).toBe(0);
  expect(after(10, 25).broken).toBeGreaterThan(0);
  expect(after(10, 25, 1.5).broken).toBe(after(10, 25).broken);
  expect(after(200, 40)).toMatchObject({ broken: 14, of: houseWindows.length, sides: { right: 0 } });
});

test('tiles lift where the air pulls at them, and not where it pushes', () => {
  const run = (push: number) => {
    const house = createHouseDamage();
    for (let k = 0; k < 40; k++) {
      house.step(air(0, push), 1e-3, k);
    }
    house.step(air(0, 1), 1e-3, 40);
    return { off: houseLosses(house.damage).tiles, first: house.damage.roof[0] };
  };
  expect(run(60).off).toBe(0);
  expect(run(-2).off).toBe(0);
  expect(run(-4).off).toBeCloseTo(0.25);
  const { off, first } = run(-12);
  // The left slope alone, up and away from the ridge.
  expect(off).toBe(0.5);
  expect(first.right).toBeLessThan(-3);
  expect(first.up).toBeGreaterThan(3);
});

test('a wall that is pushed against the house hands the blast on to its windows', () => {
  const picture = (wall: number) =>
      ({
        x: [100, 0, 0, 200],
        y: [0, 100, 0, 100],
        ground: 0.8,
        things: [
          [wall, 0.725, 0.015, 0.075],
          [1.13, 0.744, 0.09, 0.056],
        ],
      }) as unknown as AirPicture,
    column = (wall: number) => houseNodes(picture(wall))[0] % 200;
  expect(column(0.6)).toBe(101);
  // Its own left side is at 1.0.
  expect(column(1.015)).toBe(97);
});

test('the first charge hangs there until it goes off itself, by the button or by a click at it', () => {
  let since = 0;
  const grid = {
      get since() {
        return since;
      },
      definition: { params: { burstRadius: 0.05, burstX: -0.2, burstY: 0.1 } },
      preparePokes: () => () => {},
      restart: () => (since = 0),
      advance: (seconds: number) => (since += seconds),
    } as unknown as GridAdapter,
    air_ = withCharges(grid, { x: 0.5, y: 0.5, size: 1, rotation: 0 } as Parameters<typeof withCharges>[1]),
    advance = () => air_.advance(0.1, {} as GPUBuffer, 0),
    click = (x: number, y: number) => air_.poke([{ x, y, amplitude: 1 }] as never, {} as never);
  expect(air_.hangs).toBe(true);
  click(0.8, 0.3);
  advance();
  expect(air_.hangs).toBe(true);
  expect(air_.charges).toHaveLength(1);
  click(0.31, 0.6);
  advance();
  expect(air_.hangs).toBe(false);
  air_.restart(0);
  expect(air_.hangs).toBe(true);
  advance();
  expect(air_.hangs).toBe(false);
});

test('the wall is taken by its long face too, which runs back behind the plane of the air', () => {
  const { document } = createFieldScene(blastSceneId),
    raster = { cssWidth: 1280, cssHeight: 720, width: 1280, height: 720 },
    view = createViewTransform({ x: 0.625, y: 0.57, zoom: 1.25 }, raster),
    taken = (x: number, y: number) =>
      grabAt(document, createSpatialState(document.root), view, viewWorldToCss(view, { x, y }), [], {
        fixed: ['ground'],
      })?.id;
  expect(taken(0.9, 0.7)).toBe('shelter-wall');
  // Its far end is at x 0.79, and its top at 0.82 lies at y 0.646.
  expect(taken(0.82, 0.7)).toBe('shelter-wall');
  expect(taken(0.82, 0.62)).toBeUndefined();
  expect(taken(0.74, 0.7)).toBeUndefined();
  expect(taken(0.98, 0.72)).toBe('house');
});
