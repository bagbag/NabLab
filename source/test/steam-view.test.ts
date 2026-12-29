import { expect, test } from 'vitest';

import type { GridFieldObject } from '../model/field-document';
import { createFieldScene } from '../model/field-scenes';
import { locoSizes } from '../model/loco-sizes';
import { mallet, malletMarks } from '../model/mallet';
import { gripAt } from '../model/rail-grip';
import { steamNames, steamReading } from '../model/steam-scene';
import {
  gasCelsius,
  heatColour,
  heatShare,
  indicatorLoops,
  placeNames,
  steamAxes,
  steamCamera,
  steamEye,
  steamForces,
  steamLayout,
  steamPlace,
  steamProbeView,
  steamStands,
} from '../model/steam-view';
import { createViewTransform, viewCssToWorld, viewWorldToCss } from '../model/view-transform';

const grid = createFieldScene('steam-train').document.root.children.find(
    (object): object is GridFieldObject => object.kind === 'grid',
  )!,
  raster = (cssWidth: number, cssHeight: number) => ({
    width: 2 * cssWidth,
    height: 2 * cssHeight,
    cssWidth,
    cssHeight,
    cover: { left: 273, right: 119, top: 85, bottom: 85 },
  }),
  now = (values: Readonly<Record<string, number>>) =>
    steamReading(steamNames.map((name) => values[name] ?? 0));

test.each([
  [1440, 900, false],
  [2560, 1440, true],
])('the engine and its instruments share a window of %i × %i', (width, height, big) => {
  const axes = steamAxes(grid),
    screen = raster(width, height),
    view = createViewTransform(steamCamera, screen),
    stand = steamStands(axes, view),
    eye = steamEye(axes, view),
    rear = steamPlace(eye, 0, 0, 0),
    front = steamPlace(eye, 0, 17.6, 4.6),
    layout = steamLayout(screen, axes, false);
  expect(front.x - rear.x).toBeCloseTo(17.6 * stand.scale, 3);
  // What the crew holds stands clear of the card, whose place the tender may take.
  expect(steamPlace(eye, 0, 0.7, 2.7).x).toBeGreaterThan(273);
  expect(front.x).toBeLessThan(width);
  expect(front.y).toBeGreaterThan(40);
  expect(layout.big).toBe(big);
  expect(!!layout.close).toBe(big);
  expect(layout.room.top).toBeGreaterThan(rear.y);
  expect(layout.room.bottom).toBeLessThanOrEqual(height - 85);
  // Two diagrams, and the receiver's gauge between them.
  for (const chart of [layout.rear, layout.front]) {
    expect(chart.right - chart.left).toBeGreaterThan(180);
  }
  expect(layout.receiver).toBeGreaterThan(layout.rear.right + 30);
  expect(layout.receiver).toBeLessThan(layout.front.left - 60);
  expect(layout.chart.bottom - layout.chart.top).toBeGreaterThan(100);
  if (layout.close) {
    expect(layout.close.left).toBeGreaterThan(layout.chart.right);
  }
});

test('a name goes where it is free, clear of the card, of panels and of other names, or stays away', () => {
  const panel = { left: 0, right: 400, top: 200, bottom: 300 },
    one = { at: { x: 60, y: 100 }, aside: -50, up: 30, wide: 60 },
    names = placeNames([one, one, { ...one, at: { x: 300, y: 180 }, up: -30 }], [panel], {
      left: 50,
      right: 400,
    });
  // The card is on the left: the first goes to the right, the next one above it, and the third up from the panel.
  expect(names[0]).toEqual({ x: 50, y: -30 });
  expect(names[1]).toEqual({ x: 50, y: -54 });
  expect(names[2]!.y).toBeLessThan(0);
  expect(placeNames([one], [{ left: 0, right: 400, top: 0, bottom: 300 }], { left: 50, right: 400 })).toEqual(
    [undefined],
  );
});

test('from the side the sawn plane lies flat: the engine turns about its middle with the slope and keeps its size', () => {
  const view = createViewTransform(steamCamera, raster(1440, 900)),
    { scale, rail } = steamStands(steamAxes(grid), view),
    eye = steamEye(steamAxes(grid), view),
    [rear, middle, front] = [0, 9.1, 18.2].map((x) => steamPlace(eye, 0.025, x, 0));
  expect(middle.x).toBeCloseTo(rail.x, 6);
  expect(middle.y).toBeCloseTo(rail.y, 6);
  expect(Math.hypot(front.x - rear.x, front.y - rear.y)).toBeCloseTo(18.2 * scale, 6);
  expect(front.y).toBeLessThan(rear.y);
});

