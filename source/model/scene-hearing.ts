import type { ThunderPlaces } from './thunder-scene';

/** What a sound is worked out from. Another kind adds its recipe here and its making to `app/sound-worker.ts`. */
export type SoundRecipe = Readonly<{ kind: 'thunder'; places: ThunderPlaces }>;

/**
 * A sound of a scene. `at` is when it starts, in scene seconds since the Restart, and may lie ahead. Both it and `of` stay
 * the same objects from frame to frame; one `of` in two of them is worked out once.
 */
export type SceneSounding = Readonly<{ at: number; of: SoundRecipe }>;

/** What a shown scene sounds like: any number of sounds, each on its own time, that add up. */
export type SceneHearing = Readonly<{
  /** Scene seconds since the Restart, as shown. */
  now: number;
  sounds: readonly SceneSounding[];
  /** What it happens in: a quiet night outdoors. */
  around?: 'night';
}>;
