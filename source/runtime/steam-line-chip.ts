import lineWgsl from '../fields/steam-line.wgsl?raw';
import stateWgsl from '../fields/steam-state.wgsl?raw';
import type { layCylinder, SteamOpening, SteamPipe, SteamPlace, SteamReservoir } from '../model/line-engine';
import { boilingAt, slips, steamDensity } from '../model/steam-facts';
import { drySteam } from '../model/steam-state';

/** What fields/steam-line.wgsl is given in front of itself and in its table, from the lists of pipes and openings that an engine is put together from. */
const number = (value: number) => {
  const text = `${Math.fround(value)}`;
  return /[.e]/.test(text) ? text : `${text}.0`;
};
/** Numbers as `f32`, pairs and more as vectors. */
export const chipSizes = (sizes: Readonly<Record<string, number | readonly number[]>>) =>
    Object.entries(sizes)
      .map(([name, value]) =>
        typeof value === 'number'
          ? `const ${name} = ${number(value)};`
          : `const ${name} = vec${value.length}f(${value.map(number).join(', ')});`,
      )
      .join('\n'),
  chipCounts = (counts: Readonly<Record<string, number>>) =>
    Object.entries(counts)
      .map(([name, value]) => `const ${name} = ${value}i;`)
      .join('\n');

/** Openings in as few rounds as keep their order wherever two touch the same end, the same slice or the same chamber. */
export function openingRounds(
  openings: readonly SteamOpening[],
  sliceAt: (place: SteamPlace) => number,
  rooms: readonly number[],
) {
  const rounds: number[][] = [],
    round: number[] = [],
    touches = (a: SteamPlace | SteamReservoir, b: SteamPlace | SteamReservoir) =>
      'pipe' in a &&
      'pipe' in b &&
      a.pipe === b.pipe &&
      (sliceAt(a) === sliceAt(b) || rooms.includes(a.pipe));
  openings.forEach(({ from, to }, k) => {
    let at = 0;
    for (let before = 0; before < k; before++) {
      const other = openings[before];
      if ([from, to].some((a) => [other.from, other.to].some((b) => touches(a, b)))) {
        at = Math.max(at, round[before] + 1);
      }
    }
    round.push(at);
    (rounds[at] ??= []).push(k);
  });
  return rounds;
}

/** Lays pipes and openings out for the chip; `reservoirs` in the order in which the shader's `reservoir` knows them, -1, -2 and on. A pipe with a piston has its openings at its near end. */
export function lineTable(
  pipes: readonly SteamPipe[],
  openings: readonly SteamOpening[],
  reservoirs: readonly SteamReservoir[],
) {
  let slices = 0;
  const laid = pipes.map(({ long, area, slices: count, piston = long }) => {
      const first = slices,
        slice = long / count;
      slices += count;
      return {
        first,
        count,
        area,
        slice,
        long: piston,
        now: Math.max(1, Math.floor(piston / slice + 1e-9)),
      };
    }),
    sliceAt = ({ pipe, at }: SteamPlace) => {
      const { first, now, long, slice } = laid[pipe];
      return first + Math.min(now - 1, Math.floor((at * long) / slice));
    },
    rounds = openingRounds(
      openings,
      sliceAt,
      pipes.flatMap(({ piston, slices: count }, k) => (piston === undefined && count > 1 ? [] : [k])),
    ),
    widest = Math.max(1, ...rounds.map(({ length }) => length)),
    levels = Math.max(1, rounds.length),
    words = new Float32Array(4 * pipes.length),
    holes = new Float32Array(12 * levels * widest),
    owner = new Int32Array(2 * Math.ceil(slices / 2)),
    whole = new Int32Array(holes.buffer);
  laid.forEach(({ first, count, area, slice }, k) => {
    new Int32Array(words.buffer).set([first, count], 4 * k);
    words.set([area, slice], 4 * k + 2);
    owner.fill(k, first, first + count);
  });
  for (let n = 0; n < levels * widest; n++) {
    whole[12 * n + 10] = -1;
  }
  rounds.forEach((round, l) =>
    round.forEach((k, n) => {
      const at = 12 * (l * widest + n);
      whole[at + 10] = k;
      [openings[k].from, openings[k].to].forEach((end, side) => {
        const its = 'pipe' in end ? laid[end.pipe] : undefined;
        whole[at + side] = 'pipe' in end ? end.pipe : -1 - reservoirs.indexOf(end);
        whole[at + 2 + side] = 'pipe' in end ? sliceAt(end) : -1;
        whole[at + 4 + side] = its?.first ?? 0;
        holes[at + 6 + side] = its?.area ?? 1;
        whole[at + 8 + side] = 'pipe' in end && (end.at === 0 || end.at === 1) ? end.at : 2;
      });
    }),
  );
  return {
    slices,
    laid,
    rounds,
    constants: chipCounts({
      SLICES: slices,
      PIPES: pipes.length,
      OPENINGS: openings.length,
      LEVELS: levels,
      WIDEST: widest,
    }),
    pipes: words,
    holes,
    owner,
    areas: Float32Array.from(openings.flatMap(({ area, back = area }) => [area, back])),
  };
}

