/**
 * A microphone that is dragged through a street: where it stands, and what a room lets it hear. In front of the street it
 * stands on the ground before it, drawn below the street, the lower the farther away. Over a building it hangs in the room there.
 */
import { manyEchoes } from './blast-sound';
import { cityView, soilDepth, streetWidth, type CityKind } from './city-block';
import type { FieldObjectDefinition, GridFieldObject } from './field-document';
import { cityListener } from './rubble-sound';
import { scalarObjectDefaults } from './scalar-document';
import { draws, fft } from './sound-tools';
import { headRadius, soundSpeed } from './surroundings';

/** In metres: to the right of the middle of the street, up from it, and before it. */
export type MicrophonePlace = Readonly<{ x: number; y: number; away: number }>;

/** What a microphone in front can stand off. */
const reach = [8, 250] as const;
/**
 * A city's street as the microphone sees it: the metres of soil under it, and the metres of ground below it over which
 * the places in front are spread, all that is drawn there, and as many in the picture for a longer street.
 */
function streetShape(params: Readonly<Record<string, number>>) {
  const soil = params.ground ? soilDepth : 0;
  return { soil, strip: ((cityView.ground + soil - 0.3) * streetWidth(params)) / cityView.width };
}
/** Metres in front of the street of one drawn so far above its line, or 0 for one in the picture. */
const awayAt = (up: number, strip: number) =>
  up < 0 ? reach[0] * (reach[1] / reach[0]) ** Math.min(1, -up / strip) : 0;
/** How far under the street's line the one is drawn that hears it as it always was heard, `away` from it. */
export const microphoneHome = (strip: number, away: number = cityListener) =>
  (strip * Math.log(away / reach[0])) / Math.log(reach[1] / reach[0]);

/**
 * Where it stands that is drawn `x` to the right and `up` of the street's middle, or nothing for the place where it starts,
 * which is `start`.
 */
export function microphonePlace(
  x: number,
  up: number,
  strip: number,
  start: Pick<MicrophonePlace, 'x' | 'away'> = { x: 0, away: cityListener },
): MicrophonePlace | undefined {
  const away = awayAt(up, strip);
  return Math.abs(x - start.x) < 1 && Math.abs(up + microphoneHome(strip, start.away)) < 0.12 * strip
    ? undefined
    : // One in the street hangs a little before it, and in a room as far behind its front.
      { x, y: away ? 2 : Math.max(0, up), away: away || 4 };
}

/** What the front of a room is made of. */
export const fronts = ['glass', 'panel', 'wall'] as const;
/**
 * What lies between a microphone in a room and the street: the shares of the room's front that each still covers and
 * that is open, together 1, and how much of a room it still is, 0 for the open air.
 */
export type Room = Readonly<
  Record<(typeof fronts)[number] | 'open' | 'room', number> & {
    /** Of what comes in, the amplitude that is heard straight, if it is another than most rooms' (app/scene-ear.ts). */
    straight?: number;
  }
>;
export const frontOf = (kind: CityKind): (typeof fronts)[number] =>
  kind === 'glass' || kind === 'panel' ? kind : 'wall';

/**
 * Decibels that are lost through it, of which half are heard as of every other difference (blast-sound.ts), by octaves from 31 Hz up: a 6 mm pane, a 25 mm plaster panel and 150 mm of concrete.
 * Noise and Vibration Control Technical Guide (US Department of Defense, UFC, 14 May 2026), pages 119, 116 and 114. Its
 * table C-29 has 8 to 16 dB for windows open over 5% of a front, which is what their share gives here.
 */
export const lost: Readonly<Record<(typeof fronts)[number], readonly number[]>> = {
  glass: [7, 14, 20, 25, 27, 28, 28, 31, 34],
  panel: [14, 20, 26, 28, 28, 29, 34, 38, 42],
  wall: [32, 36, 36, 38, 44, 48, 52, 56, 60],
};

