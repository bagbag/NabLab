import type { CompositionFrame } from '../composition';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import {
  earthSeconds,
  quakeEarth,
  quakeGround,
  quakeGroundPoint,
  townForces,
  townNeighbour,
  townSoft,
  townKilometres,
  townSurface,
  townTravel,
  type TownFelt,
} from '../model/quake-ground';
import type { ViewPoint } from '../model/view-transform';
import { elasticSlice } from '../runtime/grid-solvers/elastic';

type Label = Readonly<ViewPoint & { text: string; note?: string; align: CanvasTextAlign }>;
type Shadow = Readonly<ViewPoint & { radius: number; from: number; to: number; color: string }>;
/** What an earthquake scene writes over its picture, in CSS pixels; the shader draws everything that moves. */
export type QuakeSkin = Readonly<{
  labels: readonly Label[];
  /** Where the two waves' colours are named, where they are to be seen. */
  key?: ViewPoint & Readonly<{ p: string; s: string }>;
  shadows: readonly Shadow[];
}>;

const squeeze = '#53bdf5';
const shear = '#ffae3d';

const belowKey = ({ x, y }: ViewPoint, text: string): Label => ({ x, y: y + 88, text, align: 'left' });

/** `toCss` maps world units from the grid's top left corner; `pixels` is the CSS length of one. */
export function quakeSkin(
  grid: GridFieldObject,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  toCss: (x: number, y: number) => ViewPoint,
  pixels: number,
  forces: boolean,
  felt?: TownFelt,
): QuakeSkin {
  const { ground, softDepth, exaggeration, pSpeed } = grid.grid.params;
  const label = (
    x: number,
    y: number,
    text: string,
    note?: string,
    align: CanvasTextAlign = 'left',
  ): Label => ({
    ...toCss(x, y),
    text,
    note,
    align,
  });
  if (ground === quakeGround.town) {
    const x = 0.865;
    const { sand, clay } = townSoft(x, softDepth);
    const surface = townSurface(x);
    const key = toCss(0.105, 0.402);
    const damage = (standing: number | undefined, height: number, text: string) =>
      standing === undefined || !text
        ? []
        : [label(standing, townSurface(standing) - height, text, undefined, 'center')];
    const siteOf = (appearance: string) => {
      const thing = [...enabled.values()].find((node) => node.appearance === appearance);
      return thing && quakeGroundPoint(grid, frames.get(grid.id)!, frames.get(thing.id)!).x;
    };
    const origin = [...enabled.values()].find((node) => node.appearance === 'quake-origin'),
      from = origin && quakeGroundPoint(grid, frames.get(grid.id)!, frames.get(origin.id)!),
      station = siteOf('quake-seismograph'),
      to = station === undefined ? undefined : { x: station, y: townSurface(station) },
      // The quake starts GROUND_DELAY slices after Restart.
      since = (felt?.since ?? 0) - 60 * elasticSlice(grid.grid),
      [p, s] = from && to ? townTravel(grid.grid.params, from, to) : [Infinity, Infinity],
      far = from && to ? townKilometres * Math.hypot(from.x - to.x, from.y - to.y) : 0;
    // Said once it has broken; whatever still stands whole when the shaking is over is said too.
    const whole = (felt?.since ?? 0) > 6 ? 'No damage' : '';
    const house = (force: number) =>
      force > townForces.chimney ? 'Chimney fell' : force > townForces.tiles ? 'Tiles slid off' : whole;
    return {
      labels: [
        label(0.3, 0.29, 'Rock', 'Stiff: waves race through'),
        ...(exaggeration === 1
          ? []
          : [belowKey(key, `Shaking drawn ${Number(exaggeration.toPrecision(2))}× larger`)]),
        ...(from
          ? [
              label(
                from.x,
                from.y + 0.034,
                `${(townKilometres * (from.y - townSurface(from.x))).toFixed(1)} km deep`,
                undefined,
                'center',
              ),
            ]
          : []),
        ...(station !== undefined && pixels > 1100
          ? [label(station, townSurface(station) - 0.026, 'Seismograph', undefined, 'center')]
          : []),
        ...(sand * pixels > 34 ? [label(x, surface + 0.5 * sand + 0.004, 'Sand', undefined, 'center')] : []),
        ...((clay - sand) * pixels > 26
          ? [label(x, surface + 0.5 * (sand + clay) + 0.004, 'Clay', undefined, 'center')]
          : []),
        ...(felt
          ? [
              ...damage(siteOf('quake-house'), 0.054, house(felt.house)),
              ...damage(townNeighbour, 0.054, house(felt.neighbour)),
              ...damage(
                siteOf('quake-tower'),
                0.178,
                felt.tower > townForces.windows ? 'Windows broke' : whole,
              ),
            ]
          : []),
      ],
      // The ground's colours are its loads then. Inside the Earth the ring outside keeps the waves' own.
      key: forces
        ? undefined
        : {
            ...key,
            p: since > p ? `at the seismograph after ${p.toFixed(1)} s` : 'squeezes the ground, comes first',
            s:
              since > s
                ? `${(s - p).toFixed(1)} s later: the quake is ${far.toFixed(1)} km away`
                : 'shakes it sideways, comes second',
          },
      shadows: [],
    };
  }
  const { centre, radius } = quakeEarth;
  const input = grid.grid.inputs.quake;
  const origin = input && enabled.has(input.object) ? frames.get(input.object) : undefined;
  const at = origin && quakeGroundPoint(grid, frames.get(grid.id)!, origin);
  const from = at ? Math.atan2(at.y - centre.y, at.x - centre.x) : 0;
  const middle = toCss(centre.x, centre.y);
  const degree = Math.PI / 180;
  const arc = (start: number, end: number, color: string, out: number): Shadow => ({
    ...middle,
    radius: radius * out * pixels,
    from: from + start * degree,
    to: from + end * degree,
    color,
  });
  // In the top right corner, outside the arcs.
  const keyAt = { x: centre.x + 1.22 * radius, y: 0.12 };
  const beside = (angle: number, text: string, note: string) => {
    const direction = from + angle * degree;
    const x = Math.cos(direction);
    // On the left, the scene card covers the space outside the ring, so the words start on it.
    const at = centre.x + (x < 0 ? 1.28 : 1.36) * radius * x;
    // Lower down, the bars at the bottom would cover them.
    const y = Math.min(0.8, centre.y + 1.3 * radius * Math.sin(direction));
    // Right of the planet, words that would run into the key stay under it, still outside the ring: the key ends
    // some 115 CSS pixels down and the words are some 210 long.
    const under = keyAt.y + 115 / pixels;
    if (x > 0.35 && at + 210 / pixels > keyAt.x && y < under) {
      return label(
        centre.x + Math.sqrt(Math.max(0, (1.3 * radius) ** 2 - (centre.y - under) ** 2)),
        under,
        text,
        note,
      );
    }
    return label(at, y, text, note);
  };
  // The two P shadows mirror each other; the higher one on the screen carries the words.
  const higher = Math.sin(from + 122 * degree) < Math.sin(from - 122 * degree) ? 122 : -122;
  const faster = Math.round(earthSeconds(pSpeed) / 10) * 10;
  const key = toCss(keyAt.x, keyAt.y);
  return {
    labels: [
      label(centre.x, centre.y + 0.008, 'Inner core', 'solid', 'center'),
      label(centre.x, centre.y - 0.38 * radius, 'Outer core', 'liquid metal: S waves stop here', 'center'),
      label(centre.x, centre.y - 0.76 * radius, 'Mantle', 'solid rock', 'center'),
      ...(at
        ? [
            beside(180, 'No direct S waves', 'The liquid core stops them'),
            beside(higher, 'Shadow zone', 'The core bends the P waves away'),
          ]
        : []),
      belowKey(key, `${faster}× faster than real`),
    ],
    key: { ...key, p: 'squeezes the ground, comes first', s: 'shakes it sideways, comes second' },
    shadows: at
      ? [arc(104, 256, shear, 1.315), arc(104, 140, squeeze, 1.335), arc(-140, -104, squeeze, 1.335)]
      : [],
  };
}

