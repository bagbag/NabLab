import pumpWgsl from '../fields/field-heat-pump.wgsl?raw';
import {
  chamberAt,
  circledTo,
  crownAt,
  cylinder,
  grooveDepth,
  roomGas,
  spirals,
  wheel,
} from '../model/compressor-rooms';
import { compressorKinds, heatPumpMachine } from '../model/heat-pump';
import { behindValve, cutaway, heatColours, pressureColours } from '../model/heat-pump-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { poolSize } from './coil-pool';
import type { GasPicture } from './compressor-gas';
import { gasPlaces } from './compressor-metal';
import { composeSceneFormat } from './field-compose';
import { grainFloats, levelColumns, liquidHeight, mostGrains } from './heat-pump-flow';
import type { HeatPumpPicture } from './heat-pump-grid';
import type { WebGpuContext } from './webgpu-context';

/** A machine to draw: its first node in the world and the steps to the next one along x and y. */
export type FieldHeatPump = HeatPumpPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    /** Propane's colour is its pressure, else its temperature. */
    byPressure: boolean;
  }>;

const { coil, valve, compressor, pipe, warm, cold, casing, water, fans, heat } = cutaway,
  { cells } = heatPumpMachine,
  /** Pieces of air on their way through each side. */
  airs = 420,
  vector = (...values: readonly number[]) =>
    `vec${values.length}f(${values.map((value) => value.toFixed(3)).join(', ')})`;
const colours = (name: string, stops: readonly (readonly [number, number, number, number])[]) =>
  `const ${name}_COUNT = ${stops.length};
const ${name} = array<vec4f, ${stops.length}>(${stops
    .map(
      ([at, ...rgb]) => `vec4f(${at.toFixed(3)}, ${rgb.map((part) => (part / 255).toFixed(4)).join(', ')})`,
    )
    .join(', ')});`;
const constants = [
  `const CELLS = ${2 * cells};`,
  `const COLUMNS = ${levelColumns};`,
  `const PIECES = ${cells}.0;`,
  `const POOL = vec2i(${poolSize.join(', ')});`,
  `const COIL = ${vector(coil.left, coil.right)};`,
  `const HALF = ${coil.half}.0;`,
  `const WALL = ${coil.wall}.0;`,
  `const FIN = ${coil.fin}.0;`,
  `const WARM = ${warm}.0;`,
  `const COLD = ${cold}.0;`,
  `const MIDDLE = ${(warm + cold) / 2};`,
  // Left, right, top, bottom.
  `const CASE = ${vector(casing.left, casing.right, casing.top, casing.bottom)};`,
  `const SHELL = ${casing.shell}.0;`,
  `const GROUND = ${casing.ground}.0;`,
  `const SHELF = ${cutaway.shelf}.0;`,
  // How far the water's channel and its shell reach; where its pipes come in and go out, how high they run, half their width.
  `const WATER = ${vector(water.half, water.shell)};`,
  `const PIPES = ${vector(water.in, water.out, water.y, water.pipe)};`,
  `const OUTLET = ${cutaway.width - 70}.0;`,
  `const PUMP = ${water.pump}.0;`,
  `const FANS = array<f32, 3>(${fans.join('.0, ')}.0);`,
  `const AIRS = ${airs}u;`,
  // Where the heat's stream goes up, the radius of its bends, and how wide a kW is.
  `const HEAT_LANE = ${vector(heat.x, heat.corner, heat.wide)};`,
  `const VALVE = ${vector(valve.x, valve.y)};`,
  `const VALVE_SCALE = ${valve.scale};`,
  `const COMPRESSOR = ${vector(compressor.x, compressor.y)};`,
  `const COMPRESSOR_SCALE = ${compressor.scale};`,
  `const IN_PORT = ${((compressor.pipe - compressor.x) / compressor.scale).toFixed(3)};`,
  `const CHAMBER = ${compressor.chamber}.0;`,
  `const WIDER = ${chamberAt.scroll - compressor.chamber}.0;`,
  `const GROOVE = ${grooveDepth}.0;`,
  `const HOUSING = ${compressor.housing}.0;`,
  `const PISTON = ${compressor.piston}.0;`,
  `const PORT = ${compressor.pipe}.0;`,
  `const HEAD = ${cylinder.head}.0;`,
  `const BORE = ${cylinder.half}.0;`,
  `const CRANK = ${cylinder.crank}.0;`,
  `const THROW = ${cylinder.throw}.0;`,
  `const BASE = ${spirals.base.toFixed(2)};`,
  `const THICK = ${spirals.wall.toFixed(2)};`,
  `const FIRST = ${spirals.first};`,
  `const LAST = ${spirals.last};`,
  `const SCROLL_PORT = ${spirals.port}.0;`,
  `const EYE = ${wheel.eye}.0;`,
  `const RIM = ${wheel.rim}.0;`,
  `const BLADES = ${wheel.blades}.0;`,
  `const LEAN = ${wheel.lean};`,
  `const ROOM = ${vector(...wheel.housing)};`,
  `const LEAVES = ${wheel.outlet};`,
  `const PIPE = ${vector(pipe.high, pipe.low, pipe.corner)};`,
  `const PLACES = ${gasPlaces.all}u;`,
  colours('HEAT', heatColours),
  // By its logarithm.
  colours(
    'PRESSURE',
    pressureColours.map(([bar, ...rgb]) => [Math.log(bar), ...rgb] as const),
  ),
].join('\n');
const headFloats = 44;

