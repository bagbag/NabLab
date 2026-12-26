import { computed, signal } from '@preact/signals';

import type { RecipeSnapshot } from './main-controller';

import './snapshot-slots.css';

/** A pinned setup and the still the peek shows; the still is null when the canvas could not be read. */
export type Slot = Readonly<{ setup: RecipeSnapshot; still: string | null }>;

/**
 * Snapshot slots 1-9 (fx-yimly): Shift+digit pins, a tap on the digit recalls, a hold (past the fast-forward
 * hold time) peeks at the slot's still until release. Held in memory for the browser session; browser settings
 * are not part of a slot. Slot 0 is the back slot (fx-d18eq): the controller pins the setup each scene change
 * leaves, including a recall of 0 itself, so 0 toggles; the player cannot pin it.
 */
export class SnapshotSlots {
  readonly slots = signal<ReadonlyMap<number, Slot>>(new Map());
  /** The slot whose still shows over the canvas now. */
  private readonly keyPeek = signal<number | null>(null);
  private readonly pointerPeek = signal<number | null>(null);
  readonly peeking = computed(() => this.keyPeek.value ?? this.pointerPeek.value);
  private held: { slot: number; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor(
    private readonly recall: (setup: RecipeSnapshot) => void,
    private readonly holdSeconds: () => number,
  ) {}

  pin(slot: number, setup: RecipeSnapshot, still: string | null | Promise<string | null>) {
    const pinned = { setup, still: typeof still === 'string' ? still : null };
    this.slots.value = new Map(this.slots.value).set(slot, pinned);
    if (still && typeof still !== 'string') {
      void still.then(
        (image) => {
          if (image && this.slots.value.get(slot) === pinned) {
            this.slots.value = new Map(this.slots.value).set(slot, { setup, still: image });
          }
        },
        () => undefined,
      );
    }
  }

  /** Digit down. False when the slot is empty or another digit is already down. */
  press(slot: number): boolean {
    if (this.held || !this.slots.value.has(slot)) {
      return false;
    }
    const timer = setTimeout(() => {
      this.keyPeek.value = slot;
    }, this.holdSeconds() * 1000);
    this.held = { slot, timer };
    return true;
  }

  /** Digit up: a tap recalls, the end of a hold only hides the peek. A release with no press does nothing. */
  release(slot: number) {
    if (this.held?.slot !== slot) {
      return;
    }
    const wasPeeking = this.keyPeek.value === slot;
    this.cancel();
    if (!wasPeeking) {
      this.recallSlot(slot);
    }
  }

  /** Focus left the window: the key-up may never come, so drop the press without recalling. */
  cancel() {
    if (this.held) {
      clearTimeout(this.held.timer);
    }
    this.held = null;
    this.keyPeek.value = null;
    this.pointerPeek.value = null;
  }

  hover(slot: number | null) {
    this.pointerPeek.value = slot;
  }

  recallSlot(slot: number) {
    const found = this.slots.value.get(slot);
    if (found) {
      this.cancel();
      this.recall(found.setup);
    }
  }
}

/** Slots 0 to 9 in the scene browser; slot 0 appears once a scene change left a setup there. */
export function SlotStrip({ store }: { store: SnapshotSlots }) {
  const slots = store.slots.value;
  const keys = slots.has(0) ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] : [1, 2, 3, 4, 5, 6, 7, 8, 9];
  return (
    <ol class='main-controls snapshot-strip' aria-label='Snapshot slots'>
      {keys.map((slot) => {
        const saved = slots.get(slot);
        const name = slot === 0 ? 'Last scene' : `Slot ${slot}`;
        return (
          <li key={slot}>
            <button
              type='button'
              class={saved ? 'snapshot-button snapshot-slot' : 'snapshot-button'}
              aria-label={name}
              disabled={!saved}
              title={saved ? `Recall ${name.toLowerCase()}` : `Shift+${slot} to pin`}
              data-peeking={store.peeking.value === slot || undefined}
              onPointerEnter={() => saved && store.hover(slot)}
              onPointerLeave={() => store.hover(null)}
              onClick={() => store.recallSlot(slot)}
            >
              {saved?.still && <img src={saved.still} alt='' />}
              <span>{slot}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** The held slot's still at half opacity over the canvas it sits in; the setup is untouched. */
export function SlotPeek({ store }: { store: SnapshotSlots }) {
  const peeking = store.peeking.value;
  const still = peeking === null ? null : store.slots.value.get(peeking)?.still;
  return still ? <img class='snapshot-peek' src={still} alt={`Slot ${peeking} peek`} /> : null;
}
