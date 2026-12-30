import type { EngineHeard } from '../model/engine-ear';
import { createPetrolRun, type PetrolCycle, type PetrolMoment, type PetrolOrder, type PetrolSettings } from '../model/petrol-run'; // prettier-ignore
import type { PetrolWaves } from '../model/petrol-waves';
import type { PetrolWavesAnswer, PetrolWavesAsk } from './petrol-waves-worker';
import type { PetrolAnswer, PetrolAsk } from './petrol-worker';

/** Stretches of a thirtieth of a second that are kept for the sound: a picture that comes later than all of them has
 * missed some. */
const stretches = 12;

/** The page's side of the petrol engine: tells orders and settings, asks for time, and has what came last. */
export function createPetrolLink(first: PetrolSettings) {
  const worker = new Worker(new URL('./petrol-worker.ts', import.meta.url), { type: 'module' }),
    rings = new Worker(new URL('./petrol-waves-worker.ts', import.meta.url), { type: 'module' }),
    ask = (what: PetrolAsk) => worker.postMessage(what);
  let run = 0,
    /** Seconds not yet asked for, and whether an ask is under way. */
    owed = 0,
    asked = false,
    failed: string | undefined,
    moment: PetrolMoment = createPetrolRun(first).moment,
    cycle: PetrolCycle | undefined,
    /** The last stretches for the sound, each kept as long as it may still be of use. */
    heard: readonly EngineHeard[] = [],
    working: string | undefined;
  /** The waves worked out last: in free running the speed moves between a few keys. */
  const known = new Map<string, PetrolWaves | undefined>();
  worker.onmessage = ({ data }: MessageEvent<PetrolAnswer>) => {
    asked = false;
    if (data.run === run) {
      moment = data.moment;
      cycle = data.cycle ?? cycle;
      heard = data.heard ? [...heard, data.heard].slice(-stretches) : heard;
    }
  };
  worker.onerror = (event) => (failed = event.message);
  rings.onmessage = ({ data }: MessageEvent<PetrolWavesAnswer>) => {
    working = undefined;
    known.set(data.key, data.waves);
    if (known.size > 6) {
      known.delete(known.keys().next().value!);
    }
  };
  rings.onerror = (event) => (failed = event.message);
  const start = (settings: PetrolSettings) => {
    run++;
    owed = 0;
    cycle = undefined;
    heard = [];
    moment = createPetrolRun(settings).moment;
    ask({ do: 'start', run, settings });
  };
  start(first);
  return {
    start,
    order: (order: PetrolOrder) => ask({ do: 'order', order }),
    /** The engine moves on 30 times a second, so it is not asked more often. */
    advance(seconds: number, settings: PetrolSettings) {
      if (failed) {
        throw Error(`The petrol engine's worker failed: ${failed}`);
      }
      owed = Math.min(owed + seconds, 0.5);
      if (!asked && owed >= 1 / 31) {
        asked = true;
        ask({ do: 'advance', seconds: owed, settings });
        owed = 0;
      }
    },
    get moment() {
      return moment;
    },
    get heard() {
      return heard;
    },
    /** A cycle that has not been taken yet. */
    take() {
      const taken = cycle;
      cycle = undefined;
      return taken;
    },
    /** The waves for `key`, once they are worked out; asks for them meanwhile. */
    waves(key: string, from: PetrolWavesAsk['from']): PetrolWaves | undefined {
      if (known.has(key)) {
        return known.get(key);
      }
      if (working === undefined) {
        working = key;
        rings.postMessage({ key, from } satisfies PetrolWavesAsk);
      }
      return undefined;
    },
    dispose() {
      worker.terminate();
      rings.terminate();
    },
  };
}
