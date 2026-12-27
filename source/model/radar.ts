/**
 * What a radar makes of the voltages at its antenna, and how it sends. It knows its own antenna and nothing else: no
 * object, wall or grid. Lengths are in waves, times in periods of the wave, which moves one wave in a period.
 */

/** The row's place: waves above the picture's lower edge, and how far apart its emitters stand. */
export const antennaUp = 2;
export const antennaPitch = 0.5;
/** The metal plate behind the row, a quarter wave away, throws what goes backwards forwards in step. Distances count from it. */
export const antennaBack = 0.25;
export const mostEmitters = 16;
/** From the middle of that plate to its end, a little past the longest row. */
export const plateHalf = (mostEmitters * antennaPitch) / 2 + 0.4;
/**
 * A Van Atta row: antennas half a wave apart, a quarter wave before their metal, each wired to the one that mirrors it by
 * a cable of the same length. What one takes in, its partner sends out, so the last to feel a wave is the first to answer
 * and the answer goes back to where the wave came from.
 */
export const vanAtta = { antennas: 12, pitch: 0.5, before: 0.25, cable: 6 } as const;
/** How long the radar listens: to the farthest corner that the picture's far edge throws nothing back from. */
export const radarReach = 55;
/** How far apart the beams of a sweep are: a row of twelve hears about this wide, there and back. */
export const beamWidth = (5 * Math.PI) / 180;
/** The farthest a row steers: beyond, it is too narrow for what it looks at. */
export const farthestAim = Math.PI / 3;
/** The directions of a sweep, from left to right. */
export const sweepAims: readonly number[] = Array.from(
  { length: Math.round((2 * farthestAim) / beamWidth) + 1 },
  (_, k) => k * beamWidth - farthestAim,
);
/** What is weaker than this is not taken for an echo, in decibels against what was sent. */
export const quietest = -50;

/** One pulse as the antenna sends it. */
export type RadarPulse = Readonly<{
  /** Radians from straight ahead, to the right. */
  aim: number;
  /** Each emitter's place along the row and how much later it starts: the beam goes to the side that starts last. */
  emitters: readonly Readonly<{ place: number; delay: number }>[];
  length: number;
}>;

export function radarPulse(count: number, length: number, aim: number): RadarPulse {
  const places = Array.from({ length: count }, (_, k) => (k - (count - 1) / 2) * antennaPitch),
    first = Math.min(...places.map((place) => place * Math.sin(aim)));
  return { aim, length, emitters: places.map((place) => ({ place, delay: place * Math.sin(aim) - first })) };
}

/** The swing of a pulse `t` after its start; `radar_swing` in fields/grid-radar.wgsl. */
const swell = (t: number, length: number) => Math.sin((Math.PI * t) / length) ** 2;

/** What came back from one pulse: a strength for every `step` waves of distance, as far as the radar has listened. */
export type RadarTrace = Readonly<{
  step: number;
  /** In decibels against what was sent; the first is at distance 0. */
  levels: Float32Array;
  /** Up to here the antenna was still sending, or ringing from it, and heard nothing else. */
  deafTo: number;
  /** What is weaker than this is not taken for an echo. */
  floor: number;
  /** The strongest echo, once all of it is in. */
  echo?: Readonly<{ distance: number; level: number; tone?: RadarTone }>;
}>;
/** How high an echo sounds against the pulse. */
export type RadarTone = Readonly<{
  /** The share by which its waves come faster. */
  shift: number;
  /** How well it fits a pulse that much higher, for each of `tones`; the best fits with 1. */
  fits: readonly number[];
}>;

/** The strength of the echo of something one wave wide from one wave away, straight ahead: measured with balls on the grid. */
const nearestEcho = -2.5;
/**
 * How much weaker, in decibels, the row sends and hears in a direction than straight ahead. Both follow from the plate
 * behind it: its mirror image adds less the farther the beam leans, and the sheet that listens fits a slanted wave less.
 */
