import { expect, test } from 'vite-plus/test';

import { growBolt } from '../model/bolt';
import { cloudStrike, groundStrike, strikeDistance } from '../model/strike';
import { createViewTransform, viewCssToWorld, viewWorldToCss } from '../model/view-transform';
import { countedStrike, laidUnder } from '../runtime/air-pictures';
import { mainChannel, type RunningStrike } from '../runtime/storm-grid';

const raster = { cssWidth: 1440, cssHeight: 900, width: 2880, height: 1800 },
  view = (x: number, y: number, zoom: number) => createViewTransform({ x, y, zoom }, raster);

test('what was drawn for one view lies in the right place under a moved and scaled one', () => {
  const from = view(0.5, 0.5, 1),
    to = view(0.51, 0.49, 1.2),
    laid = laidUnder(from, to)!,
    css = { x: 300, y: 700 },
    before = viewWorldToCss(from, viewCssToWorld(to, css));
  // Two pixels to a CSS pixel.
  expect(2 * css.x * laid.scale + laid.x).toBeCloseTo(2 * before.x, 6);
  expect(2 * css.y * laid.scale + laid.y).toBeCloseTo(2 * before.y, 6);
});

test('it is drawn afresh once too much is bare or it is shown too large', () => {
  const from = view(0.5, 0.5, 1);
  expect(laidUnder(from, from)).toEqual({ scale: 1, x: 0, y: 0 });
  // Of the 1.6 world units across the view.
  expect(laidUnder(from, view(0.55, 0.5, 1))).toBeDefined();
  expect(laidUnder(from, view(0.6, 0.5, 1))).toBeUndefined();
  expect(laidUnder(from, view(0.4, 0.5, 1))).toBeUndefined();
  expect(laidUnder(from, view(0.5, 0.6, 1))).toBeUndefined();
  expect(laidUnder(from, view(0.5, 0.5, 0.8))).toBeUndefined();
  expect(laidUnder(from, view(0.5, 0.5, 2))).toBeUndefined();
});

test('the count at the microphone ends at the nearest strong channel', () => {
  const strike = groundStrike([1, 2, 3].map(growBolt), [-300, 400], [], 760, 1),
    [foot] = strike.pieces.findLast(({ way, inside }) => !way && !inside)!.to,
    away = strikeDistance(strike, [760, 6]);
  expect(away).toBeLessThanOrEqual(760 - foot + 15);
  expect(away).toBeGreaterThan(500);
  // A flash between the clouds has no foot, only channels.
  const above = strikeDistance(cloudStrike([1, 2, 3].map(growBolt), [100, 1700], 1), [760, 6]);
  expect(above).toBeGreaterThan(1200);
  expect(above).toBeLessThan(2000);
});

test('of a series the strike that was asked for is counted, though others flash after it', () => {
  const running = (at: number, first: boolean, x: number) => {
    const strike = groundStrike([1, 2, 3].map(growBolt), [x, 400], [], 760, 1);
    return {
      first,
      sound: { at, of: { kind: 'thunder', places: { strike, mountains: [], listener: [760, 6] } } },
    } as unknown as RunningStrike;
  };
  const asked = running(5, true, -300),
    counted = countedStrike([running(1, true, 700), asked, running(5.3, false, 600)]);
  expect(counted).toEqual({ at: 5, metres: strikeDistance(asked.sound.of.places.strike, [760, 6]) });
});

test('the lines a front is drawn from follow the main channel and nothing else', () => {
  type Line = readonly (readonly number[])[];
  const bolts = [1, 2, 3].map(growBolt),
    toLine = ([x, y]: readonly number[], [[ax, ay], [bx, by]]: Line) => {
      const [dx, dy] = [bx - ax, by - ay],
        along = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(x - ax - along * dx, y - ay - along * dy);
    },
    farthest = (from: Line, lines: readonly Line[]) =>
      Math.max(...from.map((at) => Math.min(...lines.map((line) => toLine(at, line)))));
  for (const strike of [groundStrike(bolts, [-300, 400], [], 760, 1), cloudStrike(bolts, [100, 1700], 1)]) {
    const { channel, leap } = mainChannel(strike),
      points = channel.flatMap(([x, y, x2, y2]) => [
        [x, y],
        [x2, y2],
      ]),
      drawn = points.slice(1).flatMap((to, k) => (k + 1 === leap ? [] : [[points[k], to]])),
      ground = strike.pieces.some(({ way, inside }) => !way && !inside),
      main = strike.pieces
        .filter(({ way, inside }) => !way && !(ground && inside))
        .map(({ from, to }) => [from, to]),
      between = drawn.flatMap(([a, b]) =>
        [0, 0.25, 0.5, 0.75].map((t) => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]),
      ),
      // A cloud's three channels share the points.
      most = ground ? 25 : 75;
    expect(leap > 0).toBe(!ground);
    expect(
      farthest(
        main.map(([, to]) => to),
        drawn,
      ),
    ).toBeLessThan(most);
    expect(farthest(between, main)).toBeLessThan(most);
    console.log(
      farthest(
        main.map(([, to]) => to),
        drawn,
      ),
      farthest(between, main),
    );
  }
});
