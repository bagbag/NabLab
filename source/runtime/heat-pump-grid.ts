import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { propaneAt, propaneIn, readHeatPump } from '../model/heat-pump';
import {
  atTurner,
  atValve,
  circuitInputs,
  cutaway,
  coilsOf,
  fromTank,
  heatTank,
  indoorsOf,
  inSeason,
  pumpMistake,
  pumpTurn,
  runCircuit,
  seasonFrom,
  settledCircuit,
  simplified,
  stageOf,
  type Circuit,
  type PumpMistake,
  type PumpState,
  type PumpTurn,
  type Season,
} from '../model/heat-pump-scene';
import { createCoilPool, type CoilPool, type PoolPicture } from './coil-pool';
import { createCompressorGas, type CompressorGas, type GasPicture } from './compressor-gas';
import type { GridAdapter } from './grid-webgpu';
import { createPumpFlow, type PumpFlow } from './heat-pump-flow';
import { createHeatTank, type HeatTank, type TankPicture } from './heat-tank';
import type { WebGpuContext } from './webgpu-context';

/** What draws the machine (runtime/field-heat-pump.ts) and its readings. Borrowed until the grid's next advance. */
export type HeatPumpPicture = Readonly<{
  state: PumpState;
  flow: PumpFlow;
  gas: GasPicture;
  pool: PoolPicture;
  tank: TankPicture | undefined;
}>;

