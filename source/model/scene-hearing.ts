import type { Blast } from './blast-sound';
import type { Boom } from './boom-sound';
import type { Rubble } from './rubble-sound';
import type { ThunderPlaces } from './thunder-scene';

export type ThunderRecipe = Readonly<{ kind: 'thunder'; places: ThunderPlaces }>;
export type RubbleRecipe = Readonly<{ kind: 'rubble'; rubble: Rubble }>;
export type BlastRecipe = Readonly<{ kind: 'blast'; blast: Blast }>;
/** What a sound is worked out from. Another kind adds its recipe here and its making to `app/sound-worker.ts`. */
export type SoundRecipe = ThunderRecipe | BlastRecipe | RubbleRecipe | Readonly<{ kind: 'boom'; boom: Boom }>;

/**
 * A sound of a scene. `at` is when it starts, in scene seconds since the Restart, and may lie ahead. Both it and `of` stay
 * the same objects from frame to frame; one `of` in two of them is worked out once.
 */
export type SceneSounding<Of extends SoundRecipe = SoundRecipe> = Readonly<{ at: number; of: Of }>;

/** What a shown scene sounds like: any number of sounds, each on its own time, that add up. */
export type SceneHearing = Readonly<{
  /** Scene seconds since the Restart, as shown. */
  now: number;
  sounds: readonly SceneSounding[];
  /** What it happens in: a quiet night outdoors. */
  around?: 'night';
}>;
