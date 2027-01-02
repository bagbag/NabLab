/**
 * Two ears before the engine's bench: each part that sounds is heard from where it is drawn, straight and by way of the
 * floor and the back wall, which mirror it. Low tones tell a side by when they arrive and high ones by how strong, as in
 * `model/thunder.ts`: so both sides added up, as on one loudspeaker, lose next to nothing.
 */
import { headRadius, soundSpeed, type Point } from './surroundings';

export const engineParts = ['pipes', 'intake', 'block', 'boost'] as const;
/** In metres from the middle of the head: where each part is, the floor's height and how far ahead the back wall stands. */
export type EnginePlaces = Readonly<
  Record<(typeof engineParts)[number], Point> & { floor: number; back: number }
>;

/** Set: Hz between low and high tones; of a high one from straight aside what the head takes from the far ear and gives to
 * the near one; what floor and wall throw back of a tone, and the Hz between which they do: deeper ones come from all around. */
const crossover = 800,
  shade = 0.6,
  hard = 0.8,
  thrown = [250, 4000] as const;
/** Samples kept of a line, a power of two: more than any echo is late. */
const kept = 2 ** 13,
  /** Of each part: its low tones, its high ones, and twice what floor and wall get of it. */
  lineOf = [0, 1, 2, 2] as const,
  ways = lineOf.length;

export function createEars(rate: number) {
  const parts = engineParts.length,
    smooth = (hertz: number) => 1 - Math.exp((-2 * Math.PI * hertz) / rate),
    [lows, cuts, dulls] = [smooth(crossover), smooth(thrown[0]), smooth(thrown[1])],
    lines = new Float32Array(3 * parts * kept),
    /** Once and twice through a low-pass: once, what is left of high tones in the low ones would be late at one ear, too. */
    once = new Float64Array(parts),
    low = new Float64Array(parts),
    deep = new Float64Array(parts),
    dull = new Float64Array(parts),
    /** Of each part's ways, the left ear's and then the right one's: how many samples late, and how strong. */
    late = new Int32Array(2 * ways * parts),
    gain = new Float64Array(2 * ways * parts),
    ears = new Float64Array(2);
  let now = 0;
  function place({ floor, back, ...places }: EnginePlaces) {
    engineParts.forEach((part, k) => {
      const [x, y, z] = places[part],
        straight = Math.hypot(x, y, z),
        echoes = [Math.hypot(x, 2 * floor - y, z), Math.hypot(x, y, 2 * back - z)],
        /** From farther off it stays as loud, its echoes with it: how loud the parts are beside each other is set. */
        even = 1 / Math.hypot(1, ...echoes.map((way) => (hard * straight) / way));
      for (const ear of [0, 1]) {
        const near = (way: number) => ((ear ? 1 : -1) * x) / way,
          after = (way: number, side: number) =>
            Math.round(((way - straight + headRadius * (1 - side)) / soundSpeed) * rate),
          strong = (way: number) => even * (1 + shade * near(way));
        [
          [after(straight, near(straight)), even] as const,
          [after(straight, 0), strong(straight)] as const,
          ...echoes.map((way) => [after(way, near(way)), (strong(way) * hard * straight) / way] as const),
        ].forEach(([samples, strength], n) => {
          late[2 * (ways * k + n) + ear] = samples;
          gain[2 * (ways * k + n) + ear] = strength;
        });
      }
    });
  }
  // Until it is told otherwise: all of it straight ahead, and nothing that echoes.
  const ahead = [0, 0, 1] as const;
  place({ pipes: ahead, intake: ahead, block: ahead, boost: ahead, floor: -Infinity, back: Infinity });
  return {
    place,
    /** The next sample of each part, in their order, at both ears. */
    hear(sounds: ArrayLike<number>) {
      let left = 0,
        right = 0;
      for (let k = 0; k < parts; k++) {
        const sound = sounds[k]!,
          line = 3 * kept * k;
        once[k]! += lows * (sound - once[k]!);
        low[k]! += lows * (once[k]! - low[k]!);
        deep[k]! += cuts * (sound - deep[k]!);
        dull[k]! += dulls * (sound - deep[k]! - dull[k]!);
        lines[line + now] = low[k]!;
        lines[line + kept + now] = sound - low[k]!;
        lines[line + 2 * kept + now] = dull[k]!;
        for (let n = 0; n < ways; n++) {
          const from = line + kept * lineOf[n]!,
            tap = 2 * (ways * k + n);
          left += gain[tap]! * lines[from + ((now - late[tap]!) & (kept - 1))]!;
          right += gain[tap + 1]! * lines[from + ((now - late[tap + 1]!) & (kept - 1))]!;
        }
      }
      now = (now + 1) & (kept - 1);
      ears[0] = left;
      ears[1] = right;
      return ears;
    },
  };
}
