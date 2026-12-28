import {
  anyDirection,
  decay,
  flyGamma,
  flyParticle,
  skyMuon,
  sourceLines,
  type IonSink,
  type ParticleWorld,
  type Plate,
  type Random,
} from './cloud-chamber-particles';
import {
  chamberRates,
  chamberSources,
  photonEnergy,
  photonTarget,
  plateBeside,
  researchField,
  skyRate,
  sourceHeight,
} from './cloud-chamber-scene';
import { chamberSize, coldAir } from './cloud-chamber-vapour';

export type ChamberPlace = Readonly<{ x: number; y: number }>;
type Settings = Readonly<Record<string, number>>;

/** What stands in the chamber. */
export function chamberPlates(params: Settings, source: ChamberPlace | undefined): readonly Plate[] {
  const beside = source && plateBeside(source, params.plate);
  return [...(beside ? [beside] : []), ...(params.field === researchField ? [photonTarget] : [])];
}
const chamberWorld = (params: Settings, source: ChamberPlace | undefined): ParticleWorld => ({
  size: chamberSize,
  airDensity: coldAir.density,
  field: params.field,
  plates: chamberPlates(params, source),
});

/** The rays of `seconds`: those of the source and, where they are let in, the muons of the sky, whose number it returns. */
export function flyRays(
  params: Settings,
  source: ChamberPlace | undefined,
  seconds: number,
  random: Random,
  ion: IonSink,
) {
  const world = chamberWorld(params, source),
    times = (rate: number) => Math.floor(rate * seconds + random());
  if (source) {
    const { kind } = chamberSources[params.source];
    for (let n = times(chamberRates[kind]); n > 0; n--) {
      decay(kind, [source.x, source.y, sourceHeight], world, random, ion);
    }
  }
  const muons = params.sky ? times(skyRate * chamberSize[0] * chamberSize[1]) : 0;
  for (let n = muons; n > 0; n--) {
    flyParticle(
      'muon',
      skyMuon(world, chamberSize[0] * random(), chamberSize[1] * random(), random),
      world,
      random,
      ion,
    );
  }
  return muons;
}

/** The first ray of a source just put down, level, so that a click shows at once what it sends out. */
export function flyFirst(params: Settings, source: ChamberPlace, random: Random, ion: IonSink) {
  const { kind } = chamberSources[params.source],
    // Towards the middle, where there is room, and past the plate if there is one.
    toMiddle = Math.atan2(chamberSize[1] / 2 - source.y, chamberSize[0] / 2 - source.x),
    [x, y] = anyDirection(random, 0),
    turn = params.plate ? Math.atan2(y, x) : toMiddle + 0.6 * (random() - 0.5) + 0.5,
    start = {
      at: [source.x, source.y, sourceHeight],
      direction: [Math.cos(turn), Math.sin(turn), 0],
    } as const;
  if (kind !== 'gamma') {
    flyParticle(
      kind === 'alpha' ? 'alpha' : 'electron',
      { ...start, energy: kind === 'alpha' ? sourceLines.alpha : 1 },
      chamberWorld(params, source),
      random,
      ion,
    );
  }
}

/** A photon on the lead. Most hits show nothing or only one of the two, so it is drawn again until both come
 * out, or the best of many is taken where a plate stands close behind. */
export function flyPhoton(params: Settings, source: ChamberPlace | undefined, random: Random, ion: IonSink) {
  const world = chamberWorld(params, source),
    behind = photonTarget.x + photonTarget.thickness / 2;
  let best: Readonly<{ ions: Parameters<IonSink>[]; shown: number }> = { ions: [], shown: -1 };
  // About 5 cm of trail each.
  for (let tries = 0; tries < 400 && best.shown < 300; tries++) {
    const ions: Parameters<IonSink>[] = [],
      seen = { electron: 0, positron: 0, alpha: 0, muon: 0 };
    flyGamma(
      {
        at: [0.05, photonTarget.y + 2 * (random() - 0.5), sourceHeight],
        direction: [1, 0, 0],
        energy: photonEnergy,
      },
      world,
      random,
      (...at) => {
        ions.push(at);
        const [x, , z, pairs, kind] = at;
        if (x > behind && z > 0.8 && z < 2.5) {
          // Weak ones curl up close by into a knot, so what gets clear of the lead counts most.
          seen[kind] += x > behind + 1.5 ? pairs : pairs / 2;
        }
      },
    );
    const shown = Math.min(seen.electron, seen.positron);
    if (shown > best.shown) {
      best = { ions, shown };
    }
  }
  best.ions.forEach((at) => ion(...at));
}
