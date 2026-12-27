/**
 * Three steel towers in an earthquake or a storm: their frames groan as they bend for good, panes fall out, and storeys that
 * give way come down on the next. All of it is made of the sounds of the street (rubble-sound.ts) and of the bridge.
 */
import { bridgeListener, nearestKnock, type BridgeKnock } from './bridge-sound';
import { cityKinds } from './city-block';
import type { MicrophonePlace } from './microphone';
import { cityListener, cityQuarters, nearer, quarterMetres } from './rubble-sound';
import type { SceneSounding } from './scene-hearing';
import { soundSpeed } from './surroundings';
import { towerBuild } from './towers';

/** Where one listens at first, in metres: along the street from the picture's left edge, up from it, and before the picture. */
export const towerListener: MicrophonePlace = { x: 48, y: 2, away: 70 };
/** Metres from the picture's left edge to the middle of the street's quarters: each tower stands in the middle of one. */
const quartersMiddle = 57;
/**
 * How much louder than those of the bridge and of the falling city the sounds are at first; from there on they get louder
 * and softer as those do. What lands is a small part of what a street brings down.
 */
const loud = {
  blows: bridgeListener.away / towerListener.away / nearer(towerListener.away, bridgeListener.away),
  rubble: 1 / nearer(towerListener.away),
  lands: (cityListener / towerListener.away) ** 2,
};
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
export function createTowerListener() {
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
    /** `listener` is where one listens now. */
    hear(since: number, knocks: readonly TowerKnock[], listener: MicrophonePlace) {
      if (!waiting.length) {
        first = since;
      }
      waiting.push(...knocks);
      if (!waiting.length || since - first < momentSeconds) {
        return;
      }
      const at = Math.max(first + nearestKnock(listener, waiting) / soundSpeed, since + workSeconds),
        more: SceneSounding[] = [],
        none = Array.from({ length: cityQuarters * cityKinds.length }, () => 0),
        broken = [...none],
        landed = [...none],
        add = (to: number[], x: number, kind: (typeof cityKinds)[number], amount: number) => {
          const quarter = Math.floor((x - quartersMiddle) / quarterMetres + cityQuarters / 2);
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
          const units = (loud.lands * energy) / concrete / towerBuild.width;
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
            from: { ...listener, x: listener.x - quartersMiddle },
            of: { seconds: 2 * momentSeconds, broken, landed, seed: ++seed, loud: loud.rubble },
          },
        });
      }
      for (const [x, energy] of bends) {
        if (energy > groans) {
          blows.push({ kind: 'bend', x, energy, length: 2 * towerBuild.height, after: 0 });
        }
      }
      if (blows.length) {
        more.push({
          at,
          of: { kind: 'bridge', of: { listener, knocks: blows, seed: ++seed, loud: loud.blows } },
        });
      }
      waiting = [];
      if (more.length) {
        sounds = [...sounds.filter((sound) => since - sound.at < heardSeconds), ...more];
      }
    },
  };
}
