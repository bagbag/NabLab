import type { motionSettingBounds } from '../field.ts';

export type MotionKey = (typeof motionSettingBounds)[number][0] | 'bz';
export type ObjectRole =
  /** A source's strength or mass, a group's gain, or the amplitude of the emitters inside. */
  | 'strength'
  | 'frequency'
  /** How fast emitters run ahead of each other, which steers their beam. */
  | 'phaseRate'
  | 'size'
  /** World units per second down the picture, negative up it. */
  | 'fall'
  /** Degrees. */
  | 'rotation'
  | 'softness'
  /** The open slits of a wall with a row of them. */
  | 'slits'
  /** The radius of a fibre's bend. */
  | 'bend'
  /** How fast an orbital or a complex plane wave evolves. */
  | 'rate'
  | 'tilt'
  | 'turn'
  /** A planet's share of its Sun's mass; every body gets the start that belongs to it. */
  | 'planetRatio'
  /** How fast a flyby's planet goes; it sees the probe come the same way at any speed. */
  | 'flybySpeed'
  /** How far from its planet a loose moon starts, and the planet's mass; the moon starts whole on a round orbit. */
  | 'moonDistance'
  | 'moonPlanet'
  | `motion.${MotionKey}`;
export type GridRole = `@grid.params.${string}` | `@input:${string}.mapping.${string}`;
/** A tunnel's wind: its inflow, and the lattice speed with it, so the solver keeps its steps a second. */
export type WindRole = '@grid.wind';
export type ViewRole =
  /** Where the threshold lies in the view's range, 0 to 1. */
  | '@view.threshold'
  | '@look.contours.levels.count'
  | '@look.ribbons.count'
  | '@look.trails.seconds'
  | '@look.caustics.depth'
  | '@look.caustics.strength'
  | '@look.brightness'
  /** What the Schlieren drawing holds into the light, its turn in degrees, and the light a knife cuts. */
  | '@look.schlieren.filter'
  | '@look.schlieren.angle'
  | '@look.schlieren.cut';

type SettingIs = Readonly<{ role: GridRole; value: number }>;
/** The card offers it only while this setting has this value, or each of several has its own. */
export type SceneWhen = SettingIs | readonly SettingIs[];

/** One slider of the scene card. It shows its value with a unit, or a word at each end and the value small beside the label. */
export type SceneSlider = Readonly<{
  label: string;
  /** The track, in the role's own units; a value outside it widens the track. */
  range?: readonly [number, number];
  scale?: 'log';
  unit?: string;
  /** Its value is the seconds of one swing: the frequency stands behind it. */
  swing?: true;
  /** Shown value per role unit. */
  times?: number;
  ends?: readonly [string, string];
  /** What a value is called from each number on, in place of the number. */
  words?: readonly (readonly [from: number, name: string])[];
  /** A value on the track where something changes. */
  mark?: Readonly<{ at: number; label: string }>;
  /** Its value means nothing to anyone, so only the words show. */
  wordsOnly?: true;
  /** The scene plays out once, so releasing the slider starts it again. */
  replay?: true;
  when?: SceneWhen;
  /** Which of several things it sets, as a list in its row. */
  kinds?: Readonly<{ label: string; role: GridRole; options: readonly SceneChoiceValue[] }>;
}> &
  (
    | Readonly<{ role: GridRole | WindRole | ViewRole; of?: never }>
    /** An object, a wave front (all its emitters move together), or several objects. */
    | Readonly<{ role: ObjectRole; of: string | readonly string[] }>
  );
export type SceneSwitch = Readonly<{
  label: string;
  replay?: true;
  /** It only shakes the picture, so there is no switch where the system asks for reduced motion. */
  shakes?: true;
  /** The hint while it is on, in place of the scene's. */
  tryThis?: string;
  when?: SceneWhen;
}> &
  (
    | Readonly<{ of: string | readonly string[]; reverse?: never; role?: never }>
    /** On turns the emitter's signal upside down. */
    | Readonly<{ reverse: string; of?: never; role?: never }>
    /** A grid setting that is 0 or 1. */
    | Readonly<{ role: GridRole; of?: never; reverse?: never }>
  );