/** The answer of such a front to a click, without a sound ahead of it. */
export function throughFront(of: (typeof fronts)[number], rate: number): Float32Array<ArrayBuffer> {
  const size = 2048,
    re = new Float64Array(size),
    im = new Float64Array(size),
    losses = lost[of];
  // The logarithm of the strength; folding its transform on to the later half makes all of it come as early as it can.
  for (let i = 0; i < size; i++) {
    const f = (Math.min(i, size - i) * rate) / size,
      octave = Math.max(0, Math.min(losses.length - 1, Math.log2(Math.max(f, 1) / 31.25))),
      low = Math.min(losses.length - 2, Math.floor(octave));
    re[i] = (-Math.LN10 / 40) * (losses[low] + (octave - low) * (losses[low + 1] - losses[low]));
  }
  fft(re, im, 1);
  for (let i = 0; i < size; i++) {
    const share = i === 0 || i === size / 2 ? 1 : i < size / 2 ? 2 : 0;
    re[i] *= share / size;
    im[i] = 0;
  }
  fft(re, im, -1);
  for (let i = 0; i < size; i++) {
    const strength = Math.exp(re[i]),
      turn = im[i];
    re[i] = strength * Math.cos(turn);
    im[i] = strength * Math.sin(turn);
  }
  fft(re, im, 1);
  return Float32Array.from(re.subarray(0, size / 2), (v) => v / size);
}

/** What walls, carpet and furniture of a small room send back, at both ears; as loud as what comes in, at every pitch. It comes
 * from all around, so low tones are alike at both ears and high ones are not: sin(kd)/(kd) for ears d apart. */
export function dryRoom(rate: number): readonly Float32Array<ArrayBuffer>[] {
  const size = 2 ** Math.ceil(Math.log2(0.6 * rate)),
    chance = draws(8);
  const [same, other] = [0, 1].map(() => manyEchoes(size, rate, Math.round(0.5 * rate), chance));
  return [1, -1].map((side) => {
    const [re, im] = (['re', 'im'] as const).map((part) =>
      same[part].map((value, i) => {
        const turn = (4 * Math.PI * headRadius * Math.min(i, size - i) * rate) / size / soundSpeed,
          alike = turn ? Math.sin(turn) / turn : 1;
        return Math.sqrt((1 + alike) / 2) * value + side * Math.sqrt((1 - alike) / 2) * other[part][i];
      }),
    );
    fft(re, im, 1);
    return Float32Array.from(re, (v, i) => (v / size) * Math.min(1, (size - i) / (0.05 * rate)));
  });
}

type Frame = Readonly<{ x: number; y: number; size: number }>;
type CityGrid = Readonly<{ frame: Frame; grid: Pick<GridFieldObject['grid'], 'params'> }>;
/** Metres up from the line 2 m over the bottom of a grid at `frame` that `y` of the world is: the street, or the rock under its soil. */
const upAt = (y: number, frame: Frame) =>
  ((frame.y - y) * cityView.width) / frame.size + cityView.height / 2 - cityView.ground;
/** The y of the world that is so many metres over a city's street. */
const worldAt = (up: number, { frame, grid: { params } }: CityGrid) =>
  frame.y +
  ((cityView.height / 2 - cityView.ground - streetShape(params).soil - up) * frame.size) / cityView.width;

/** Where a microphone drawn in the world at `at` stands in the street of a city there. */
export function placeInCity(at: Omit<Frame, 'size'>, { frame, grid: { params } }: CityGrid) {
  const { soil, strip } = streetShape(params);
  return microphonePlace(((at.x - frame.x) * cityView.width) / frame.size, upAt(at.y, frame) - soil, strip);
}
/** The y of the world at which a city's microphone starts, and the lowest it can be drawn at: the farthest place in front. */
export const cityHome = (city: CityGrid) =>
  worldAt(-microphoneHome(streetShape(city.grid.params).strip), city);
export const cityFloor = (city: CityGrid) => worldAt(-streetShape(city.grid.params).strip, city);