const slice = 0.02,
  /** kg/s that still count as gas that comes in by the branch. */
  leastInjected = 2e-5,
  /** Readings of the tank's water from top to bottom, for the nodes on it. */
  tankRows = 32;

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
  given?: Readonly<{ gas: CompressorGas; pool: CoilPool; tank: HeatTank }>,
): Promise<GridAdapter> {
  const { gpu } = context.device,
    { gas, pool, tank } = given ?? {
      gas: await createCompressorGas(context),
      pool: await createCoilPool(context),
      // It stands still while the machine heats something else.
      tank: await createHeatTank(context),
    };
  let current = node,
    /** Litres that the tap has drawn. */
    poured = 0,
    disposed = false,
    time = 0,
    steps = 0,
    owed = 0,
    circuit!: Circuit,
    /** The same machine without gas injection, which runs along to tell what that brings. */
    without: Circuit | undefined,
    flow!: PumpFlow,
    mistake: PumpMistake | undefined,
    turn: PumpTurn | undefined,
    /** On the way from one season to the other. */
    season: Season | undefined,
    state!: PumpState;
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const asked = (node = current) => simplified(node.grid.params),
    tanked = (node: GridFieldObject) => indoorsOf(asked(node)) === 'tank';
  const aims = () => (tanked(current) ? fromTank(asked(), tank.news().drawn) : asked());
  /** The settings as the machine has them: with a tank its water comes from there. */
  const settings = () => inSeason(aims(), season);
  const read = () => {
    const params = settings(),
      inputs = circuitInputs(params, circuit.litres),
      { injection, ...rest } = readHeatPump(circuit.pump, inputs),
      reading = {
        ...rest,
        // Switched off it goes on until the branch is empty.
        injection:
          injection && (inputs.injection || injection.injected > leastInjected) ? injection : undefined,
      };
    turn = pumpTurn(reading, params, turn);
    // While it turns round, everything is out of order and nothing is wrong.
    mistake = turn && turn !== 'waits' ? undefined : pumpMistake(reading, circuit, params, mistake);
    return { inputs, reading };
  };
  const injects = () => circuitInputs(asked(), 0).injection;
  /** What the machine without injection does, or undefined while there is none. */
  const compared = () =>
    without && readHeatPump(without.pump, circuitInputs({ ...settings(), injection: 0 }, without.litres));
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
      filling: asked().filling,
      indoors: indoorsOf(asked()),
      tank: tanked(current)
        ? {
            rows: tank.news().rows,
            warmest: tank.news().tapped,
            open: current.grid.params.tap > 0,
            poured,
            gap: current.grid.params.coil > 0 ? tank.news().gap : undefined,
          }
        : undefined,
      without: compared(),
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
    if (tanked(current)) {
      tank.fill();
    }
    season = undefined;
    circuit = runningCircuit(settings());
    without = injects() ? settledCircuit({ ...settings(), injection: 0 }) : undefined;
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
   * chamber with the pipe up to it, the separator with its pipes, the compressor's metal, three of the branch for
   * injection, and last the tank's rows.
   */
  let map: Readonly<{ key: string; which: Uint8Array; values: Float32Array<ArrayBuffer> }> | undefined;
  const publish = () => {
    const [nx, ny] = nodes(),
      {
        coil,
        upper,
        lower,
        valve,
        compressor,
        fourWay,
        pipe,
        separator,
        water,
        tank: vessel,
        injection,
      } = cutaway,
      stage = stageOf(state.indoors),
      { evaporator, condenser, discharge, leaving, beforeValve, injection: branch } = state.reading,
      both = coilsOf(state.reading),
      pieces = both[0].cells.length,
      wet = state.indoors !== 'air',
      { straight } = state.reading,
      /** The pipe to the lower coil. */
      down = straight ? fourWay.upper : fourWay.lower,
      key = `${nx} ${ny} ${state.indoors} ${!!branch} ${straight}`;
    if (map?.key !== key) {
      const which = new Uint8Array(nx * ny);
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const x = stage.x + ((i + 0.5) / nx) * stage.width,
            y = stage.y + ((j + 0.5) / ny) * stage.height,
            above = y < valve.y,
            middle = above ? upper : lower,
            piece = Math.floor(((coil.right - x) / (coil.right - coil.left)) * pieces),
            last = 6 + 3 * pieces,
            along = (at: number) => Math.abs(x - at) < pipe.low,
            level = Math.abs(y - middle) < pipe.low,
            reaches = Math.abs(y - valve.y) < lower - valve.y + pipe.low,
            near = (from: number, to: number) => Math.abs(from - to) < water.pipe,
            inPipe = near(y, water.y),
            place = () => {
              if (state.tank && x > vessel.left && x < vessel.right && y > vessel.top && y < vessel.bottom) {
                return last + 7 + Math.floor(((y - vessel.top) / (vessel.bottom - vessel.top)) * tankRows);
              }
              if (Math.hypot(x - compressor.x, y - compressor.y) < compressor.scale * compressor.housing) {
                return last + 3;
              }
              if (Math.abs(y - middle) < coil.half && piece >= 0 && piece < pieces) {
                return 2 + (above ? 0 : pieces) + piece;
              }
              if (branch) {
                // Its double pipe and the liquid behind that, and its pipe to the compressor.
                const { jacket, pipe: level, down, half } = injection,
                  beside = Math.abs(x - valve.x) - jacket.inside;
                if (above && y > jacket.top && Math.abs(x - valve.x) < jacket.half + jacket.wall) {
                  return last + (y > jacket.bottom || beside < 0 ? 4 : 5);
                }
                if (
                  (Math.abs(y - level) < half + injection.wall && x > valve.x && x < down) ||
                  (Math.abs(x - down) < half + injection.wall && y > level && above)
                ) {
                  return last + 6;
                }
              }
              if (reaches && along(valve.x)) {
                return 2 + 2 * pieces + (above ? 0 : 1);
              }
              if (
                !straight &&
                x > fourWay.left &&
                x < fourWay.right &&
                y > fourWay.top &&
                y < fourWay.bottom
              ) {
                return last + 1;
              }
              if (x > coil.right && level && x < (above ? fourWay.upper : down) + pipe.low) {
                return 2 + 2 * pieces + (above ? 2 : 3);
              }
              if (y > upper && y < (straight ? compressor.y : fourWay.top) && along(fourWay.upper)) {
                return 4 + 2 * pieces;
              }
              if (y > (straight ? compressor.y : fourWay.bottom) && y < lower && along(down)) {
                return 5 + 2 * pieces;
              }
              if (
                !straight &&
                ((x > separator.left && x < separator.right && y > separator.top && y < separator.bottom) ||
                  (y > fourWay.bottom && y < separator.top && (along(fourWay.back) || along(fourWay.upper))))
              ) {
                return last + (along(fourWay.upper) && y < compressor.y ? 1 : 2);
              }
              if (state.tank) {
                // The way from its bottom over the machine to the pump, and the way back into its pipe with the slots.
                const enters = vessel.left + vessel.slots;
                if (
                  (near(x, vessel.riser) && y > vessel.over && y < vessel.bottom) ||
                  (near(y, vessel.over) && x > vessel.down && x < vessel.riser) ||
                  (near(x, vessel.down) && y > vessel.over && y < water.y)
                ) {
                  return 0;
                }
                if (near(x, enters) && y > water.y && y < vessel.top) {
                  return last;
                }
                if (inPipe && (x < vessel.down || x > enters)) {
                  return 1;
                }
              }
              if (!wet || !above) {
                return above ? 0 : 1;
              }
              if (Math.abs(y - upper) < water.half && piece >= 0 && piece < pieces) {
                return 6 + 2 * pieces + piece;
              }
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
      ...atTurner(state.reading).map(({ temperature }) => temperature),
      ...both[0].after,
      leaving.indoor,
      discharge.temperature,
      evaporator.pipes.compressor.temperature,
      state.reading.metal,
      ...(branch
        ? [
            propaneAt(condenser.pressure, beforeValve).temperature,
            branch.boiling,
            branch.boiling + Math.max(0, branch.superheat),
          ]
        : [0, 0, 0]),
      ...(state.tank
        ? Array.from(
            { length: tankRows },
            (_, k) => state.tank!.rows[((k + 0.5) * heatTank.cells[1]) / tankRows],
          )
        : []),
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
      return { state, flow, gas: gas.picture, pool: pool.picture, tank: state.tank && tank.picture };
    },
    fits: (next) => next.grid.solver === 'heat-pump',
    update(next) {
      alive();
      const filled = tanked(current),
        other = current.grid.params.simple !== next.grid.params.simple,
        was = current.grid.params.season !== next.grid.params.season && settings();
      current = next;
      if (was) {
        season = seasonFrom(was, aims());
      }
      if (other) {
        // The simple machine and the full one are two: the other stands there running.
        begin();
      } else if (!filled && tanked(next)) {
        tank.fill();
      }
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
        without = injects() ? (without ?? structuredClone(circuit)) : undefined;
        if (season) {
          season = { ...season, since: season.since + taken * slice };
        }
        runCircuit(circuit, settings(), taken * slice);
        if (without) {
          runCircuit(without, { ...settings(), injection: 0 }, taken * slice);
        }
      }
      if (tanked(current)) {
        const { reading } = read(),
          draws = current.grid.params.tap * heatTank.draws;
        tank.run(
          {
            // Turned round, it takes heat out of it.
            heat: reading.heating ? reading.heatOut : -reading.heatIn,
            flow: circuit.litres,
            draws,
            coiled: current.grid.params.coil > 0,
          },
          taken * slice,
        );
        poured += (draws * taken * slice) / 60;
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
        tank.dispose();
      }
    },
  };
}
