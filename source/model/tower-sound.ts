/**
 * Three steel towers in an earthquake or a storm: their frames groan as they bend for good, panes fall out, and storeys that
 * give way come down on the next. All of it is made of the sounds of the street (rubble-sound.ts) and of the bridge.
 */
import type { BridgeKnock } from './bridge-sound';
import { cityKinds } from './city-block';
import { cityListener, cityQuarters, quarterMetres } from './rubble-sound';
import type { SceneSounding } from './scene-hearing';
import { soundSpeed, type Point } from './surroundings';
import { towerBuild } from './towers';

/** Where one listens, in metres: along the street from the picture's left edge, up from it, and before the picture. */
export const towerListener: Point = [48, 2, 70];
/** What happens to a tower, `x` metres from the picture's left edge. */
export type TowerKnock = Readonly<{
  kind: 'bend' | 'glass' | 'breaks' | 'lands';
  x: number;
  /** Joules swallowed or brought down. */
  energy: number;
}>;

/** Scene seconds that are worked out together, and those in which that is done. */
const momentSeconds = 0.15;
const workSeconds = 0.12;
const heardSeconds = 6;
/** Joints and panes that go when a storey gives way, and panes that fall out of one that bends. */
const joints = 60;
const panes = 160;
/** The street counts what lands by the density of concrete and a metre of depth. */
const concrete = 2400;
/** Joules of bending in a moment below which a frame gives without a sound. */
const groans = 3e4;

/** What a listener on the street hears, in scene seconds since the Restart. */
export function createTowerListener(listener: Point) {
  let sounds: readonly SceneSounding[] = [],
    waiting: TowerKnock[] = [],
    first = 0,
    seed = 0;
  return {
    get sounds() {
      return sounds;
    },
    /** New towers. */
    begin() {
      sounds = [];
      waiting = [];
    },
    hear(since: number, knocks: readonly TowerKnock[]) {
      if (!waiting.length) {
        first = since;
      }
      waiting.push(...knocks);
      if (!waiting.length || since - first < momentSeconds) {
        return;
      }
      const at = Math.max(first + listener[2] / soundSpeed, since + workSeconds),
        // The sounds of the street are made for one farther off, who hears less of the same.
        nearer = (cityListener / listener[2]) ** 2,
        more: SceneSounding[] = [],
        none = Array.from({ length: cityQuarters * cityKinds.length }, () => 0),
        broken = [...none],
        landed = [...none],
        add = (to: number[], x: number, kind: (typeof cityKinds)[number], amount: number) => {
          // The street's quarters lie about the place of the listener.
          const quarter = Math.floor((x - listener[0]) / quarterMetres + cityQuarters / 2);
          to[Math.max(0, Math.min(cityQuarters - 1, quarter)) * cityKinds.length + cityKinds.indexOf(kind)] +=
            amount;
        },
        bends = new Map<number, number>(),
        blows: (BridgeKnock & { after: number })[] = [];
      for (const { kind, x, energy } of waiting) {
        if (kind === 'bend') {
          bends.set(x, (bends.get(x) ?? 0) + energy);
        } else if (kind === 'glass') {
          add(broken, x, 'glass', panes);
        } else if (kind === 'breaks') {
          add(broken, x, 'steel', joints);
          add(broken, x, 'glass', panes);
          blows.push({ kind: 'tear', x, energy, length: towerBuild.height, after: 0 });
        } else {
          // All floors strike as one, before what they crush comes down.
          blows.push({ kind: 'truck', x, energy, length: towerBuild.height, after: 0 });
          const units = (nearer * energy) / concrete / towerBuild.width;
          add(landed, x, 'concrete', 0.7 * units);
          add(landed, x, 'steel', 0.2 * units);
          add(landed, x, 'glass', 0.1 * units);
        }
      }
      if ([...broken, ...landed].some((amount) => amount > 0)) {
        more.push({
          at,
          of: {
            kind: 'rubble',
            town: true,
            of: { seconds: 2 * momentSeconds, broken, landed, seed: ++seed },
          },
        });
      }
      for (const [x, energy] of bends) {
        if (energy > groans) {
          blows.push({ kind: 'bend', x, energy, length: 2 * towerBuild.height, after: 0 });
        }
      }
      if (blows.length) {
        more.push({ at, of: { kind: 'bridge', of: { listener, knocks: blows, seed: ++seed } } });
      }
      waiting = [];
      if (more.length) {
        sounds = [...sounds.filter((sound) => since - sound.at < heardSeconds), ...more];
      }
    },
  };
}
