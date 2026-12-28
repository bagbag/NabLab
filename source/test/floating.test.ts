import { expect, test } from 'vitest';

import {
  block,
  createFloating,
  floatingBody,
  floatingGravity,
  floatingSlice,
  inBody,
  slabsAlong,
  waterDensity,
  type FloatingBody,
} from '../model/floating';

const columns = 64,
  rows = 36,
  cell = 2 / columns,
  level = 0.5,
  tank = (bodies: FloatingBody[], air: (x: number, y: number) => boolean = () => false) =>
    createFloating({
      columns,
      rows,
      cell,
      turns: 3,
      water: (x, y) => y > level && !air(x, y),
      bodies,
    });
/** Mean height of a body over the last `from` to `to` seconds and how hard it is shaken, in gravities. */
function watch(step: () => void, body: FloatingBody, from: number, to: number) {
  let sum = 0,
    shake = 0,
    count = 0;
  for (let k = 0; k < to / floatingSlice; k++) {
    const before = body.vy;
    step();
    if (k * floatingSlice >= from) {
      sum += body.y;
      shake += ((body.vy - before) / floatingSlice / floatingGravity) ** 2;
      count++;
    }
  }
  return { y: sum / count, shake: Math.sqrt(shake / count) };
}
/** The surface once a body has sunk in to the depth its weight asks for. */
const surface = (count: number, displaced: number) =>
  rows * cell - ((count * cell * cell) / 4 + displaced) / (columns * cell);

test.each([100, 900])(
  'a block of %d kg/m³ floats as deep as Archimedes says, without trembling',
  (density) => {
    const share = density / waterDensity,
      high = 0.25,
      body = block(1, level + (share - 0.5) * high, 0.6, high, density),
      { step, count } = tank([body]),
      { y, shake } = watch(step, body, 1, 2);
    expect(Math.abs(y - surface(count, 0.6 * high * share) - (share - 0.5) * high)).toBeLessThan(0.6 * cell);
    expect(shake).toBeLessThan(0.05);
  },
);

const thickness = 2 * cell,
  /** A bowl two cells thick that weighs 200 kg; upside down it is a bell. */
  bowl = (y: number, down: boolean) => {
    const slabs = slabsAlong(
      (down ? [0, -0.4, -0.4, 0] : [0, 0.4, 0.4, 0]).map(
        (dy, i) => [1 + (i < 2 ? -0.5 : 0.5), y + dy] as const,
      ),
      thickness,
    );
    return floatingBody(slabs, 200 / (floatingBody(slabs, 1).mass || 1));
  };

test('a thin hull keeps the water out', () => {
  const hull = bowl(level - 0.18, false),
    { step, count, px, py } = tank([hull], (x, y) => Math.abs(x - 1) < 0.5 && y < level + 0.21);
  watch(step, hull, 1, 2);
  let inside = 0;
  for (let k = 0; k < count; k++) {
    if (Math.abs(px[k] * cell - hull.x) < 0.45 && py[k] * cell < hull.y) {
      inside++;
    }
  }
  expect(inside).toBeLessThan(8);
  expect(inBody(hull, hull.x, hull.y)).toBe(false);
});

test('a hull upside down floats on the air it traps', () => {
  const hull = bowl(level + 0.3, true),
    { step } = tank([hull], (x, y) => Math.abs(x - 1) < 0.5 && y > level - 0.1 && y < level + 0.25),
    { y } = watch(step, hull, 1, 2);
  // Without the air it lies on the floor, 0.4 m lower.
  expect(y).toBeLessThan(level + 0.2);
});

test('what hangs on a rope swings with the beat of its length', () => {
  const size = 0.12,
    // It weighs on the rope by its middle, half its height below where the rope holds it.
    length = 0.3,
    load = { ...block(1.04, 0, size, size, 1500), y: 0 },
    basin = createFloating({
      columns,
      rows: 48,
      cell,
      turns: 1,
      water: (_, y) => y > 1.4,
      bodies: [load],
    }),
    reach = length + size / 2,
    from = { x: 1, y: 0.2 };
  load.y = from.y + Math.sqrt(reach ** 2 - 0.04 ** 2);
  basin.hang({ body: 0, ...from, length });
  const zeros: number[] = [];
  let was = load.x - from.x;
  for (let k = 1; k < 4 / floatingSlice && zeros.length < 5; k++) {
    basin.step();
    const now = load.x - from.x;
    if (was * now < 0) {
      zeros.push((k - now / (now - was)) * floatingSlice);
    }
    was = now;
    expect(Math.hypot(load.x - from.x, load.y - from.y)).toBeLessThan(reach + 0.03);
  }
  const beat = 2 * Math.PI * Math.sqrt(reach / floatingGravity);
  expect((zeros[4] - zeros[0]) / 2 / beat).toBeGreaterThan(0.93);
  expect((zeros[4] - zeros[0]) / 2 / beat).toBeLessThan(1.07);
});
