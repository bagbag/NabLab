import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { readHeatPump } from '../model/heat-pump';
import {
  behindValve,
  circuitInputs,
  cutaway,
  heated,
  pumpMistake,
  runCircuit,
  settledCircuit,
  type Circuit,
  type PumpMistake,
  type PumpState,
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
 * A heat pump as a grid: a few dozen numbers, which the CPU moves in a fraction of a frame, and the gas in its
 * compressor and the liquid in its cold coil, which the graphics chip moves. The grid's nodes publish the temperature in °C of what the picture shows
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
    state!: PumpState;
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const read = () => {
    const { params } = current.grid,
      inputs = circuitInputs(params, circuit.litres),
      reading = readHeatPump(circuit.pump, inputs);
    mistake = pumpMistake(reading, circuit, params, mistake);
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
      propane: pump.indoor.mass + pump.outdoor.mass,
      filling: current.grid.params.filling,
      heats: heated[current.grid.params.heats],
      cold: inputs.outdoor.temperature,
      warm: inputs.indoor.temperature,
      mistake,
      drop: flow.drop(),
      indicator: flow.indicator(),
    };
  };
  const begin = () => {
    circuit = runningCircuit(current.grid.params);
    flow = createPumpFlow(read().reading);
    mistake = undefined;
    // Bubbles and droplets are there from the first picture on.
    for (let k = 0; k < 90; k++) {
      show(1 / 30);
    }
    flow.start(gas);
    pool.fill(state.reading.evaporator);
  };
  begin();
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };

  /**
   * Which reading each node shows: 0 the room's air or the water on its way in, 1 the air outside, from 2 on the propane in
   * the coils and pipes, then the water beside it and on its way out, last the compressor's metal.
   */
  let map: Readonly<{ key: string; which: Uint8Array; values: Float32Array<ArrayBuffer> }> | undefined;
  const publish = () => {
    const [nx, ny] = nodes(),
      { coil, warm, cold, width, height, valve, compressor, pipe, water } = cutaway,
      { condenser, evaporator, discharge, leaving } = state.reading,
      pieces = condenser.cells.length,
      wet = state.heats !== 'air',
      key = `${nx} ${ny} ${wet}`;
    if (map?.key !== key) {
      const which = new Uint8Array(nx * ny);
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const x = ((i + 0.5) / nx) * width,
            y = ((j + 0.5) / ny) * height,
            upper = y < valve.y,
            middle = upper ? warm : cold,
            piece = Math.floor(((coil.right - x) / (coil.right - coil.left)) * pieces);
          const metal =
            Math.hypot(x - compressor.x, y - compressor.y) < compressor.scale * compressor.housing;
          which[j * nx + i] = metal
            ? 7 + 3 * pieces
            : Math.abs(y - middle) < coil.half && piece >= 0 && piece < pieces
              ? 2 + (upper ? 0 : pieces) + piece
              : Math.abs(y - valve.y) < cold - valve.y + pipe.low && Math.abs(x - valve.x) < pipe.low
                ? 2 + 2 * pieces + (upper ? 0 : 1)
                : Math.abs(y - valve.y) < cold - valve.y + pipe.low &&
                    Math.abs(x - compressor.pipe) < pipe.low
                  ? 2 + 2 * pieces + (upper ? 2 : 3)
                  : wet && upper
                    ? Math.abs(y - warm) < water.half && piece >= 0 && piece < pieces
                      ? 6 + 2 * pieces + piece
                      : Math.abs(y - water.y) < water.pipe && x < water.in + water.pipe
                        ? 0
                        : Math.abs(y - water.y) < water.pipe && x > water.out - water.pipe
                          ? 6 + 3 * pieces
                          : 1
                    : upper
                      ? 0
                      : 1;
        }
      }
      map = { key, which, values: new Float32Array(nx * ny) };
    }
    const readings = [
      state.warm,
      state.cold,
      ...condenser.cells.map(({ temperature }) => temperature),
      ...evaporator.cells.map(({ temperature }) => temperature),
      condenser.pipes.valve.temperature,
      behindValve(state.reading).temperature,
      discharge.temperature,
      evaporator.pipes.compressor.temperature,
      ...condenser.after,
      leaving.indoor,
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
      pool.run(state.reading.evaporator, Math.min(0.1, seconds));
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
