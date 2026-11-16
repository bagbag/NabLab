import { expect, test } from 'vite-plus/test';

import { createPipelineCache } from '../runtime/pipeline-cache';

test('a build is shared by everyone asking for its key and is ready once it resolves', async () => {
  let builds = 0;
  const cache = createPipelineCache(async (key) => {
    builds++;
    return `${key}!`;
  }, 2);
  const [first, second] = [cache.get('a'), cache.get('a')];
  expect(cache.ready('a')).toBe(false);
  expect(await first).toBe('a!');
  expect(await second).toBe('a!');
  expect(cache.ready('a')).toBe(true);
  expect(builds).toBe(1);
});

test('a failed build leaves nothing behind, so the next ask builds again', async () => {
  let fail = true;
  const cache = createPipelineCache(async () => {
    if (fail) {
      throw Error('refused');
    }
    return 1;
  }, 2);
  await expect(cache.get('a')).rejects.toThrow('refused');
  expect(cache.ready('a')).toBe(false);
  expect(cache.size).toBe(0);
  fail = false;
  expect(await cache.get('a')).toBe(1);
  expect(cache.ready('a')).toBe(true);
});

test('the newest builds are kept, and asking again refreshes a key', async () => {
  const cache = createPipelineCache(async (key) => key, 2);
  await cache.get('a');
  await cache.get('b');
  await cache.get('a');
  await cache.get('c');
  expect([cache.ready('a'), cache.ready('b'), cache.ready('c')]).toEqual([true, false, true]);
});

test('peek returns a finished build and counts as a use, so the program being drawn is never the one dropped', async () => {
  const cache = createPipelineCache(async (key) => `${key}!`, 2);
  const pending = cache.get('a');
  expect(cache.peek('a')).toBeUndefined();
  await pending;
  await cache.get('b');
  expect(cache.peek('a')).toBe('a!');
  await cache.get('c');
  expect([cache.ready('a'), cache.ready('b'), cache.ready('c')]).toEqual([true, false, true]);
});
