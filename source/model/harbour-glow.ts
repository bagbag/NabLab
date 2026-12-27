/**
 * The light in the fog of the harbour, made from nothing but the voltages at the radar's emitters: a place glows as
 * strongly as the voltages hold a pulse that went there and came back, in step at all emitters. An echo so strong and so
 * late can come from nowhere else near the beam.
 */
import { radarReach, type RadarPulse, type RadarTrace } from './radar';

/** Cells a wave, the first cell's place, and how many: the part of the bay that the waves run through. */
export const glowMap = { fine: 3, x: -52, y: 0, across: 313, up: 169 } as const;

/** Slices between two values of the echo at an emitter: its strength changes far slower than its wave swings. */
const stride = 4;
/** Radians from the beam's middle within which a place is as bright as this beam says, and where the beam says nothing. */
const beamWhole = 0.03,
  beamEnd = 0.11;
/** Beyond this the row is too narrow to tell directions apart. */
const farthest = 1.12;
/** In decibels against what was sent, for a place 40 waves off: from here on a place glows, and so much more is all bright. */
const faintest = -39,
  range = 22;

/** By how many decibels an echo from a distance in waves is above what glows. */
const glows = (level: number, distance: number) => level + 20 * Math.log10(distance / 40) - faintest;

/** The echo along a beam that glows most. A far one is weaker than a near one of the same thing, so it need not be the strongest. */
export function brightestEcho({ levels, step, deafTo, floor }: RadarTrace, { length }: RadarPulse) {
  let best: { distance: number; level: number } | undefined;
  // As in `radarTrace`: only an echo that is all in counts.
  for (let k = Math.ceil(deafTo / step) + 1; k < levels.length - length / 2 / step; k++) {
    const level = levels[k],
      distance = k * step;
    if (
      level > floor &&
      level >= levels[k - 1] &&
      level > levels[k + 1] &&
      glows(level, distance) > (best ? glows(best.level, best.distance) : 0)
    ) {
      best = { distance, level };
    }
  }
  return best;
}

/** A brightness from 0 to 1 and the scene second it was heard, for each cell, one row after the other away from the antenna. */
export function createGlow() {
  const cells = new Float32Array(2 * glowMap.across * glowMap.up);
  return {
    cells,
    clear: () => void cells.fill(0),
    /** Starts to take in the echo of one pulse, `room` slices of `slice` periods at each emitter. */
    listen({ aim, emitters, length }: RadarPulse, room: number, slice: number) {
      const size = Math.floor(length / slice),
        values = Math.max(0, Math.floor((room - size) / stride)),
        // The echo at each emitter as the length and the turn of an arrow, at every `stride` slices.
        along = new Float32Array(values * emitters.length),
        across = new Float32Array(values * emitters.length),
        whole = ((3 / 16) * length) / slice,
        swings = Array.from({ length: size }, (_, k) => {
          const swell = Math.sin((Math.PI * k * slice) / length) ** 2 / whole,
            turn = 2 * Math.PI * k * slice;
          return [swell * Math.cos(turn), swell * Math.sin(turn)] as const;
        }),
        last = Math.max(...emitters.map(({ delay }) => delay)),
        // The outer emitters count for less: a sharp end of the row would show each echo again beside itself.
        weights = emitters.map(
          ({ place }) => 0.54 + 0.46 * Math.cos((4 * Math.PI * place) / emitters.length),
        ),
        all = weights.reduce((sum, weight) => sum + weight, 0);
      let known = 0;
      /** Brings the cells up to date with the first `heard` slices, at the scene second `now`; whether any changed. */
      return (voltages: Float32Array, heard: number, now: number): boolean => {
        const until = Math.min(values, Math.floor((heard - size) / stride));
        if (until <= known) {
          return false;
        }
        emitters.forEach((_, e) => {
          for (let q = known; q < until; q++) {
            const from = e * room + q * stride,
              turn = 2 * Math.PI * q * stride * slice,
              c = Math.cos(turn),
              s = Math.sin(turn);
            let a = 0,
              b = 0;
            for (let k = 0; k < size; k++) {
              a += swings[k][0] * voltages[from + k];
              b -= swings[k][1] * voltages[from + k];
            }
            along[e * values + q] = a * c + b * s;
            across[e * values + q] = b * c - a * s;
          }
        });
        const { fine, x: left, y: low, across: columns, up } = glowMap,
          perValue = stride * slice;
        for (let j = 0; j < up; j++) {
          const y = low + j / fine;
          for (let i = 0; i < columns; i++) {
            const x = left + i / fine,
              r = Math.hypot(x, y);
            // The last value that the place needs, a little more where it is so near that its echo is bent. Once all
            // emitters have heard it, and only once.
            const latest = (2 * r + last + 1) / perValue + 1;
            if (latest < known || latest >= until || r > radarReach || 2 * r < length + last + 2) {
              continue;
            }
            const way = Math.atan2(x, y),
              off = Math.abs(way - aim);
            if (off >= beamEnd || Math.abs(way) >= farthest) {
              continue;
            }
            let a = 0,
              b = 0;
            for (let e = 0; e < emitters.length; e++) {
              const back = last / 2 + r + Math.hypot(x - emitters[e].place, y),
                q = back / perValue,
                k = Math.floor(q),
                part = q - k,
                at = e * values + k,
                u = along[at] + (along[at + 1] - along[at]) * part,
                v = across[at] + (across[at + 1] - across[at]) * part,
                turn = 2 * Math.PI * back,
                c = Math.cos(turn),
                s = Math.sin(turn);
              a += weights[e] * (u * c - v * s);
              b += weights[e] * (u * s + v * c);
            }
            const level = 20 * Math.log10(Math.hypot(a, b) / all + 1e-9),
              bright =
                Math.min(1, Math.max(0, glows(level, r) / range)) *
                Math.min(1, (farthest - Math.abs(way)) / 0.13),
              share = Math.min(1, (beamEnd - off) / (beamEnd - beamWhole)),
              cell = 2 * (j * columns + i),
              before = cells[cell] * glowLeft(now - cells[cell + 1]);
            cells[cell] = before + (bright - before) * share;
            cells[cell + 1] = now;
          }
        }
        known = until;
        return true;
      };
    },
  };
}
/** Seconds until an echo's light has faded to a third. */
export const glowSeconds = 7.5;
const glowLeft = (age: number) => Math.exp(-age / glowSeconds);