/** A picture in metres in which a microphone can be dragged, and what it means there. */
export type HeardPicture = Readonly<{
  width: number;
  height: number;
  /** Its left and its lower edge. */
  left: number;
  bottom: number;
  /** Metres up under which a microphone stands before the picture, the lower the farther away, over so many metres. */
  line: number;
  strip: number;
  /** Where it is drawn at first, and how far before the picture that is. */
  start: Pick<MicrophonePlace, 'x' | 'away'>;
}>;
/** A place of the world in the metres of a picture that lies at `frame`. */
export const metresIn = (
  at: Omit<Frame, 'size'>,
  frame: Frame,
  { width, height, left, bottom }: Pick<HeardPicture, 'width' | 'height' | 'left' | 'bottom'>,
) => ({
  x: left + width / 2 + ((at.x - frame.x) * width) / frame.size,
  y: bottom + height / 2 - ((at.y - frame.y) * width) / frame.size,
});
/** The y of the world that is so many metres up in it. */
const yOf = (up: number, frame: Frame, { width, height, bottom }: HeardPicture) =>
  frame.y + ((bottom + height / 2 - up) * frame.size) / width;
/** Where a microphone drawn in the world at `at` stands in such a picture, or nothing for the place where it starts. */
export function placeInPicture(at: Omit<Frame, 'size'>, frame: Frame, picture: HeardPicture) {
  const { x, y } = metresIn(at, frame, picture),
    { line, strip, start } = picture,
    place = microphonePlace(x, y - line, strip, start);
  return place && { ...place, y: place.y + line };
}
/** The world's place at which its microphone starts, and the lowest y it can be drawn at. */
export const pictureHome = (frame: Frame, picture: HeardPicture) => ({
  x: frame.x + ((picture.start.x - picture.left - picture.width / 2) * frame.size) / picture.width,
  y: yOf(picture.line - microphoneHome(picture.strip, picture.start.away), frame, picture),
});
export const pictureFloor = (frame: Frame, picture: HeardPicture) =>
  yOf(picture.line - picture.strip, frame, picture);

/**
 * How much nearer a microphone at `at` hangs to `from` than where it starts, never nearer than `least`. It is the share of the
 * energy that is heard of it, half of the difference in decibels as everywhere; where the microphone starts it is 1.
 * `runtime/heard-share.ts` has the same for the graphics chip.
 */
export function heardShare(
  from: Omit<Frame, 'size'>,
  at: Omit<Frame, 'size'>,
  start: Omit<Frame, 'size'>,
  least: number,
) {
  const metres = ({ x, y }: Omit<Frame, 'size'>) => Math.hypot(x - from.x, y - from.y, least);
  return metres(start) / metres(at);
}

/** In front of a whole city one stands before the middle of the picture, from which zooming in takes nobody nearer. */
export const beforePicture = (x: number, grid: Frame, width: number): MicrophonePlace => ({
  x: Math.max(-width / 2, Math.min(width / 2, Math.round(((x - grid.x) * cityView.width) / grid.size))),
  y: 2,
  away: cityListener,
});

/** The microphone of a scene; what is heard at the place it starts from is what the scene sounded like without one. */
export const microphoneAt = (x: number, y: number): FieldObjectDefinition => ({
  ...scalarObjectDefaults('microphone'),
  name: 'Microphone',
  frame: { x, y, size: 0.022, rotation: 0 },
  motion: { mode: 'still' },
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'shape', shape: 'circle' },
  appearance: 'microphone',
});

/** A room of a small house with walls of brick and its windows shut, a seventh of its front. */
export const cottage: Room = { glass: 0.15, panel: 0, wall: 0.85, open: 0, room: 1 };
/** The room round a microphone at a place of the world, if it hangs in a house: the middle of its walls, half as wide and half as high. */
export function houseRoom(
  at: Readonly<{ x: number; y: number }>,
  [x, y, half, tall]: readonly [x: number, y: number, half: number, tall: number],
): Room | undefined {
  const aside = half - Math.abs(at.x - x);
  // Its roof is as steep as it is wide.
  return aside > 1e-6 && at.y < y + tall && at.y > y - tall - aside ? cottage : undefined;
}
