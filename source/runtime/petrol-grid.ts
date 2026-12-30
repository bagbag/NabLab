import { signal, type ReadonlySignal } from '@preact/signals';

import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { createPetrolPlayback, petrolSample, petrolWavesKey } from '../model/petrol-playback';
import type { PetrolCycle, PetrolMoment, PetrolOrder } from '../model/petrol-run';
import { petrolDriveSettingsOf, petrolHandsOf, petrolSettingsOf } from '../model/petrol-scene';
import type { PetrolShown } from '../model/petrol-shown';
import { petrolPipe, petrolTable, type PetrolNoise } from '../model/petrol-sound';
import type { GridAdapter } from './grid-webgpu';
import { createPetrolLink } from './petrol-link';
import type { WebGpuContext } from './webgpu-context';

/** Pressure in bar over the crank's angle and the volume in litres, and where the spark jumped. */
export type PetrolCurve = Readonly<{
  pressure: Float32Array;
  volume: Float32Array;
  spark: number | undefined;
}>;
/** What the desk shows beside the settings. */
export type PetrolBoard = Readonly<{
  moment: PetrolMoment;
  /** Of the last cycle, and of the last one before the settings were changed. */
  now: PetrolCurve | undefined;
  before: PetrolCurve | undefined;
  /** How many times slower than true the picture shows. */
  slow: number;
}>;
/** What draws the engine (runtime/field-petrol.ts), its desk and its sound. */
export type PetrolPicture = Readonly<{
  shown: PetrolShown;
  board: ReadonlySignal<PetrolBoard>;
  noise: PetrolNoise;
}>;

const points = 180,
  quiet = { exhaustHeat: 293, bang: { angle: 0, fuel: 0 } };
function curveOf(cycle: PetrolCycle): PetrolCurve {
  const read = (channel: 'pressure' | 'volume', by: number) =>
    Float32Array.from(
      { length: points + 1 },
      (_, k) => by * petrolSample(cycle, channel, (4 * Math.PI * k) / points),
    );
  return { pressure: read('pressure', 1e-5), volume: read('volume', 1e3), spark: cycle.spark };
}

export function createPetrolAdapter(context: WebGpuContext, node: GridFieldObject): GridAdapter {
  const { gpu } = context.device,
    link = createPetrolLink(petrolSettingsOf(node.grid.params), petrolDriveSettingsOf(node.grid.params)),
    exhaust = new Float32Array(petrolTable),
    intake = new Float32Array(petrolTable),
    pressure = new Float32Array(petrolTable);
  let current = node,
    disposed = false,
    time = 0,
    playback = createPetrolPlayback(),
    knock = { angle: 0, swing: 0 },
    /** Of the last cycle, for the sound. */
    fired = quiet,
    /** Started, and no whole cycle of this start yet: the sound has no tables, and the starter's whine goes on. */
    awaits = false,
    cranking = false,
    now: PetrolCurve | undefined,
    before: PetrolCurve | undefined,
    waves: ReturnType<typeof link.waves>,
    /** What one sets that changes the curve, and when it last changed. */
    set = '',
    changedAt = 0;
  const board = signal<PetrolBoard>({ moment: link.moment, now, before, slow: playback.slow });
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
    for (let k = 0; k < petrolTable; k++) {
      const angle = (4 * Math.PI * k) / petrolTable;
      exhaust[k] = petrolSample(cycle, 'exhaust', angle);
      intake[k] = petrolSample(cycle, 'intake', angle);
      pressure[k] = petrolSample(cycle, 'pressure', angle);
    }
    fired = { exhaustHeat: cycle.exhaustHeat, bang: cycle.bang ?? quiet.bang };
    awaits = false;
    knock = cycle.knock ?? { angle: 0, swing: 0 };
  };
  const picture = (): PetrolPicture => {
    const { moment } = link;
    return {
      shown: playback.shown(
        moment,
        petrolHandsOf(current.grid.params),
        (['chamber', 'engine', 'carburettor'] as const)[current.grid.params.stand!]!,
        waves,
      ),
      board,
      // A copy of the tables goes on to the sound's thread with each picture.
      noise: {
        rpm: moment.rpm,
        cranking: moment.state === 'cranking' || (moment.state === 'running' && awaits),
        exhaust,
        intake,
        pressure,
        ...fired,
        pipe: { ...petrolPipe, tail: current.grid.params.tailpipe! },
        muffling: current.grid.params.muffling!,
        knock: moment.state === 'off' ? { angle: 0, swing: 0 } : { angle: knock.angle, swing: knock.swing },
      },
    };
  };
  /** A stopped, unharmed engine as the desk now has it, and nothing kept of the one before. */
  const startAnew = () => {
    playback = createPetrolPlayback();
    now = before = waves = undefined;
    exhaust.fill(0);
    intake.fill(0);
    pressure.fill(0);
    knock = { angle: 0, swing: 0 };
    fired = quiet;
    awaits = cranking = false;
    link.start(petrolSettingsOf(current.grid.params), petrolDriveSettingsOf(current.grid.params));
    board.value = { moment: link.moment, now, before, slow: playback.slow };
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
      const other =
        next.grid.params.engine !== current.grid.params.engine ||
        next.grid.params.carburettor !== current.grid.params.carburettor;
      current = next;
      // The other engine, or its other fuel system: a stopped one, and nothing shown of the last.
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
      startAnew();
    },
    advance(seconds, outputs, offset) {
      alive();
      time += seconds;
      const { params } = current.grid,
        settings = petrolSettingsOf(params),
        changed = [
          settings.throttle,
          settings.sparkOwn && settings.spark,
          settings.mixtureOwn && settings.mixture,
          settings.carburettor?.choke,
          settings.carburettor?.screw,
          settings.carburettor?.tap,
          settings.carburettor?.pump,
          settings.compression,
          settings.octane,
          settings.hold ? settings.speed : -settings.load,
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
      link.advance(seconds, settings, petrolDriveSettingsOf(params));
      const cycle = link.take(),
        { moment } = link;
      awaits ||= moment.state === 'cranking' && !cranking;
      cranking = moment.state === 'cranking';
      if (cycle) {
        takes(cycle);
      }
      playback.advance(seconds, moment.rpm > 0, params.slow_own ? params.slow : undefined);
      const shown = playback.cycle;
      waves = shown?.knock ? link.waves(petrolWavesKey(shown), shown.knock.from) : undefined;
      board.value = { moment, now, before, slow: playback.slow };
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