/** The line's first state, all of it filled with the same gas that holds so many J/kg: `held`, `gas` and `stands` of the pipes. */
export function lineFill(
  { slices, laid }: Pick<ReturnType<typeof lineTable>, 'slices' | 'laid'>,
  { density, pressure }: SteamReservoir,
  inner: number,
) {
  const held = new Float32Array(4 * slices),
    gas = new Float32Array(4 * slices),
    stands = new Float32Array(4 * laid.length);
  laid.forEach(({ first, now, area, slice, long }, k) => {
    for (let i = first; i < first + now; i++) {
      const room = area * (i < first + now - 1 ? slice : long - (now - 1) * slice);
      held.set([density * room, 0, density * room * inner], 4 * i);
      gas.set([density, 0, pressure, room], 4 * i);
    }
    stands.set([now, long, pressure], 4 * k);
  });
  return { held, gas, stands };
}

/** `Cylinder` of fields/steam-cylinder.wgsl. */
export function cylinderWords({
  its,
  faces,
  rooms,
  chest,
  under,
  opens,
}: Pick<ReturnType<typeof layCylinder>, 'its' | 'faces' | 'rooms' | 'chest' | 'under' | 'opens'>) {
  const { valve, relief } = its,
    words = new Float32Array(20);
  new Int32Array(words.buffer).set([rooms[0], opens.steam[0], chest, under]);
  words.set(
    [
      faces[0],
      faces[1],
      valve.port,
      valve.port * valve.face,
      valve.lap,
      valve.exhaust,
      relief.bar * 1e5,
      relief.area,
      its.bore,
      its.stroke,
      its.neck,
      its.portWalls,
      (slips * valve.rim * 1e-5) / valve.lap,
      its.stroke / 2,
      its.rod,
      0,
    ],
    4,
  );
  return words;
}

/** The lines of `saturation`: °C of boiling and kg/m³ of saturated steam by the fourth root of the bar, through the zeros of a Chebyshev polynomial, within 0.007 °C and 5e-6 of the density from 0.06 to 100 bar. */
const least = 0.5,
  most = 3.2,
  middle = (least + most) / 2,
  half = (most - least) / 2;
function saturationLines() {
  const count = 9,
    rows = Array.from({ length: count }, (_, k) => {
      const x = Math.cos((Math.PI * (k + 0.5)) / count),
        bar = (middle + half * x) ** 4;
      return [...Array.from({ length: count }, (__, j) => x ** j), boilingAt(bar), steamDensity(bar)];
    });
  for (let i = 0; i < count; i++) {
    const best = rows.slice(i).reduce((a, b) => (Math.abs(b[i]) > Math.abs(a[i]) ? b : a));
    rows[rows.indexOf(best)] = rows[i];
    rows[i] = best;
    for (const row of rows) {
      if (row !== best) {
        const share = row[i] / best[i];
        row.forEach((_, c) => (row[c] -= share * best[c]));
      }
    }
  }
  return rows
    .map((row, i) => `vec2f(${number(row[count] / row[i])}, ${number(row[count + 1] / row[i])})`)
    .reverse()
    .map((pair) => `grows = grows * x + value;\n  value = value * x + ${pair};`)
    .join('\n  ');
}
export const steamStateWgsl = `${chipSizes({
  DRY: drySteam.stiff,
  FLOOR: drySteam.floor,
  SATURATION_MIDDLE: middle,
  SATURATION_HALF: half,
})}
${stateWgsl.replace(/^ {2}SATURATION;$/m, `  ${saturationLines()}`)}`;
export { lineWgsl as steamLineWgsl };
