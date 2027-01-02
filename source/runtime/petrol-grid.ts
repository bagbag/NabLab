import { signal, type ReadonlySignal } from '@preact/signals';

import { pulling, type PullCurve } from '../model/engine-pull';
import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import {
  createPetrolPlayback,
  chambersAt,
  cycleOf,
  petrolSample,
  petrolWavesKey,
} from '../model/petrol-playback';
import type { PetrolCycle, PetrolMoment, PetrolOrder } from '../model/petrol-run';
import {
  boostOf,
  camshaftOf,
  exhaustOf,
  turboOf,
  hotBulbOn,
  launchOn,
  wankelOn,
  machineOf,
  petrolHandsOf,
  petrolSettingsOf,
} from '../model/petrol-scene';
import type { PetrolShown } from '../model/petrol-shown';
import type { PetrolNoise } from '../model/petrol-sound';
import { petrolPlaces } from '../model/petrol-view';
import type { GridAdapter } from './grid-webgpu';
import { createPetrolLink } from './petrol-link';
import type { WebGpuContext } from './webgpu-context';

/** Pressure in bar over the crank's angle and the volume in litres, and where the spark jumped. */
export type PetrolCurve = Readonly<{
  pressure: Float32Array;
  volume: Float32Array;
  spark: number | undefined;
  /** The Wankel's second and third chambers, over the same angles. */
  others?: readonly Float32Array[];
}>;
/** What the desk shows beside the settings. */
export type PetrolBoard = Readonly<{
  moment: PetrolMoment;
  /** Of the last cycle, and of the last one before the settings were changed. */
  now: PetrolCurve | undefined;
  before: PetrolCurve | undefined;
  /** The dyno pull that climbs or the last one that came to its end, and the one before it. Another fuel system or boost
   * leaves them, another engine does not. */
  pulls: Readonly<{ now: PullCurve | undefined; before: PullCurve | undefined }>;
}>;
/** What draws the engine (runtime/field-petrol.ts), its desk and its sound. */
export type PetrolPicture = Readonly<{
  shown: PetrolShown;
  board: ReadonlySignal<PetrolBoard>;
  noise: PetrolNoise;
}>;

const points = 180;
function curveOf(cycle: PetrolCycle): PetrolCurve {
  const long = cycleOf(cycle.rotary),
    read = (channel: 'pressure' | 'volume', by: number) =>
      Float32Array.from(
        { length: points + 1 },
        (_, k) => by * petrolSample(cycle, channel, (long * k) / points),
      );
  return {
    pressure: read('pressure', 1e-5),
    volume: read('volume', 1e3),
    spark: cycle.spark,
    ...(cycle.rotary && {
      others: [1, 2].map((one) =>
        Float32Array.from(
          { length: points + 1 },
          (_, k) => 1e-5 * chambersAt(cycle.rotary, (long * k) / points)[one]!.pressure,
        ),
      ),
    }),
  };
}

