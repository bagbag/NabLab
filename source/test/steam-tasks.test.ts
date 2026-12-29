import { expect, test } from 'vite-plus/test';

import { malletHill } from '../model/mallet';
import {
  steamAdvice,
  steamNames,
  steamReading,
  steamTask,
  steamTasks,
  type SteamName,
} from '../model/steam-scene';

const reading = (values: Partial<Record<SteamName, number>>) =>
  steamReading(steamNames.map((name) => ({ wagons_least: 10, ...values })[name] ?? 0));
const score = (task: number, values: Partial<Record<SteamName, number>>) =>
  steamTask(task, reading(values))!.score;

test('over the top counts with all its wagons and no fewer on the way', () => {
  expect(steamTask(0, reading({}))).toBeUndefined();
  expect(score(1, { time: 60 })).toBeUndefined();
  expect(score(1, { top_time: 118 })).toBe(118);
  expect(score(1, { top_time: 90, wagons_least: steamTasks.hill.wagons - 1 })).toBeUndefined();
});

test('coal counts within its time', () => {
  expect(score(2, { time: 60, burnt: 9 })).toBeUndefined();
  expect(score(2, { time: 300, top_time: steamTasks.coal.within - 5, top_burnt: 52 })).toBe(52);
  expect(score(2, { time: 300, top_time: steamTasks.coal.within + 5, top_burnt: 40 })).toBeUndefined();
});

test('the start on the slope counts by its time, and not once it has rolled back', () => {
  expect(score(3, { gone: 12 })).toBeUndefined();
  expect(score(3, { top_time: 21 })).toBe(21);
  expect(score(3, { top_time: 21, rolled_back: steamTasks.slope.back + 1 })).toBeUndefined();
});

test('the stop counts by its distance from the mark, short or past, once it has stood', () => {
  expect(score(4, { gone: malletHill.length - 4 })).toBeUndefined();
  expect(score(4, { stood: malletHill.length - 2.5 })).toBeCloseTo(2.5);
  expect(score(4, { stood: malletHill.length + 7 })).toBeCloseTo(7);
});

test('it says why it stands on the slope, once boost has had its time', () => {
  const says = (values: Partial<Record<SteamName, number>>) =>
    steamAdvice(reading({ water: 4, bed: 230, bar: 15, boost: 1, rear_push: 200, ...values }));
  expect(says({ stuck: 5, asks: 445 })).toContain('fewer wagons');
  expect(says({ stuck: 5, asks: 384 })).toContain('cranks');
  expect(says({ stuck: 1, asks: 445 })).toBeUndefined();
  expect(says({ stuck: 5, asks: 384, front_push: 230 })).toBeUndefined();
});
