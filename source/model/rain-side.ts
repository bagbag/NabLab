import { beamHeight, dropTable, rainBeam, rainReach, rainSizes, rainWaves, widest } from './rain';
import { flakeBall, melting, meltStep, meltSteps } from './snow';

/** Kilometres up that the side view shows. */
export const sideHigh = 3.4;

/**
 * How strongly the air echoes in rain of `amount` mm an hour, in decibels over the rain below, by the depth under 0 °C:
 * all sizes that fields/rain-sum.wgsl takes, from the same table.
 */
export function layerEcho({ amount, wide, wave }: Readonly<Record<string, number>>): readonly number[] {
  const table = dropTable(rainWaves[wave]!),
    slope = (4.1 * amount ** -0.21) / wide,
    sum = (row: number) => {
      let all = 0;
      for (let k = 0; k < rainSizes; k++) {
        const at = 3 * (row * rainSizes + k);
        all +=
          Math.exp((-slope * widest[0] * (k + 0.5)) / rainSizes) * (table[at]! ** 2 + table[at + 1]! ** 2);
      }
      return all;
    },
    rain = sum(0);
  return Array.from({ length: meltSteps }, (_, deep) => 10 * Math.log10(sum(2 + deep) / rain));
}

/** What a beam meets at a distance in km, over all its width: decibels over the rain below. */
export function beamEcho(layers: readonly number[], km: number, tilt: number): number {
  let sum = 0,
    all = 0;
  for (let aside = -1.5; aside <= 1.5; aside += 0.1) {
    const deep = Math.max(0, Math.floor((rainBeam.freezing - beamHeight(km, tilt, aside)) / meltStep)),
      share = Math.exp(-2 * aside * aside);
    sum += share * 10 ** ((layers[deep] ?? 0) / 10);
    all += share;
  }
  return 10 * Math.log10(sum / all);
}

/** The distance in km where a beam meets the brightest of the layer, if the radar sees that far. */
export function ringAt(layers: readonly number[], tilt: number): number | undefined {
  let [at, most] = [0, 3];
  for (let km = 1; km <= rainReach; km += 0.25) {
    const echo = beamEcho(layers, km, tilt);
    if (echo > most) {
      [at, most] = [km, echo];
    }
  }
  // Still rising at the edge, the ring lies beyond it.
  return at && at < rainReach ? at : undefined;
}

/** Evenly scattered, 0 to 1 (Roberts' sequence in three directions). */
const spread = (k: number, by: number) => (0.5 + k * by) % 1;
/** What falls, some of it, by its place in km: how wide it is in mm and which share of it is water. */
export const sideFlakes: readonly Readonly<{ x: number; high: number; width: number; wet: number }>[] =
  Array.from({ length: 380 }, (_, k) => {
    // Every fourth in the layer, where they fall more slowly than drops, and so that it can be seen.
    const high =
        k % 4 ? sideHigh * spread(k, 0.6710436) : rainBeam.freezing / 1e3 - 0.36 * spread(k, 0.6710436),
      drop = 1 + 1.6 * spread(k, 0.5497005) ** 2,
      deep = (rainBeam.freezing - 1e3 * high) / meltStep,
      wet = deep < 0 ? 0 : (melting(drop)[Math.floor(deep)] ?? 1);
    return { x: rainReach * spread(k, 0.8191725), high, width: flakeBall(drop, wet), wet };
  });