function leaning(aim: number): number {
  const c = Math.cos(aim),
    half = (Math.PI * c) / 2,
    sent = Math.sin(half),
    heard = (2 * c) / Math.hypot(1 + c, c / Math.tan(half));
  return 20 * Math.log10(sent * heard);
}
/** How much of its strength the row keeps for a point so near that its emitters see it in different directions, there and back. */
function nearness(count: number, aim: number, distance: number): number {
  let a = 0,
    b = 0;
  for (const { place } of radarPulse(count, 1, aim).emitters) {
    const way = Math.hypot(distance * Math.cos(aim), distance * Math.sin(aim) - place),
      turn = 2 * Math.PI * (way - distance + place * Math.sin(aim));
    a += Math.cos(turn) / count;
    b += Math.sin(turn) / count;
  }
  return 20 * Math.log10(a * a + b * b);
}
/** The echo width in waves of what sends this back: what would throw as much power back if it threw it evenly all around. */
export function echoWidth(level: number, distance: number, { aim, emitters }: RadarPulse): number {
  const lost = nearness(emitters.length, aim, distance) + leaning(aim) + nearestEcho;
  return 10 ** ((level + 20 * Math.log10(distance) - lost) / 10);
}
/** How wide a ball of metal is that sends back as much: it throws back pi times its radius. */
export const seemingWidth = (echo: number) => (2 * echo) / Math.PI;

/** A shorter pulse has too few waves to tell how high it sounds. */
export const shortestTone = 8;
/** The shifts in tone the radar looks for. */
export const tones: readonly number[] = Array.from({ length: 53 }, (_, k) => (k - 26) / 80);
/** The antenna sends its lower tones more strongly, so an echo of `length` waves sounds lower by this over its square. */
const lowering = 0.62;
/** How fast a thing comes closer, in the waves' own speed, if its echo is higher by this share. */
export const approach = (shift: number) => shift / (2 + shift);
/** What stands this far above the middle of a trace is no noise, in decibels: noise passes it once in some thousand beams. */
const aboveNoise = 13;
/** How strong the noise in one voltage is that leaves `level` decibels of it in a trace. */
export const hissOf = (level: number, { emitters, length }: RadarPulse, slice: number) =>
  10 ** (level / 20) * Math.sqrt((emitters.length * length * 3) / (32 * slice));

/** Slices between two values of a trace. */
const stride = 4;
/** Periods after the last emitter fell silent until the antenna has stopped ringing. */
const ringing = 2;

/**
 * The trace of a pulse from the voltages at its emitters, `room` slices each, one emitter after the other, of which the
 * first `heard` are in. Each emitter is heard as much earlier or later as it was sent, so what comes from the beam's
 * direction adds up; then the pulse itself is looked for in the sum, which gives its strength and its time.
 */
