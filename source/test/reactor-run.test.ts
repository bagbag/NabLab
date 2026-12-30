import { expect, test } from 'vite-plus/test';

import { createReactorRun, type ReactorRun } from '../model/reactor-run';
import { reactorState, rodAssemblies, stateFloats } from '../model/reactor-state';

const goOn = (run: ReactorRun, seconds: number) => {
  run.advance(seconds);
  while (run.owed > 1 / 30) {
    run.advance(0);
  }
};

test('the clock loses no time, falls back when a rod moves or an alarm comes, and water in time saves the core', () => {
  const run = createReactorRun('cooling'),
    go = (seconds: number) => goOn(run, seconds),
    plant = () => reactorState(run.moment.block).plant;
  // A page that hung for two seconds.
  run.advance(2);
  expect(run.owed).toBeGreaterThan(0);
  go(0);
  expect(run.core.time + run.owed).toBeCloseTo(2, 6);

  run.order({ pace: 60 });
  go(0.5);
  const before = run.core.time;
  expect(before).toBeGreaterThan(20);
  run.order({ drop: true, pumps: false, water: false });
  expect(run.moment.pace).toBe(1);
  // While the rods still fall a lapse has to wait.
  run.order({ pace: 300 });
  go(1);
  expect(run.moment.pace).toBe(1);
  expect(run.core.time - before).toBeLessThan(1.1);
  // Ten times as fast it may go on with them.
  const falling = run.core.time;
  run.order({ pace: 10 });
  go(0.1);
  expect(run.moment.pace).toBe(10);
  expect(run.core.time - falling).toBeCloseTo(1, 1);
  run.order({ pace: 1 });

  go(3);
  run.order({ pace: 3600 });
  go(3);
  expect(run.moment.alarms).toEqual(['steam generators dry']);
  expect(run.moment.pace).toBe(1);
  expect(plant()('boilers')).toBeLessThan(0.01);
  run.order({ pace: 3600 });
  go(4);
  expect(run.moment.alarms).toEqual(['steam generators dry', 'fuel bare']);
  expect(run.moment.damaged).toBe(0);
  run.order({ water: true });
  run.order({ pace: 300 });
  go(4);
  expect(run.moment.game.state).toBe('won');
  expect(run.moment.game.score).toBeGreaterThan(200);
});

test('a block holds the settled core: mean power and xenon 1, rods where they stand', () => {
  const run = createReactorRun('pumps'),
    { block, balance } = run.moment,
    { boxes, rods, plant } = reactorState(block),
    mean = (values: Float32Array) => values.reduce((sum, one) => sum + one, 0) / values.length;
  expect(block).toHaveLength(stateFloats);
  expect(mean(boxes.power)).toBeCloseTo(1, 1);
  expect(mean(boxes.xenon)).toBeCloseTo(1, 2);
  expect(rods).toHaveLength(rodAssemblies.length);
  expect(Math.min(...rods)).toBeCloseTo(1 - 2.5 * 0.0596, 3);
  expect(plant('covered')).toBe(1);
  expect(balance.all).toBeCloseTo(0, 1);
});

test('water that comes too late cools the core, but its cladding has failed for good', () => {
  const run = createReactorRun('cooling');
  run.order({ drop: true, pumps: false, water: false });
  goOn(run, 4);
  for (let n = 0; n < 20 && !run.moment.damaged; n++) {
    run.order({ pace: 3600 });
    goOn(run, 0.5);
  }
  const { alarms, game, damaged, hottest } = run.moment;
  expect(alarms).toEqual(['steam generators dry', 'fuel bare', 'cladding fails']);
  expect(game.state).toBe('lost');
  // Minutes after the shutdown.
  expect(run.core.time / 60).toBeGreaterThan(240);
  expect(run.core.time / 60).toBeLessThan(330);
  expect(hottest).toBeGreaterThan(1100);
  run.order({ water: true });
  run.order({ pace: 3600 });
  goOn(run, 1.5);
  expect(run.moment.hottest).toBeLessThan(400);
  expect(run.moment.damaged).toBeGreaterThanOrEqual(damaged);
});