export function createPetrolAdapter(context: WebGpuContext, node: GridFieldObject): GridAdapter {
  const { gpu } = context.device,
    link = createPetrolLink(petrolSettingsOf(node.grid.params));
  let current = node,
    disposed = false,
    time = 0,
    playback = createPetrolPlayback(),
    now: PetrolCurve | undefined,
    before: PetrolCurve | undefined,
    waves: ReturnType<typeof link.waves>,
    /** What one sets that changes the curve, and when it last changed. */
    set = '',
    changedAt = 0,
    /** The last pull that was done and the one before it, and its number in this run. */
    pulls: PetrolBoard['pulls'] = { now: undefined, before: undefined },
    pulled = 0;
  const board = signal<PetrolBoard>({ moment: link.moment, now, before, pulls });
  const placesOf = ({ params }: GridFieldObject['grid']) =>
    petrolPlaces(
      machineOf(params),
      hotBulbOn(params) ? 'bulb' : wankelOn(params) ? 'wankel' : 'petrol',
      boostOf(params),
    );
  let places = placesOf(node.grid);
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const takes = (cycle: PetrolCycle) => {
    playback.take(cycle);
    now = curveOf(cycle);
  };
  const picture = (): PetrolPicture => {
    const { moment } = link;
    return {
      shown: playback.shown(
        moment,
        petrolHandsOf(current.grid.params),
        // The third is a look at its fuel's part or at what boosts it, which the carburettor's engine cannot have.
        (['chamber', 'engine', moment.boost ? 'boost' : 'carburettor'] as const)[current.grid.params.stand!]!,
        waves,
        {
          machine: machineOf(current.grid.params),
          camshaft: camshaftOf(current.grid.params),
          flywheel: current.grid.params.flywheel!,
          exhaustPipes: exhaustOf(current.grid.params),
          turbo: turboOf(current.grid.params),
          hold: current.grid.params.brake === 1 || pulling(moment),
          load: launchOn(current.grid.params) ? 0 : current.grid.params.load!,
        },
      ),
      board,
      noise: {
        machine: machineOf(current.grid.params),
        bulb: hotBulbOn(current.grid.params),
        rotary: wankelOn(current.grid.params),
        rpm: moment.rpm,
        cranking: moment.state === 'cranking',
        places,
        heard: link.heard,
      },
    };
  };
  /** A stopped, unharmed engine as the desk now has it, and nothing kept of the one before. */
  const startAnew = () => {
    playback = createPetrolPlayback();
    places = placesOf(current.grid);
    now = before = waves = undefined;
    link.start(petrolSettingsOf(current.grid.params));
    pulled = 0;
    board.value = { moment: link.moment, now, before, pulls };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: 1 / 30,
    get time() {
      return time;
    },
    get nodes() {
      return nodes();
    },
    band: 0,
    halted: false,
    get since() {
      return time;
    },
    crank: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get petrol() {
      return picture();
    },
    fits: ({ grid }) => grid.solver === 'petrol',
    update(next) {
      alive();
      const other = (['machine', 'feed', 'boost', 'camshaft', 'springs'] as const).some(
        (key) => next.grid.params[key] !== current.grid.params[key],
      );
      if (next.grid.params.machine !== current.grid.params.machine) {
        pulls = { now: undefined, before: undefined };
      }
      current = next;
      // Another engine, fuel system, boost, camshaft or valve springs: a stopped engine, and nothing shown
      // of the last.
      if (other) {
        startAnew();
      }
    },
    reserve: async () => alive(),
    release: () => undefined,
    prepareMedium: async () => alive(),
    mediumReady: () => true,
    planHeat: () => ({ apply: false, remap: false }),
    prepareAdvance: async () => alive(),
    preparePokes: () => () => undefined,
    poke: () => undefined,
    trigger(event) {
      alive();
      link.order(event as PetrolOrder);
    },
    restart() {
      alive();
      time = 0;
      pulls = { now: undefined, before: undefined };
      startAnew();
    },
    advance(seconds, outputs, offset) {
      alive();
      time += seconds;
      const { params } = current.grid,
        settings = petrolSettingsOf(params),
        changed = [
          settings.throttle,
          settings.boost !== 'none' && settings.boostLimit,
          settings.boost === 'turbo' && Object.values(settings.turbo),
          settings.sparkOwn && settings.spark,
          settings.mixtureOwn && settings.mixture,
          settings.carburettor?.choke,
          settings.carburettor?.screw,
          settings.carburettor?.tap,
          settings.carburettor?.pump,
          settings.direct?.start,
          settings.direct?.pressure,
          settings.compression,
          settings.unlimited,
          settings.octane,
          settings.launch ?? (settings.hold ? settings.speed : -settings.load),
          settings.antiLag,
          settings.flywheel,
          settings.diesel?.startOwn && settings.diesel.start,
          settings.diesel?.injection,
          settings.diesel?.compression,
          settings.diesel?.glow,
          settings.diesel?.cold,
        ].join();
      if (changed !== set) {
        // The faint curve stays from before the whole adjustment, not from its last small step.
        before = set && time - changedAt > 1 ? now : before;
        changedAt = time;
        set = changed;
      }
      link.advance(seconds, settings);
      const cycle = link.take(),
        { moment } = link;
      if (cycle) {
        takes(cycle);
      }
      playback.advance(seconds, moment.rpm, params.slow!);
      const shown = playback.cycle;
      waves = shown?.knock ? link.waves(petrolWavesKey(shown), shown.knock.from) : undefined;
      const { pull } = moment;
      if (pull?.state === 'done' && pull.number !== pulled) {
        pulled = pull.number;
        pulls = pull.curve ? { now: pull.curve, before: pulls.now } : pulls;
      }
      board.value = {
        moment,
        now,
        before,
        // The one under way stands before the last one that was done.
        pulls: pulling(moment) && pull?.curve ? { now: pull.curve, before: pulls.now } : pulls,
      };
      const [nx, ny] = nodes();
      gpu.queue.writeBuffer(
        outputs,
        4 * offset,
        new Float32Array(nx * ny).fill((shown ? petrolSample(shown, 'heat', 0) : 293) - 273.15),
      );
      return 1;
    },
    body: () => undefined,
    inspect() {
      throw Error('A petrol engine keeps no state on the GPU');
    },
    dispose() {
      disposed = true;
      link.dispose();
    },
  };
}