export function radarTrace(
  voltages: Float32Array,
  room: number,
  heard: number,
  /** Periods in a slice. */
  slice: number,
  { emitters, length }: RadarPulse,
): RadarTrace {
  const last = Math.max(...emitters.map(({ delay }) => delay)),
    span = Math.max(0, Math.floor(heard - last / slice - 1)),
    sum = new Float32Array(span);
  emitters.forEach(({ delay }, k) => {
    const later = (last - delay) / slice,
      whole = Math.floor(later),
      part = later - whole;
    for (let s = 0; s < span; s++) {
      const at = k * room + s + whole;
      sum[s] += ((1 - part) * voltages[at] + part * voltages[at + 1]) / emitters.length;
    }
  });
  const size = Math.floor(length / slice),
    swings = Array.from({ length: size }, (_, k) => {
      const t = k * slice,
        turn = 2 * Math.PI * (t - length / 2);
      return [swell(t, length) * Math.cos(turn), swell(t, length) * Math.sin(turn)] as const;
    }),
    // What a pulse as strong as the one sent gives.
    whole = ((3 / 16) * length) / slice,
    step = (stride * slice) / 2,
    levels = new Float32Array(Math.max(0, Math.floor((span - size) / stride) + 1)).map((_, k) => {
      let a = 0,
        b = 0;
      swings.forEach(([c, s], j) => {
        a += c * sum[k * stride + j];
        b += s * sum[k * stride + j];
      });
      return 20 * Math.log10(Math.hypot(a, b) / whole + 1e-9);
    }),
    deafTo = (length + last + ringing) / 2,
    from = Math.ceil(deafTo / step),
    ranked = levels.slice(from).sort(),
    floor = ranked.length > 50 ? Math.max(quietest, ranked[ranked.length >> 1] + aboveNoise) : quietest;
  let best = -1;
  // Its own fall has to be in too, or it is not yet an echo but the start of one.
  for (let k = from + 1; k < levels.length - length / 2 / step; k++) {
    if (
      levels[k] > floor &&
      levels[k] >= levels[k - 1] &&
      levels[k] > levels[k + 1] &&
      (best < 0 || levels[k] > levels[best])
    ) {
      best = k;
    }
  }
  if (best < 0) {
    return { step, levels, deafTo, floor };
  }
  const [a, b, c] = levels.subarray(best - 1, best + 2),
    off = (a - c) / (2 * (a - 2 * b + c)),
    tone = length >= shortestTone ? toneOf(sum, Math.round((best + off) * stride), slice, length) : undefined;
  return {
    step,
    levels,
    deafTo,
    floor,
    echo: { distance: (best + off) * step, level: b - ((a - c) * off) / 4, ...(tone && { tone }) },
  };
}

/** How well a pulse fits one that sounds higher or lower than itself, for each of `tones`. */
export function pulseFits(length: number): readonly number[] {
  const slice = 0.05,
    sum = Float32Array.from({ length: Math.ceil(length / slice) }, (_, k) => {
      const t = k * slice;
      return swell(t, length) * Math.sin(2 * Math.PI * (1 - lowering / length ** 2) * (t - length / 2));
    });
  return toneOf(sum, 0, slice, length).fits;
}

/**
 * The tone of an echo that starts about slice `near`: which of many pulses, each a little higher than the last, it fits
 * best. A pulse of the wrong tone also finds the wrong start, so both are looked for in turn.
 */
function toneOf(sum: Float32Array, near: number, slice: number, length: number): RadarTone {
  const size = Math.floor(length / slice),
    fit = (start: number, shift: number) => {
      let a = 0,
        b = 0;
      for (let k = 0; k < size; k++) {
        const t = k * slice,
          turn = 2 * Math.PI * (1 + shift) * (t - length / 2),
          felt = (sum[start + k] ?? 0) * swell(t, length);
        a += felt * Math.cos(turn);
        b += felt * Math.sin(turn);
      }
      return Math.hypot(a, b);
    },
    lower = lowering / length ** 2,
    highest = (values: readonly number[]) => values.indexOf(Math.max(...values)),
    around = Array.from({ length: 13 }, (_, k) => Math.round(((k - 6) * length) / 24 / slice));
  let start = near,
    heights: readonly number[] = [];
  for (let turn = 0; turn < 2; turn++) {
    heights = tones.map((shift) => fit(start, shift - lower));
    const shift = tones[highest(heights)] - lower,
      starts = around.map((by) => Math.max(0, near + by));
    start = starts[highest(starts.map((from) => fit(from, shift)))];
  }
  heights = tones.map((shift) => fit(start, shift - lower));
  const best = Math.min(Math.max(highest(heights), 1), tones.length - 2),
    [a, b, c] = heights.slice(best - 1, best + 2),
    off = Math.max(-1, Math.min(1, (a - c) / (2 * (a - 2 * b + c) || 1)));
  return {
    shift: tones[best] + off * (tones[1] - tones[0]),
    fits: heights.map((height) => height / Math.max(...heights)),
  };
}
