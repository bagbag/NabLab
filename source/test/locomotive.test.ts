import { expect, test } from 'vite-plus/test';

import { pistonAt } from '../model/engine-crank';
import { createLocoBoiler, locoBoiler } from '../model/loco-boiler';
import { indicatorMarks } from '../model/loco-gauges';
import {
  createLocomotive,
  gripAt,
  heightAt,
  locoHill,
  locomotive,
  slopeAt,
  usualLocoSetup,
} from '../model/locomotive';
import { steamSceneParts } from '../model/steam-scene';

/** Coarse, so that a second takes little time. */
const engineAt = (angle: number) => {
  const engine = createLocomotive({ ...usualLocoSetup, fineness: 1, step: 1.2e-4, angle });
  engine.train.goes = true;
  return engine;
};

test.each([0, 0.8, Math.PI / 2, 3.9])('it starts by itself with the crank at %f', (angle) => {
  const engine = engineAt(angle);
  engine.run(0.5);
  expect(engine.train.speed).toBeGreaterThan(0.03);
});

test('with the settings that the scene opens with it climbs away without slipping', () => {
  const engine = engineAt(usualLocoSetup.angle),
    { throttle, lever } = steamSceneParts('steam-train').grid.grid.params;
  (['throttle', 'lever', 'brake'] as const).forEach((hand) => engine.mine.add(hand));
  Object.assign(engine.hands, { throttle, lever });
  engine.run(2.5);
  expect(engine.train.speed).toBeGreaterThan(0.3);
  expect(engine.slip()).toBeLessThan(0.2);
});

test('wheels grip best as they begin to slip, and as measured where sand lies', () => {
  const best = (sand: number) =>
    Math.max(...Array.from({ length: 100 }, (_, k) => gripAt(1, 0.02 * k, 4, sand)));
  // Polach 2005, figure 7: 0.3 to 0.35 on dry rail at 16 to 32 km/h.
  expect(best(1)).toBeGreaterThan(0.3);
  expect(best(1)).toBeLessThan(0.35);
  expect(best(0)).toBeLessThan(0.24);
  expect(gripAt(1, 8, 4, 0)).toBeLessThan(0.6 * best(0));
  expect(gripAt(1, -0.5, 4, 0)).toBe(-gripAt(1, 0.5, 4, 0));
});

test('spinning wheels pull less, and the driver gets them to grip again', () => {
  const engine = engineAt(0.6);
  engine.crank.speed = 14;
  engine.train.speed = 1.5;
  engine.mine.add('throttle').add('sand');
  engine.hands.throttle = 1;
  engine.run(0.5);
  const { pull } = engine.train;
  expect(engine.slip()).toBeGreaterThan(5);
  engine.mine.clear();
  engine.run(1.2);
  expect(engine.slip()).toBeLessThan(0.5);
  expect(engine.train.pull).toBeGreaterThan(1.2 * pull);
});

test('the indicator diagram holds the work of the steam, and the instruments agree with each other', () => {
  const engine = engineAt(0.6),
    { size } = locomotive,
    area = (Math.PI * size.bore ** 2) / 4;
  engine.crank.speed = 7;
  engine.train.speed = 4.1;
  engine.train.lever = 0.7;
  ['throttle', 'lever', 'sand', 'drains'].forEach((hand) => engine.mine.add(hand as 'throttle'));
  Object.assign(engine.hands, { throttle: 0.5, lever: 0.7, drains: 0 });
  engine.run(0.45);
  const from = engine.cylinders[0].sums.work,
    start = engine.crank.angle;
  while (engine.crank.angle < start + 2 * Math.PI) {
    engine.run(0.01);
  }
  const at = (mark: number) =>
      pistonAt({ radius: size.stroke / 2, rod: size.rod }, (2 * Math.PI * mark) / indicatorMarks),
    drawn = engine.indicator.reduce(
      (sum, [front, back], k) =>
        sum + (front - back * (1 - size.rodTakes) - size.rodTakes) * 1e5 * area * (at(k + 1) - at(k)),
      0,
    ),
    { cutOff, grip, limit, pull, indicated, railPower } = engine.gauges;
  expect(drawn / (engine.cylinders[0].sums.work - from)).toBeCloseTo(1, 1);
  expect(cutOff[0]).toBeGreaterThan(0.6);
  expect(cutOff[0]).toBeLessThan(0.85);
  expect(grip).toBeCloseTo(pull / limit, 5);
  expect(indicated).toBeGreaterThan(railPower);
});

test('a boiler too full sends water into the cylinders, and the chimney throws it out', () => {
  const engine = createLocomotive({ ...usualLocoSetup, fineness: 1, step: 1.2e-4, level: 1.1 });
  engine.train.goes = true;
  engine.run(0.6);
  const { sums, boiler, cylinders, train } = engine,
    blown = cylinders.reduce((sum, { sums: { water } }) => sum + water, 0);
  expect(train.wet).toBeGreaterThan(0.01);
  expect(blown).toBeGreaterThan(0);
  expect(blown).toBeLessThan(boiler.sums.steam - sums.steam);
});

test('the track comes back to where it began', () => {
  let height = 0;
  for (let x = 0.5; x < locoHill.length; x++) {
    height += slopeAt(x);
    expect(heightAt(x + 0.5)).toBeCloseTo(height, 1);
  }
  expect(height).toBeCloseTo(0, 5);
});

const none = { steam: 0, water: 0 },
  hands = { damper: 1, blower: 0, injector: 0, whistle: 0 },
  boilerAt = (level: number) => createLocoBoiler({ bar: 12.6, level, bed: 45, fire: 1120 }),
  minutes = (boiler: ReturnType<typeof boilerAt>, count: number, blast: number, slope = 0, inject = 0) => {
    for (let k = 0; k < 6000 * count; k++) {
      boiler.run(0.01, { ...hands, injector: inject }, none, blast, slope);
    }
  };

test('blast makes the fire hotter, cold water takes pressure, and the safety valve keeps it below its limit', () => {
  const calm = boilerAt(0.6),
    blown = boilerAt(0.6),
    fed = boilerAt(0.6);
  minutes(calm, 0.5, 0);
  minutes(blown, 0.5, 60);
  minutes(fed, 0.5, 0, 0, 1);
  expect(blown.state.fire).toBeGreaterThan(calm.state.fire + 100);
  expect(blown.state.bar).toBeLessThan(locoBoiler.safety + 0.1);
  expect(blown.sums.steam).toBeGreaterThan(1);
  expect(fed.state.bar).toBeLessThan(calm.state.bar - 0.5);
  expect(fed.level()).toBeGreaterThan(calm.level());
});

test('the whistle takes a little of the steam', () => {
  const calm = boilerAt(0.6),
    called = boilerAt(0.6);
  for (let k = 0; k < 500; k++) {
    calm.run(0.01, hands, none, 0, 0);
    called.run(0.01, { ...hands, whistle: 1 }, none, 0, 0);
  }
  expect(calm.state.water - called.state.water).toBeGreaterThan(1);
  expect(calm.state.water - called.state.water).toBeLessThan(2);
  expect(called.state.bar).toBeLessThan(calm.state.bar);
});

test('low water leaves the firebox dry beyond the top, and the lead plug puts the fire out', () => {
  const up = boilerAt(0.2),
    down = boilerAt(0.2);
  minutes(up, 0.7, 30, 0.045);
  minutes(down, 0.7, 30, -0.045);
  expect(up.state.plug).toBe(false);
  expect(down.state.plug).toBe(true);
  expect(down.state.fire).toBeLessThan(600);
  expect(down.state.heat).toBeLessThan(0.1 * up.state.heat);
});