function write(context: CanvasRenderingContext2D, { x, y, text, note, align }: Label) {
  context.textAlign = align;
  context.lineJoin = 'round';
  context.lineWidth = 4;
  context.strokeStyle = '#0b0f17d9';
  context.font = '600 14px system-ui';
  context.strokeText(text, x, y);
  context.fillStyle = '#fff8ea';
  context.fillText(text, x, y);
  if (note) {
    context.font = '500 13px system-ui';
    context.strokeText(note, x, y + 17);
    context.fillStyle = '#fff3df';
    context.fillText(note, x, y + 17);
  }
}

export function paintQuakeSkin(context: CanvasRenderingContext2D, { labels, key, shadows }: QuakeSkin) {
  context.save();
  context.lineCap = 'butt';
  for (const { x, y, radius, from, to, color } of shadows) {
    context.beginPath();
    context.arc(x, y, radius, from, to);
    context.strokeStyle = color;
    context.lineWidth = 3;
    context.stroke();
  }
  labels.forEach((label) => write(context, label));
  if (!key) {
    context.restore();
    return;
  }
  [
    { color: squeeze, text: 'P wave', note: key.p },
    { color: shear, text: 'S wave', note: key.s },
  ].forEach(({ color, ...words }, row) => {
    const y = key.y + 42 * row;
    context.beginPath();
    context.roundRect(key.x, y - 11, 14, 14, 4);
    context.fillStyle = color;
    context.fill();
    write(context, { x: key.x + 24, y, align: 'left', ...words });
  });
  context.restore();
}
