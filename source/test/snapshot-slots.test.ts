import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

import { slotOfCode } from '../app/explorer-hotkeys';
import type { SlotSetup } from '../app/main-controller';
import { SnapshotSlots } from '../app/snapshot-slots';

const setup = (name: string) => ({ name, customCodeGrants: [] }) as unknown as SlotSetup;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function store() {
  const recalled: SlotSetup[] = [];
  return {
    recalled,
    slots: new SnapshotSlots(
      (s) => recalled.push(s),
      () => 0.4,
    ),
  };
}

test('slots are found by physical digit key, not by the character it types', () => {
  expect(slotOfCode('Digit1')).toBe(1);
  expect(slotOfCode('Digit9')).toBe(9);
  expect(slotOfCode('Digit0')).toBe(0);
  expect(['Numpad1', 'KeyB']).toSatisfy((codes: string[]) => codes.every((c) => slotOfCode(c) === null));
});

test('a repin keeps the new setup and accepts only its own still', async () => {
  const { recalled, slots } = store();
  let finishFirst!: (image: string) => void;
  let finishSecond!: (image: string) => void;
  slots.pin(
    1,
    setup('first'),
    new Promise((resolve) => {
      finishFirst = resolve;
    }),
  );
  const latest = setup('second');
  slots.pin(
    1,
    latest,
    new Promise((resolve) => {
      finishSecond = resolve;
    }),
  );
  slots.recallSlot(1);
  expect(recalled).toEqual([latest]);
  expect(slots.slots.value.get(1)?.still).toBeNull();
  finishSecond('second image');
  finishFirst('stale image');
  await Promise.resolve();
  expect(slots.slots.value.get(1)).toEqual({ setup: latest, still: 'second image' });
});

test('a tap recalls the pinned setup and a later pin overwrites it', () => {
  const { recalled, slots } = store();
  slots.pin(2, setup('a'), null);
  slots.pin(2, setup('b'), 'data:image/jpeg;base64,x');
  expect(slots.press(2)).toBe(true);
  vi.advanceTimersByTime(100);
  slots.release(2);
  expect(recalled).toEqual([setup('b')]);
  expect(slots.peeking.value).toBeNull();
});

test('a hold peeks until release and recalls nothing', () => {
  const { recalled, slots } = store();
  slots.pin(1, setup('a'), 'data:image/jpeg;base64,x');
  slots.press(1);
  vi.advanceTimersByTime(399);
  expect(slots.peeking.value).toBeNull();
  vi.advanceTimersByTime(1);
  expect(slots.peeking.value).toBe(1);
  slots.release(1);
  expect(slots.peeking.value).toBeNull();
  expect(recalled).toEqual([]);
});

test('an empty slot, a release without a press, and a cancelled press do nothing', () => {
  const { recalled, slots } = store();
  expect(slots.press(3)).toBe(false);
  slots.release(3);
  slots.pin(3, setup('a'), null);
  slots.release(3);
  slots.press(3);
  slots.cancel();
  vi.advanceTimersByTime(1000);
  slots.release(3);
  expect(slots.peeking.value).toBeNull();
  expect(recalled).toEqual([]);
});

test('a second digit pressed while one is down is ignored', () => {
  const { recalled, slots } = store();
  slots.pin(1, setup('a'), null);
  slots.pin(2, setup('b'), null);
  slots.press(1);
  expect(slots.press(2)).toBe(false);
  slots.release(2);
  slots.release(1);
  expect(recalled).toEqual([setup('a')]);
});
