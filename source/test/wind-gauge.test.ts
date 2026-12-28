import { expect, test } from 'vite-plus/test';

import { bestGlide, createWindGauge, windHolds } from '../runtime/wind-gauge';
import { leavesAt } from '../runtime/wind-holes';

const force = {
  id: 'post',
  key: 'circle',
  setting: 0,
  place: '',
  passing: 0.2,
  drag: 1.4,
  lift: 0,
  hold: windHolds.ball,
};

test('the gauge times the beat of a swinging lift and falls silent when the swing stops', () => {
  const gauge = createWindGauge();
  let reading = gauge(0, force);
  // One swing a second past a body the wind passes in 0.2 s is a Strouhal number of 0.2.
  for (let time = 0.05; time < 20; time += 0.05) {
    reading = gauge(time, { ...force, lift: 0.5 * Math.sin(2 * Math.PI * time) });
  }
  expect(reading.strouhal).toBeCloseTo(0.2, 2);
  expect(reading.drag).toBeCloseTo(1.4);
  for (let time = 20; time < 30; time += 0.05) {
    reading = gauge(time, force);
  }
  expect(reading.strouhal).toBeUndefined();
});

test('the curve keeps the mean lift at every setting held, and another shape starts it over', () => {
  const gauge = createWindGauge();
  let time = 0;
  let reading = gauge(time, force);
  for (const tilt of [0, 5, 10]) {
    for (let k = 0; k < 240; k++) {
      reading = gauge((time += 0.05), {
        ...force,
        setting: tilt,
        lift: 0.1 * tilt + 0.3 * Math.sin(2 * Math.PI * time),
      });
    }
  }
  expect(reading.curve.map(({ setting }) => setting)).toEqual([0, 5, 10]);
  reading.curve.forEach(({ setting, lift }) => expect(lift).toBeCloseTo(0.1 * setting, 1));
  expect(gauge(time + 0.05, { ...force, key: 'plate' }).curve).toEqual([]);
});

/** The tunnel's wing, whose lift is `lift` at each moment. */
const wing = { ...force, id: 'wing', key: 'naca', place: undefined, passing: 0.7, hold: windHolds.wing };

test('a wing that keeps turning leaves no point on its curve', () => {
  const gauge = createWindGauge();
  let reading = gauge(0, wing);
  for (let time = 0; time < 24; time += 0.05) {
    reading = gauge(time, { ...wing, setting: time, lift: 0.06 * time });
  }
  expect(reading.curve).toEqual([]);
  expect(reading.setting).toBeCloseTo(24, 0);
});

test('a quick pull is followed over its peak and its low, and only the settled lift becomes a point', () => {
  const gauge = createWindGauge(),
    bump = (at: number, wide: number) => Math.exp(-((at / wide) ** 2));
  let reading = gauge(0, { ...wing, setting: 8, lift: 0.82, drag: 0.07 });
  for (let time = 0.05; time < 12; time += 0.05) {
    reading = gauge(time, { ...wing, setting: 8, lift: 0.82, drag: 0.07 });
  }
  expect(reading.curve).toHaveLength(1);
  for (let time = 12; time < 24; time += 0.05) {
    // 60 degrees a second, then the course the model runs through.
    const setting = Math.min(24, 8 + 60 * (time - 12)),
      since = time - 12 - 16 / 60,
      lift = since < 0 ? 4 : 1.35 + bump(since - 0.8, 0.6) - 0.25 * bump(since - 3.3, 0.7);
    reading = gauge(time, { ...wing, setting, lift, drag: 0.45 });
  }
  expect(reading.pull).toMatchObject({ from: 8, to: 24 });
  expect(reading.pull!.peak!.lift).toBeGreaterThan(2.1);
  expect(reading.pull!.peak!.lift).toBeLessThan(2.5);
  expect(reading.pull!.low!.lift).toBeLessThan(1.2);
  expect(reading.bestPull).toBe(reading.pull!.peak!.lift);
  expect(reading.curve.map(({ setting }) => setting)).toEqual([8, 24]);
  expect(reading.curve[1].lift).toBeCloseTo(1.35, 1);
  expect(reading.curve[1].lift).toBeGreaterThan(1.3);
});

test('a car that is moved or loses the one ahead measures anew, and keeps what it measured alone', () => {
  const gauge = createWindGauge(),
    car = { ...force, id: 'rear', key: 'ahmed', hold: windHolds.cars };
  let time = 0;
  const hold = (setting: number, place: string, drag: number) => {
    let reading = gauge(time, { ...car, setting, place, drag });
    for (let k = 0; k < 400; k++) {
      reading = gauge((time += 0.05), { ...car, setting, place, drag });
    }
    return reading.curve.map((point) => [point.setting, Number(point.drag.toFixed(3))]);
  };
  expect(hold(1, 'van 0.2 ahmed 0.74', 0.3)).toEqual([[1, 0.3]]);
  expect(hold(0, 'ahmed 0.74', 0.5)).toEqual([
    [0, 0.5],
    [1, 0.3],
  ]);
  expect(hold(1, 'van 0.2 ahmed 0.6', 0.2)).toEqual([
    [0, 0.5],
    [1, 0.2],
  ]);
});

test('the best tilt is found once tilts close by on both sides carry less for their drag', () => {
  const [six, eight, ten] = [
    { setting: 6, lift: 0.65, drag: 0.058 },
    { setting: 8, lift: 0.82, drag: 0.071 },
    { setting: 10, lift: 0.99, drag: 0.092 },
  ];
  expect(bestGlide([])).toBeUndefined();
  expect(bestGlide([six, eight])).toMatchObject({ setting: 8, found: false });
  expect(bestGlide([six, eight, ten])).toMatchObject({ setting: 8, found: true });
  expect(bestGlide([six, eight, { ...ten, setting: 14 }])).toMatchObject({ found: false });
});

test('the air leaves the skin between the last tuft that points back and the first that points ahead', () => {
  expect(leavesAt([1, 1, 1, 1, 1, 1, 1])).toBeUndefined();
  // Tufts at 0.42 and 0.55 of the chord.
  expect(leavesAt([1, 1, 0.5, -0.5, -1, -1, -1])).toBeCloseTo(0.485, 6);
});
