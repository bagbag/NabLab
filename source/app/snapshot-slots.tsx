import { signal } from '@preact/signals';

import type { SlotSetup } from './main-controller';

import './snapshot-slots.css';

/** A pinned setup and the still the peek shows; the still is null when the canvas could not be read. */
export type Slot = Readonly<{ setup: SlotSetup; still: string | null }>;

/**
 * Snapshot slots 1-9 (fx-yimly): Shift+digit pins, a tap on the digit recalls, a hold (past the fast-forward
 * hold time) peeks at the slot's still until release. Held in memory for the browser session; browser settings
 * are not part of a slot. Slot 0 is the back slot (fx-d18eq): the controller pins the setup each scene change
 * leaves, including a recall of 0 itself, so 0 toggles; the player cannot pin it.
 */
export class SnapshotSlots {
  readonly slots = signal<ReadonlyMap<number, Slot>>(new Map());
  /** The slot whose still shows over the canvas now. */
  readonly peeking = signal<number | null>(null);
  private held: { slot: number; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor(
    private readonly recall: (setup: SlotSetup) => void,
    private readonly holdSeconds: () => number,
  ) {}

  pin(slot: number, setup: SlotSetup, still: string | null) {
    this.slots.value = new Map(this.slots.value).set(slot, { setup, still });
  }

  /** Digit down. False when the slot is empty or another digit is already down. */
  press(slot: number): boolean {
    if (this.held || !this.slots.value.has(slot)) {
      return false;
    }
    const timer = setTimeout(() => {
      this.peeking.value = slot;
    }, this.holdSeconds() * 1000);
    this.held = { slot, timer };
    return true;
  }

  /** Digit up: a tap recalls, the end of a hold only hides the peek. A release with no press does nothing. */
  release(slot: number) {
    if (this.held?.slot !== slot) {
      return;
    }
    const wasPeeking = this.peeking.value === slot;
    this.cancel();
    const found = this.slots.value.get(slot);
    if (!wasPeeking && found) {
      this.recall(found.setup);
    }
  }

  /** Focus left the window: the key-up may never come, so drop the press without recalling. */
  cancel() {
    if (this.held) {
      clearTimeout(this.held.timer);
    }
    this.held = null;
    this.peeking.value = null;
  }
}

/** Numbered thumbnails of the pinned slots, under the title card. */
export function SlotStrip({ store }: { store: SnapshotSlots }) {
  const pinned = [...store.slots.value].toSorted(([a], [b]) => a - b);
  if (!pinned.length) {
    return null;
  }
  return (
    <ol class='snapshot-strip' aria-label='Snapshot slots'>
      {pinned.map(([slot, { still }]) => (
        <li key={slot} class='snapshot-slot' data-peeking={store.peeking.value === slot || undefined}>
          {still && <img src={still} alt='' />}
          <span>{slot}</span>
        </li>
      ))}
    </ol>
  );
}

/** The held slot's still at half opacity over the canvas it sits in; the setup is untouched. */
export function SlotPeek({ store }: { store: SnapshotSlots }) {
  const peeking = store.peeking.value;
  const still = peeking === null ? null : store.slots.value.get(peeking)?.still;
  return still ? <img class='snapshot-peek' src={still} alt={`Slot ${peeking} peek`} /> : null;
}
