import type { Blast } from './blast-sound';
import type { Boom } from './boom-sound';
import type { BridgeMoment } from './bridge-sound';
import type { Crack } from './fire-sound';
import type { GlassSound } from './glass-sound';
import type { Knock } from './knock-sound';
import type { Chuff } from './loco-sound';
import type { MicrophonePlace, Room } from './microphone';
import type { PetrolNoise } from './petrol-sound';
import type { Rubble } from './rubble-sound';
import type { Steady, SteadyRecipe } from './steady-sound';
import type { StringLoan } from './string-play';
import type { ThunderPlaces } from './thunder-scene';
import type { Tone } from './tone-sound';
import type { WaterMoment } from './water-sound';
import type { WineSound } from './wine-sound';

export type ThunderRecipe = Readonly<{ kind: 'thunder'; places: ThunderPlaces }>;
/**
 * What a street sounds like, in a town or in the country: its charges, and what breaks and lands. Without a place it is
 * heard from the middle in front, `cityListener` off.
 */
export type StreetRecipe = Readonly<{
  kind: 'charge' | 'rubble';
  of: Blast | Rubble;
  town: boolean;
  from?: MicrophonePlace;
}>;
export type BlastRecipe = Readonly<{ kind: 'blast'; blast: Blast }>;
/** What a sound is worked out from. Another kind adds its recipe here and its making to `app/sound-worker.ts`. */
export type SoundRecipe =
  | ThunderRecipe
  | BlastRecipe
  | StreetRecipe
  | Readonly<{ kind: 'boom'; boom: Boom }>
  | Readonly<{ kind: 'bridge'; of: BridgeMoment }>
  | Readonly<{ kind: 'glass'; of: GlassSound }>
  | Readonly<{ kind: 'water'; of: WaterMoment }>
  | Readonly<{ kind: 'wine'; of: WineSound }>
  | Readonly<{ kind: 'chuff'; of: Chuff }>
  | SteadyRecipe
  | Readonly<{ kind: 'knock'; of: Knock }>
  | Readonly<{ kind: 'crack'; of: Crack }>
  /** A shock tube on a bench: a blast without what throws it back outdoors. */
  | Readonly<{ kind: 'tube'; blast: Blast }>;

/**
 * A sound of a scene. `at` is when it starts, in scene seconds since the Restart, and may lie ahead. Both it and `of` stay
 * the same objects from frame to frame; one `of` in two of them is worked out once. A sound that is heard from another place
 * while it runs gets another `of` and keeps `same`: it goes on as it was until that is worked out.
 */
export type SceneSounding<Of extends SoundRecipe = SoundRecipe> = Readonly<{
  at: number;
  of: Of;
  same?: object;
  /** How loud it is played, 1 as it is made. It does not change while it runs. */
  gain?: number;
}>;

/** What a shown scene sounds like: any number of sounds, each on its own time, that add up. */
export type SceneHearing = Readonly<{
  /** Scene seconds since the Restart, as shown. */
  now: number;
  sounds: readonly SceneSounding[];
  /** What goes on as long as the scene runs, louder and softer with what happens. Each keeps its place in the list. */
  steady?: readonly (Steady | Tone)[];
  /** Strings under a hand, which swing beside the sound while they are heard (`app/strings-voice.ts`). */
  strings?: StringLoan;
  /** A petrol engine, whose sound is made beside the page (`app/petrol-voice.ts`). */
  engine?: PetrolNoise;
  /** What it happens in: a quiet night outdoors. */
  around?: 'night';
  /** The room that all of it is heard in. */
  room?: Room;
}>;