type SceneChoiceValue = Readonly<{
  label: string;
  value: number;
  /** Other settings of the grid that picking it sets. */
  sets?: Readonly<Record<GridRole, number>>;
  /** The hint while it is picked, in place of the scene's. */
  tryThis?: string;
  /** The hint in its place once the scene's start button has nothing left to do: what to do now. */
  underWay?: string;
}>;
/** One of several sets of starting values of the same scene: which of the choice's things are on, and settings of the grid. */
export type SceneStart = Readonly<{
  label: string;
  on: readonly string[];
  sets: Readonly<Record<GridRole, number>>;
  /** The hint until something is changed, in place of the scene's. */
  tryThis?: string;
}>;
/** Objects that take each other's place: picking one switches it on and the others off. */
export type SceneChoice = Readonly<{
  label: string;
  replay?: true;
  /** A list that opens, where the options are too many for a row or two of buttons, or only where the card is too tall. */
  list?: true | 'tight';
  when?: SceneWhen;
  /** While something else that its options set was changed by hand, none of them is picked, and this is the hint. */
  apart?: readonly Readonly<{ when: SceneWhen; tryThis: string }>[];
}> &
  (
    | Readonly<{ options: readonly Readonly<{ label: string; of: string }>[]; role?: never; among?: never }>
    /** Starting values; `among` names every thing that any of them switches. */
    | Readonly<{ among: readonly string[]; options: readonly SceneStart[]; role?: never }>
    /** Values of one setting of the grid or the view. */
    | Readonly<{ role: GridRole | ViewRole; options: readonly SceneChoiceValue[]; among?: never }>
  );
/** The event of a scene that waits (`waits` of its grid): the scene from time 0, and off it goes. */
export const startEvent = 'start';
/**
 * Buttons that make something happen in the running scene, now and again with every press. A press changes no setting
 * and leaves no Undo step; the grid of the scene gets the event's name (`trigger` of its adapter).
 * A single button needs no `label`: it stands above the sliders. With `startEvent` the scene waits for it, and a press
 * starts it anew.
 */
export type SceneEvents = Readonly<{
  label?: string;
  when?: SceneChoice['when'];
  buttons: readonly Readonly<{ label: string; event: string }>[];
}>;
/** What a newcomer plays with on a scene's card, the most visible effect first. Catalogue data, not saved in recipes. */
export type ScenePlay = Readonly<{
  sliders: readonly SceneSlider[];
  choices?: readonly SceneChoice[];
  switches?: readonly SceneSwitch[];
  events?: readonly SceneEvents[];
  /** The card offers to drop something in, under this text where it is not a drop. */
  drop?: true | string;
  /** A button with these words puts a stirred bowl's drops back and counts its turns from there. */
  drops?: string;
  /** A button with these words takes a bridge's steel away and leaves its road. */
  clear?: string;
  /** A button with these words starts the scene again from time 0, its edits kept. */
  again?: string;
  /** A button with these words lays new food into a stove's pans, as hot as they are. */
  food?: string;
}>;

type Of = string | readonly string[];
type Range = readonly [number, number];
/** The sliders many scenes share. */
export const waves = (of: Of, range: Range = [1.5, 6]): SceneSlider => ({
  label: 'Waves',
  role: 'frequency',
  of,
  range,
  scale: 'log',
  ends: ['long', 'short'],
});
export const lightColour = (of: Of, range: Range): SceneSlider => ({
  label: 'Colour of light',
  role: 'frequency',
  of,
  range,
  ends: ['red', 'blue'],
});
export const level = (label = 'Level'): SceneSlider => ({
  label,
  role: '@view.threshold',
  ends: ['low', 'high'],
});
export const lines = (range: Range = [2, 20]): SceneSlider => ({
  label: 'Lines',
  role: '@look.contours.levels.count',
  range,
  ends: ['few', 'many'],
});
export const ribbons = (range: Range = [100, 3000]): SceneSlider => ({
  label: 'Ribbons',
  role: '@look.ribbons.count',
  range,
  ends: ['few', 'many'],
});
export const trails = (range: Range = [0.25, 15]): SceneSlider => ({
  label: 'Trails',
  role: '@look.trails.seconds',
  range,
  unit: 's',
});
