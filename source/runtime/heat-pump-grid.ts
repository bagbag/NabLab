import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { propaneIn, readHeatPump } from '../model/heat-pump';
import {
  atValve,
  circuitInputs,
  cutaway,
  coilsOf,
  indoorKinds,
  pumpMistake,
  pumpTurn,
  runCircuit,
  settledCircuit,
  type Circuit,
  type PumpMistake,
  type PumpState,
  type PumpTurn,
} from '../model/heat-pump-scene';
import { createCoilPool, type CoilPool, type PoolPicture } from './coil-pool';
import { createCompressorGas, type CompressorGas, type GasPicture } from './compressor-gas';
import type { GridAdapter } from './grid-webgpu';
import { createPumpFlow, type PumpFlow } from './heat-pump-flow';
import type { WebGpuContext } from './webgpu-context';

/** What draws the machine (runtime/field-heat-pump.ts) and its readings. Borrowed until the grid's next advance. */
export type HeatPumpPicture = Readonly<{
  state: PumpState;
  flow: PumpFlow;
  gas: GasPicture;
  pool: PoolPicture;
}>;

const slice = 0.02;

let settled: Readonly<{ key: string; circuit: Circuit }> | undefined;
/** The machine as it stands after minutes of running with these settings: every start is from there. */
function runningCircuit(params: GridFieldObject['grid']['params']): Circuit {
  const key = JSON.stringify(params);
  if (settled?.key !== key) {
    settled = { key, circuit: settledCircuit(params) };
  }
  return structuredClone(settled.circuit);
}

/**
 * A heat pump as a grid: a few dozen numbers, which the CPU moves in a fraction of a frame, and the gas in its separator,
 * compressor and four-way valve and the liquid in its cold coil, which the graphics chip moves. The grid's nodes publish the temperature in °C of what the picture shows
 * there: propane, or the air around it.
 */
