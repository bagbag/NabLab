import type { GridFieldObject } from '../model/field-document';
import { defaultGridDefinition, gridLattice } from '../model/grid-field';
import {
  compressorKinds,
  readHeatPump,
  restingHeatPump,
  stepHeatPump,
  type HeatPump,
  type HeatPumpInputs,
} from '../model/heat-pump';
import {
  behindValve,
  cutaway,
  pumpMistake,
  type PumpMistake,
  type PumpState,
} from '../model/heat-pump-scene';
import type { GridAdapter } from './grid-webgpu';
import { createPumpFlow, type PumpFlow } from './heat-pump-flow';
import type { WebGpuContext } from './webgpu-context';

/** What draws the machine (runtime/field-heat-pump.ts) and its readings. Borrowed until the grid's next advance. */
export type HeatPumpPicture = Readonly<{ state: PumpState; flow: PumpFlow }>;

const slice = 0.02;

const inputsOf = ({ params }: GridFieldObject['grid']): HeatPumpInputs => ({
  outdoor: { temperature: params.cold, flow: 1, medium: 'air' },
  indoor: { temperature: params.warm, flow: 1, medium: 'air' },
  heating: true,
  compressor: compressorKinds[params.compressor],
  speed: params.speed,
  ...(params.auto === 0 && { valve: params.valve }),
});

let settled: HeatPump | undefined;
/** The untouched machine as it stands after minutes of running. Every start is from there, so what a setting does shows. */
function runningPump(): HeatPump {
  if (!settled) {
    const inputs = inputsOf(defaultGridDefinition('heat-pump'));
    settled = restingHeatPump(inputs.outdoor.temperature, inputs.indoor.temperature);
    stepHeatPump(settled, inputs, 200);
  }
  return structuredClone(settled);
}

/**
 * A heat pump as a grid: a few dozen numbers, which the CPU moves in a fraction of a frame. The grid's nodes publish
 * the temperature in °C of what the picture shows there: propane, or the air around it.
 */
export function createHeatPumpAdapter(context: WebGpuContext, node: GridFieldObject): GridAdapter {
  const { gpu } = context.device;
  let current = node,
    disposed = false,
    time = 0,
    steps = 0,
    owed = 0,
    pump!: HeatPump,
    flow!: PumpFlow,
    mistake: PumpMistake | undefined,
    state!: PumpState;
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const read = () => {
    const inputs = inputsOf(current.grid),
      reading = readHeatPump(pump, inputs);
    mistake = pumpMistake(reading, pump.speed, mistake);
    return { inputs, reading };
  };
  const show = (seconds: number) => {
    const { inputs, reading } = read();
    flow.advance(reading, pump.speed, pump.valve, seconds);
    state = {
      reading,
      speed: pump.speed,
      valve: pump.valve,
      cold: inputs.outdoor.temperature,
      warm: inputs.indoor.temperature,
      mistake,
      drop: flow.drop(),
    };
  };
  const begin = () => {
    pump = runningPump();
    flow = createPumpFlow(read().reading);
    mistake = undefined;
    // Bubbles and droplets are there from the first picture on.
    for (let k = 0; k < 90; k++) {
      show(1 / 30);
    }
  };
  begin();
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };

  /** Which reading each node shows: 0 the warm air, 1 the cold air, from 2 on the propane in the coils and pipes. */
  let map:
    | Readonly<{ nodes: readonly [number, number]; which: Uint8Array; values: Float32Array<ArrayBuffer> }>
    | undefined;
  const publish = () => {
    const [nx, ny] = nodes(),
      { coil, warm, cold, width, height, valve, compressor, pipe } = cutaway,
      { condenser, evaporator, discharge } = state.reading,
      pieces = condenser.cells.length;
    if (map?.nodes[0] !== nx || map.nodes[1] !== ny) {
      const which = new Uint8Array(nx * ny);
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const x = ((i + 0.5) / nx) * width,
            y = ((j + 0.5) / ny) * height,
            upper = y < valve.y,
            middle = upper ? warm : cold,
            piece = Math.floor(((coil.right - x) / (coil.right - coil.left)) * pieces);
          which[j * nx + i] =
            Math.abs(y - middle) < coil.half && piece >= 0 && piece < pieces
              ? 2 + (upper ? 0 : pieces) + piece
              : Math.abs(y - valve.y) < cold - valve.y + pipe.low && Math.abs(x - valve.x) < pipe.low
                ? 2 + 2 * pieces + (upper ? 0 : 1)
                : Math.abs(y - valve.y) < cold - valve.y + pipe.low &&
                    Math.abs(x - compressor.pipe) < pipe.low
                  ? 2 + 2 * pieces + (upper ? 2 : 3)
                  : upper
                    ? 0
                    : 1;
        }
      }
      map = { nodes: [nx, ny], which, values: new Float32Array(nx * ny) };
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
    struck: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get heatPump() {
      return { state, flow };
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
        stepHeatPump(pump, inputsOf(current.grid), taken * slice);
      }
      show(Math.min(0.1, seconds));
      gpu.queue.writeBuffer(outputs, 4 * offset, publish());
      return taken;
    },
    body: () => undefined,
    inspect() {
      throw Error('A heat pump keeps no state on the GPU');
    },
    dispose() {
      disposed = true;
    },
  };
}
