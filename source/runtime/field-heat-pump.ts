import pumpWgsl from '../fields/field-heat-pump.wgsl?raw';
import { heatPumpMachine } from '../model/heat-pump';
import { behindValve, cutaway, heatColours } from '../model/heat-pump-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { grainFloats, mostGrains } from './heat-pump-flow';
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
  `const PIPE = vec3f(${pipe.high}.0, ${pipe.low}.0, ${pipe.corner}.0);`,
  `const HEAT_COUNT = ${heatColours.length};`,
  `const HEAT = array<vec4f, ${heatColours.length}>(${heatColours
    .map(
      ([celsius, ...rgb]) =>
        `vec4f(${celsius.toFixed(1)}, ${rgb.map((part) => (part / 255).toFixed(4)).join(', ')})`,
    )
    .join(', ')});`,
].join('\n');
const headFloats = 24;

/** Built on first use. */
export async function createFieldHeatPump(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(`${constants}\n${pumpWgsl}`).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 3, buffer: { type: 'read-only-storage' } },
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
  const words = new Float32Array(headFloats + 8 * cells),
    params = gpu.createBuffer({ size: words.byteLength, usage: 0x40 | 0x08 }),
    grains = gpu.createBuffer({ size: 4 * grainFloats * mostGrains, usage: 0x80 | 0x08 }),
    group = gpu.createBindGroup({
      layout,
      entries: [params, grains].map((buffer, binding) => ({ binding, resource: { buffer } })),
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
        turn = flow.turn(),
        // The room ahead of the piston shrinks with its turn; its gas warms until it is as hot as what leaves.
        room = 1 - (2 * Math.PI * turn - Math.sin(2 * Math.PI * turn)) / (2 * Math.PI),
        ratio = condenser.pressure / evaporator.pressure,
        squeezed = Math.min(1, Math.max(0, (1 / Math.max(room, 0.01) - 1) / Math.max(0.2, ratio - 1))),
        suction = evaporator.cells[0].temperature;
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
        flow.waves(),
        flow.heat(),
        state.valve,
        suction,
        suction + squeezed * (discharge.temperature - suction),
        discharge.temperature,
        liquidDrawn,
        behindValve(state.reading).temperature,
        condenser.cells[cells - 1].temperature,
        Math.min(1, Math.abs(valveFlow) / 0.008),
        0,
        state.drop.x,
        state.drop.y,
      ]);
      [condenser, evaporator].forEach((side, k) =>
        side.cells.forEach(({ temperature, vapour }, cell) =>
          words.set(
            [temperature, vapour, side.heat[cell], side.wall[cell]],
            headFloats + 4 * (k * cells + cell),
          ),
        ),
      );
      gpu.queue.writeBuffer(params, 0, words);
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
    },
  };
}