test('turned as from the side, a probe reads the cell whose steam is shown under it', () => {
  const axes = steamAxes(grid),
    slope = 0.03;
  for (const tilt of [undefined, { turn: 0.5, pitch: 0.9, height: 1, round: 0 }]) {
    const view = createViewTransform({ ...steamCamera, tilt }, raster(1440, 900)),
      probes = steamProbeView(view, axes, slope),
      { rear, axis, stroke, valve } = locoSizes,
      // The bore's middle and the chest's floor, in the middle between both ends.
      cell = (css: { x: number; y: number }) => {
        const { x, y } = viewCssToWorld(probes, css);
        return [(x - axes.origin.x) / axes.column.x + 0.5, (y - axes.origin.y) / axes.row.y + 0.5];
      },
      bore = steamPlace(steamEye(axes, view), slope, rear.cylinder, axis, rear.z),
      chest = steamPlace(
        steamEye(axes, view),
        slope,
        rear.cylinder - (10 * stroke) / 48,
        rear.valve.y - valve.bore / 2,
        rear.z,
      );
    expect(cell(bore)[0]).toBeCloseTo(45, 4);
    expect(cell(bore)[1]).toBeCloseTo(8, 4);
    expect(cell(chest)[0]).toBeCloseTo(55, 4);
    expect(cell(chest)[1]).toBeCloseTo(18, 4);
    const back = viewWorldToCss(probes, viewCssToWorld(probes, chest));
    expect(back.x).toBeCloseTo(chest.x, 4);
    expect(back.y).toBeCloseTo(chest.y, 4);
  }
});

test('forces: steady on the hill both units pull what holds the train back, and one that slips pulls for itself', () => {
  const values = {
      rear_pull: 140,
      front_pull: 130,
      rear_limit: 230,
      front_limit: 220,
      wagons: 4,
      speed: 6,
      slope: 0.047,
      brake: 0,
      sand: 1,
    },
    { pull, limit, hill, rolling, brakes } = steamForces(now({ ...values, rear_slip: 0.1 })),
    mass = mallet.engine + mallet.tender + 4 * mallet.wagon;
  expect(pull).toBe(270);
  expect(limit).toBe(450);
  expect(hill).toBeCloseTo((mass * 9.81 * 0.047) / 1000, 6);
  expect(rolling).toBeGreaterThan(0);
  expect(brakes).toBe(0);
  // Slipping wheels: what the rail gives in this moment, on dew, as only the rear ones are sanded.
  const { units } = steamForces(now({ ...values, front_slip: 5 }));
  expect(units[0].pull).toBe(140);
  expect(units[1].pull).toBeCloseTo(gripAt(9.81 * mallet.driven[1], 5, 6, 0, mallet.steep) / 1000, 6);
});

test('the indicator draws only what it has measured, and a closed loop is work', () => {
  const marks = new Float32Array(2 * malletMarks);
  marks[0] = 10;
  marks[2] = 10;
  const [begun, far] = indicatorLoops('rear', marks, 0);
  expect(begun.points).toHaveLength(2);
  expect(begun.work).toBeUndefined();
  expect(far.points).toHaveLength(0);
  // 10 bar on the way out and 1 bar on the way back: 9 bar over all the litres of a stroke.
  for (let mark = 0; mark < malletMarks; mark++) {
    marks[2 * mark] = mark < malletMarks / 2 ? 10 : 1;
    marks[2 * mark + 1] = 1;
  }
  const litres = 1000 * (Math.PI / 4) * locoSizes.rear.bore ** 2 * locoSizes.stroke;
  expect(indicatorLoops('rear', marks, 1)[0].work).toBeCloseTo((9 * litres) / 10, 0);
});

test('heat: the scale is even between its marks, and the gas cools towards the water', () => {
  expect(heatShare(15)).toBe(0);
  expect(heatShare(300)).toBeCloseTo(0.5, 6);
  expect(heatShare(2000)).toBe(1);
  expect(heatColour(1)).toBe('rgb(255 242 194)');
  const reading = now({ fire: 1200, boiler_celsius: 190, draught: 1, burns: 0.1 }),
    [first, half, last] = [0, 0.5, 1].map((share) => gasCelsius(reading, share));
  expect(first).toBeCloseTo(1200, 6);
  expect(half).toBeLessThan(first);
  expect(last).toBeLessThan(half);
  expect(last).toBeGreaterThan(190);
});