/** Built on first use. */
export async function createFieldHeatPump(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(`${constants}\n${pumpWgsl}`).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 3, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: 3, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: 3, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: 2, buffer: { type: 'read-only-storage' } },
      ],
    }),
    blend = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (vertex: string, fragment = vertex, topology: GPUPrimitiveTopology = 'triangle-strip') =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: `${vertex}_vertex` },
        fragment: {
          module,
          entryPoint: `${fragment}_fragment`,
          targets: [{ format: composeSceneFormat, blend: { color: blend, alpha: blend } }],
        },
        primitive: { topology },
      });
  const [
    sheet,
    box,
    fins,
    air,
    stream,
    water,
    tubes,
    coils,
    fan,
    body,
    squeezer,
    grain,
    metal,
    glass,
    marker,
  ] = await Promise.all([
    pipeline('sheet', 'sheet', 'triangle-list'),
    pipeline('casing'),
    pipeline('coil', 'fin'),
    pipeline('air'),
    pipeline('heat'),
    pipeline('water'),
    pipeline('pipe'),
    pipeline('coil'),
    pipeline('fan'),
    pipeline('valve'),
    pipeline('compressor'),
    pipeline('grain'),
    pipeline('compressor', 'metal'),
    pipeline('coil', 'glass'),
    pipeline('drop'),
  ]);
  const words = new Float32Array(headFloats + 16 * cells),
    params = gpu.createBuffer({ size: words.byteLength, usage: 0x40 | 0x08 }),
    grains = gpu.createBuffer({ size: 4 * grainFloats * mostGrains, usage: 0x80 | 0x08 }),
    levels = gpu.createBuffer({ size: 4 * 2 * levelColumns, usage: 0x80 | 0x08 }),
    grouped = (from: GPUBuffer, { gas: { room }, pool }: FieldHeatPump) =>
      gpu.createBindGroup({
        layout,
        entries: [
          ...[params, from, levels, room].map((buffer) => ({ buffer })),
          { buffer: pool.buffer, offset: pool.offset },
        ].map((resource, binding) => ({ binding, resource })),
      });
  let count = 0,
    wet = false,
    /** With the coils' grains, and with those of the gas in the compressor. */
    drawn: Readonly<{ gas: GasPicture; own: GPUBindGroup; pressed: GPUBindGroup }> | undefined;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(pump: FieldHeatPump, view: ViewTransform) {
      const { state, flow, gas: pressed, nodes, column, row, origin, byPressure } = pump;
      if (drawn?.gas !== pressed) {
        drawn = { gas: pressed, own: grouped(grains, pump), pressed: grouped(pressed.grains, pump) };
      }
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        perUnit = nodes[0] / cutaway.width,
        start = viewWorldToCss(view, origin),
        { condenser, evaporator, discharge, valveFlow, liquidDrawn, heatIn, heatOut, power, electric } =
          state.reading,
        turns = flow.turns(),
        turn = turns % 1,
        gas = roomGas(state.reading),
        filled = ({ density }: { density: number }, { liquidDensity, gasDensity }: typeof condenser) =>
          liquidHeight((density - gasDensity) / (liquidDensity - gasDensity));
      words.set([
        scale * perUnit * column.x,
        scale * perUnit * column.y,
        scale * perUnit * row.x,
        scale * perUnit * row.y,
        dense * start.x - 0.5 * scale * (column.x + row.x),
        dense * start.y - 0.5 * scale * (column.y + row.y),
        width,
        height,
        turn,
        crownAt(turn),
        Math.min(1, Math.abs(valveFlow) / 0.008),
        state.valve,
        gas.suction,
        discharge.temperature,
        liquidDrawn,
        compressorKinds.indexOf(gas.kind),
        state.drop.x,
        state.drop.y,
        behindValve(state.reading).temperature,
        condenser.pipes.valve.temperature,
        circledTo(turns),
        +byPressure,
        Math.log(gas.low),
        Math.log(gas.high),
        filled(condenser.pipes.compressor, condenser),
        filled(condenser.pipes.valve, condenser),
        filled(evaporator.pipes.valve, evaporator),
        filled(evaporator.pipes.compressor, evaporator),
        heatIn,
        power,
        heatOut,
        electric,
        ...flow.run(),
        +(state.heats !== 'air'),
        flow.fans(),
        state.cold,
        state.warm,
        state.reading.metal,
      ]);
      wet = state.heats !== 'air';
      [condenser, evaporator].forEach((side, k) => {
        let sum = 0;
        // From the left end, where the last cell lies.
        for (let cell = cells - 1; cell >= 0; cell--) {
          const { temperature, vapour } = side.cells[cell],
            kilowatts = side.heat[cell],
            passed = side.after[cell],
            // Water comes from the cell before; air passes only one.
            came = k || !wet ? passed : (side.after[cell + 1] ?? state.warm);
          words.set([temperature, vapour, kilowatts, side.wall[cell]], headFloats + 4 * (k * cells + cell));
          words.set([passed, sum + kilowatts, came, sum], headFloats + 8 * cells + 4 * (k * cells + cell));
          sum += kilowatts;
        }
      });
      gpu.queue.writeBuffer(params, 0, words);
      gpu.queue.writeBuffer(levels, 0, flow.levels);
      count = flow.count();
      gpu.queue.writeBuffer(grains, 0, flow.grains, 0, grainFloats * count);
    },
    draw(pass: GPURenderPassEncoder) {
      if (!drawn) {
        return;
      }
      pass.setBindGroup(0, drawn.own);
      for (const [what, vertices, instances, bound = drawn.own] of [
        [sheet, 3, 1],
        [box, 4, 1],
        [fins, 4, 2],
        [air, 4, wet ? airs : 2 * airs],
        [stream, 4, 4],
        [water, 4, wet ? 2 : 0],
        [tubes, 4, 2],
        [coils, 4, 2],
        [fan, 4, wet ? 3 : 6],
        [body, 4, 1],
        [squeezer, 4, 1],
        [grain, 4, count],
        [grain, 4, drawn.gas.count, drawn.pressed],
        // What of the compressor lies in front of its gas.
        [metal, 4, 1],
        [glass, 4, 2],
        [marker, 4, 1],
      ] as const) {
        if (instances) {
          pass.setPipeline(what);
          pass.setBindGroup(0, bound);
          pass.draw(vertices, instances);
        }
      }
    },
    dispose() {
      params.destroy();
      grains.destroy();
      levels.destroy();
    },
  };
}
