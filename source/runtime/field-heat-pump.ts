import pumpWgsl from '../fields/field-heat-pump.wgsl?raw';
import { circledTo, crownAt, cylinder, cylinderAt, roomGas, spirals, wheel } from '../model/compressor-rooms';
import { compressorKinds, heatPumpMachine } from '../model/heat-pump';
import { behindValve, cutaway, heatColours } from '../model/heat-pump-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { grainFloats, levelColumns, liquidHeight, mostGrains } from './heat-pump-flow';
import type { HeatPumpPicture } from './heat-pump-grid';
import type { WebGpuContext } from './webgpu-context';

/** A machine to draw: its first node in the world and the steps to the next one along x and y. */
export type FieldHeatPump = HeatPumpPicture &
  Readonly<{ origin: ViewPoint; column: ViewPoint; row: ViewPoint; nodes: readonly [number, number] }>;

const { coil, valve, compressor, pipe, warm, cold } = cutaway,
  { cells } = heatPumpMachine,
  pair = (x: number, y: number) => `vec2f(${x.toFixed(1)}, ${y.toFixed(1)})`;
const constants = [
  `const CELLS = ${2 * cells};`,
  `const RISES = ${Math.ceil(cells / 2)};`,
  `const COLUMNS = ${levelColumns};`,
  `const PIECES = ${cells}.0;`,
  `const COIL = ${pair(coil.left, coil.right)};`,
  `const HALF = ${coil.half}.0;`,
  `const WALL = ${coil.wall}.0;`,
  `const FIN = ${coil.fin}.0;`,
  `const WARM = ${warm}.0;`,
  `const COLD = ${cold}.0;`,
  `const VALVE = ${pair(valve.x, valve.y)};`,
  `const COMPRESSOR = ${pair(compressor.x, compressor.y)};`,
  `const CHAMBER = ${compressor.chamber}.0;`,
  `const HOUSING = ${compressor.housing}.0;`,
  `const PISTON = ${compressor.piston}.0;`,
  `const PORT = ${compressor.pipe}.0;`,
  `const HEAD = ${cylinder.head}.0;`,
  `const BORE = ${cylinder.half}.0;`,
  `const CRANK = ${cylinder.crank}.0;`,
  `const THROW = ${cylinder.throw}.0;`,
  `const BASE = ${spirals.base};`,
  `const THICK = ${spirals.wall}.0;`,
  `const FIRST = ${spirals.first};`,
  `const LAST = ${spirals.last};`,
  `const EYE = ${wheel.eye}.0;`,
  `const RIM = ${wheel.rim}.0;`,
  `const BLADES = ${wheel.blades}.0;`,
  `const LEAN = ${wheel.lean};`,
  `const ROOM = ${pair(...wheel.housing)};`,
  `const LEAVES = ${wheel.outlet};`,
  `const PIPE = vec3f(${pipe.high}.0, ${pipe.low}.0, ${pipe.corner}.0);`,
  `const HEAT_COUNT = ${heatColours.length};`,
  `const HEAT = array<vec4f, ${heatColours.length}>(${heatColours
    .map(
      ([celsius, ...rgb]) =>
        `vec4f(${celsius.toFixed(1)}, ${rgb.map((part) => (part / 255).toFixed(4)).join(', ')})`,
    )
    .join(', ')});`,
].join('\n');
const headFloats = 32,
  rises = 4 * Math.ceil(cells / 2);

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
  const [sheet, tubes, coils, body, squeezer, rise, grain, glass, marker] = await Promise.all([
    pipeline('sheet', 'sheet', 'triangle-list'),
    pipeline('pipe'),
    pipeline('coil'),
    pipeline('valve'),
    pipeline('compressor'),
    pipeline('heat'),
    pipeline('grain'),
    pipeline('coil', 'glass'),
    pipeline('drop'),
  ]);
  const words = new Float32Array(headFloats + 8 * cells + rises),
    params = gpu.createBuffer({ size: words.byteLength, usage: 0x40 | 0x08 }),
    grains = gpu.createBuffer({ size: 4 * grainFloats * mostGrains, usage: 0x80 | 0x08 }),
    levels = gpu.createBuffer({ size: 4 * 2 * levelColumns, usage: 0x80 | 0x08 }),
    group = gpu.createBindGroup({
      layout,
      entries: [params, grains, levels].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  let count = 0;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare({ state, flow, nodes, column, row, origin }: FieldHeatPump, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        perUnit = nodes[0] / cutaway.width,
        start = viewWorldToCss(view, origin),
        { condenser, evaporator, discharge, valveFlow, liquidDrawn } = state.reading,
        turns = flow.turns(),
        turn = turns % 1,
        gas = roomGas(state.reading),
        inCylinder = cylinderAt(turn, gas),
        // The room ahead of the rolling piston, or the cylinder.
        tightness =
          gas.kind === 'piston'
            ? inCylinder.dense
            : Math.min(
                gas.tight,
                1 / Math.max(1e-3, 1 - turn + Math.sin(2 * Math.PI * turn) / (2 * Math.PI)),
              ),
        packed = Math.min(1, Math.log(tightness) / Math.log(gas.tight)),
        wet = ({ density }: { density: number }, { liquidDensity, gasDensity }: typeof condenser) =>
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
        packed,
        Math.min(1, Math.abs(valveFlow) / 0.008),
        state.valve,
        gas.suction,
        gas.suction + packed * (gas.discharge - gas.suction),
        discharge.temperature,
        liquidDrawn,
        state.drop.x,
        state.drop.y,
        behindValve(state.reading).temperature,
        condenser.pipes.valve.temperature,
        compressorKinds.indexOf(gas.kind),
        circledTo(turns),
        gas.tight,
        crownAt(turn),
        +inCylinder.inlet,
        +inCylinder.outlet,
        0,
        0,
        wet(condenser.pipes.compressor, condenser),
        wet(condenser.pipes.valve, condenser),
        wet(evaporator.pipes.valve, evaporator),
        wet(evaporator.pipes.compressor, evaporator),
      ]);
      [condenser, evaporator].forEach((side, k) =>
        side.cells.forEach(({ temperature, vapour }, cell) =>
          words.set(
            [temperature, vapour, side.heat[cell], side.wall[cell]],
            headFloats + 4 * (k * cells + cell),
          ),
        ),
      );
      words.set(flow.heat, headFloats + 8 * cells);
      gpu.queue.writeBuffer(params, 0, words);
      gpu.queue.writeBuffer(levels, 0, flow.levels);
      count = flow.count();
      gpu.queue.writeBuffer(grains, 0, flow.grains, 0, grainFloats * count);
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, group);
      for (const [what, vertices, instances] of [
        [sheet, 3, 1],
        [tubes, 4, 2],
        [coils, 4, 2],
        [body, 4, 1],
        [squeezer, 4, 1],
        [rise, 4, 2 * cells],
        [grain, 4, count],
        [glass, 4, 2],
        [marker, 4, 1],
      ] as const) {
        if (instances) {
          pass.setPipeline(what);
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