export async function createHeatPumpAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
  given?: Readonly<{ gas: CompressorGas; pool: CoilPool }>,
): Promise<GridAdapter> {
  const { gpu } = context.device,
    { gas, pool } = given ?? {
      gas: await createCompressorGas(context),
      pool: await createCoilPool(context),
    };
  let current = node,
    disposed = false,
    time = 0,
    steps = 0,
    owed = 0,
    circuit!: Circuit,
    flow!: PumpFlow,
    mistake: PumpMistake | undefined,
    turn: PumpTurn | undefined,
    state!: PumpState;
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const read = () => {
    const { params } = current.grid,
      inputs = circuitInputs(params, circuit.litres),
      reading = readHeatPump(circuit.pump, inputs);
    turn = pumpTurn(reading, params, turn);
    // While it turns round, everything is out of order and nothing is wrong.
    mistake = turn === 'turns' ? undefined : pumpMistake(reading, circuit, params, mistake);
    return { inputs, reading };
  };
  const show = (seconds: number) => {
    const { inputs, reading } = read(),
      { pump, litres } = circuit;
    flow.advance(reading, pump.speed, pump.valve, seconds, litres);
    state = {
      reading,
      speed: pump.speed,
      valve: pump.valve,
      litres,
      caught: flow.separator().level,
      propane: propaneIn(pump),
      filling: current.grid.params.filling,
      indoors: indoorKinds[current.grid.params.indoors],
      cools: !inputs.heating,
      outside: inputs.outdoor.temperature,
      inside: inputs.indoor.temperature,
      turn,
      // It is not full before one sees it.
      mistake: mistake === 'liquid' && !flow.separator().full ? 'caught' : mistake,
      drop: flow.drop(),
      indicator: flow.indicator(),
    };
  };
  const begin = () => {
    circuit = runningCircuit(current.grid.params);
    flow = createPumpFlow(read().reading);
    mistake = turn = undefined;
    // Bubbles and droplets are there from the first picture on.
    for (let k = 0; k < 90; k++) {
      show(1 / 30);
    }
    flow.start(gas);
    pool.fill(state.reading, true);
  };
  begin();
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };

  /**
   * Which reading each node shows: 0 the room's air or the water on its way in, 1 the air outside, from 2 on the propane in
   * the coils and pipes, the upper coil's first, then the water beside it and on its way out, then the four-way valve's
   * chamber with the pipe up to it, the separator with its pipes, and last the compressor's metal.
   */
  let map: Readonly<{ key: string; which: Uint8Array; values: Float32Array<ArrayBuffer> }> | undefined;
  const publish = () => {
    const [nx, ny] = nodes(),
      { coil, upper, lower, width, height, valve, compressor, fourWay, pipe, separator, water } = cutaway,
      { evaporator, discharge, leaving } = state.reading,
      both = coilsOf(state.reading),
      pieces = both[0].cells.length,
      wet = state.indoors !== 'air',
      key = `${nx} ${ny} ${wet}`;
    if (map?.key !== key) {
      const which = new Uint8Array(nx * ny);
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const x = ((i + 0.5) / nx) * width,
            y = ((j + 0.5) / ny) * height,
            above = y < valve.y,
            middle = above ? upper : lower,
            piece = Math.floor(((coil.right - x) / (coil.right - coil.left)) * pieces),
            last = 6 + 3 * pieces,
            along = (at: number) => Math.abs(x - at) < pipe.low,
            level = Math.abs(y - middle) < pipe.low,
            reaches = Math.abs(y - valve.y) < lower - valve.y + pipe.low,
            place = () => {
              if (Math.hypot(x - compressor.x, y - compressor.y) < compressor.scale * compressor.housing) {
                return last + 3;
              }
              if (Math.abs(y - middle) < coil.half && piece >= 0 && piece < pieces) {
                return 2 + (above ? 0 : pieces) + piece;
              }
              if (reaches && along(valve.x)) {
                return 2 + 2 * pieces + (above ? 0 : 1);
              }
              if (x > fourWay.left && x < fourWay.right && y > fourWay.top && y < fourWay.bottom) {
                return last + 1;
              }
              if (x > coil.right && level && x < (above ? fourWay.upper : fourWay.lower) + pipe.low) {
                return 2 + 2 * pieces + (above ? 2 : 3);
              }
              if (y > upper && y < fourWay.top && along(fourWay.upper)) {
                return 4 + 2 * pieces;
              }
              if (y > fourWay.bottom && y < lower && along(fourWay.lower)) {
                return 5 + 2 * pieces;
              }
              if (
                (x > separator.left && x < separator.right && y > separator.top && y < separator.bottom) ||
                (y > fourWay.bottom && y < separator.top && (along(fourWay.back) || along(fourWay.upper)))
              ) {
                return last + (along(fourWay.upper) && y < compressor.y ? 1 : 2);
              }
              if (!wet || !above) {
                return above ? 0 : 1;
              }
              if (Math.abs(y - upper) < water.half && piece >= 0 && piece < pieces) {
                return 6 + 2 * pieces + piece;
              }
              const inPipe = Math.abs(y - water.y) < water.pipe;
              return inPipe && x < water.in + water.pipe
                ? 0
                : inPipe && x > water.out - water.pipe
                  ? last
                  : 1;
            };
          which[j * nx + i] = place();
        }
      }
      map = { key, which, values: new Float32Array(nx * ny) };
    }
    const readings = [
      state.inside,
      state.outside,
      ...both.flatMap(({ cells }) => cells.map(({ temperature }) => temperature)),
      ...atValve(state.reading).map(({ temperature }) => temperature),
      ...both.map((own) => (own === evaporator ? own.pipes.compressor : discharge).temperature),
      ...both[0].after,
      leaving.indoor,
      discharge.temperature,
      evaporator.pipes.compressor.temperature,
      state.reading.metal,
    ];
    const { which, values } = map;
    for (let i = 0; i < which.length; i++) {
      values[i] = readings[which[i]];
    }
    return values;
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice,
    get time() {
      return steps * slice;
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
    get heatPump() {
      return { state, flow, gas: gas.picture, pool: pool.picture };
    },
    fits: (next) => next.grid.solver === 'heat-pump',
    update(next) {
      alive();
      current = next;
    },
    reserve: async () => alive(),
    release: () => undefined,
    prepareMedium: async () => alive(),
    mediumReady: () => true,
    planHeat: () => ({ apply: false, remap: false }),
    prepareAdvance: async () => alive(),
    preparePokes() {
      alive();
      return () => undefined;
    },
    poke: () => undefined,
    restart() {
      alive();
      begin();
      time = 0;
      steps = 0;
      owed = 0;
    },
    advance(seconds, outputs, offset) {
      alive();
      time += seconds;
      owed += seconds;
      const taken = Math.floor(owed / slice);
      owed -= taken * slice;
      steps += taken;
      if (taken) {
        runCircuit(circuit, current.grid.params, taken * slice);
      }
      show(Math.min(0.1, seconds));
      pool.run(state.reading, Math.min(0.1, seconds));
      gpu.queue.writeBuffer(outputs, 4 * offset, publish());
      return taken;
    },
    body: () => undefined,
    inspect() {
      alive();
      const { particles, tally, machine } = gas.inspect();
      return {
        current: particles,
        previous: gas.picture.grains,
        third: machine,
        meanSquare: gas.picture.room,
        medium: tally,
        mediumStride: 0,
      };
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        gas.dispose();
        pool.dispose();
      }
    },
  };
}
