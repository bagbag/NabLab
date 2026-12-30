// The big engine's two tasks, fed with what the bench would: an even idle counts, and the load is the wheel's alone.
import { expect, test } from 'vite-plus/test';

import { petrolSettings, type PetrolSettings } from '../model/petrol-run';
import { createPetrolTask, petrolGoals } from '../model/petrol-tasks';

const idling: PetrolSettings = { ...petrolSettings, machine: 'big', idleOwn: true, load: 0, flywheel: 100 };
const run = (task: ReturnType<typeof createPetrolTask>, seconds: number, rpm: number, settings = idling) => {
  for (let k = 0; k < 10 * seconds; k++) {
    task.tick(0.1, 'running', rpm, settings);
  }
};

test('the slowest idle is read only from an even idle set by hand', () => {
  const task = createPetrolTask(4);
  run(task, 30, 120, { ...idling, idleOwn: false });
  for (let k = 0; k < 300; k++) {
    // Running down all the time.
    task.tick(0.1, 'running', 190 * Math.exp(-k / 300), idling);
  }
  expect(task.state.score).toBeUndefined();
  run(task, 30, 110);
  expect(task.state.score).toBe(110);
});

test('the load counts for the wheel only if it is carried with hands off', () => {
  const { flywheel } = petrolGoals,
    task = createPetrolTask(5);
  run(task, flywheel.settles + 1, 140);
  expect(task.load).toBe(flywheel.load);
  run(task, 1, 120, { ...idling, throttle: 0.5 });
  expect(task.load).toBe(0);
  run(task, flywheel.settles + 1, 140);
  task.stopped('stalled');
  expect(task.state.score).toBeUndefined();
  run(task, flywheel.settles + flywheel.lasts + flywheel.recovers + 1, 140);
  expect(task.state.score).toBe(100);
});
