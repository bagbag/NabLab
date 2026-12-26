import { expect, test } from 'vite-plus/test';

import { createWindGauge } from '../runtime/wind-gauge';

const force = { id: 'post', key: 'circle', setting: 0, passing: 0.2, drag: 1.4, lift: 0 };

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

test('the curve keeps the mean lift at every tilt held, and another shape starts it over', () => {
  const gauge = createWindGauge();
  let time = 0;
  let reading = gauge(time, force);
  for (const tilt of [0, 5, 10]) {
    for (let k = 0; k < 200; k++) {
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

test('swirls that pass while the wing tilts leave no zigzag in the curve', () => {
  const gauge = createWindGauge();
  let reading = gauge(0, force);
  // 24 degrees in 12 s, with a swing of 0.4 every 0.7 s.
  for (let time = 0; time < 14; time += 0.05) {
    const setting = Math.max(0, 2 * (time - 2));
    const lift = 0.06 * setting + 0.4 * Math.sin((2 * Math.PI * time) / 0.7);
    reading = gauge(time, { ...force, setting, lift });
  }
  expect(reading.curve.length).toBeGreaterThan(20);
  reading.curve.forEach(({ setting, lift }) =>
    expect(Math.abs(lift - 0.06 * setting), `${setting}`).toBeLessThan(0.15),
  );
  const lifts = reading.curve.slice(1, -1).map(({ lift }) => lift);
  lifts.slice(1).forEach((lift, k) => expect(lift).toBeGreaterThan(lifts[k]));
});
