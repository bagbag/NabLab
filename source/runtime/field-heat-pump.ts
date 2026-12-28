import pumpWgsl from '../fields/field-heat-pump.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import {
  chamberAt,
  circledTo,
  crownAt,
  cylinder,
  grooveDepth,
  injectionPorts,
  roomGas,
  spirals,
  wheel,
} from '../model/compressor-rooms';
import { compressorKinds, heatPumpMachine, propaneAt } from '../model/heat-pump';
import {
  atValve,
  coilsOf,
  cupAt,
  cutaway,
  heatColours,
  heatTank,
  pressureColours,
  stageOf,
} from '../model/heat-pump-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { poolSize } from './coil-pool';
import type { GasPicture } from './compressor-gas';
import { gasPlaces, pipes } from './compressor-metal';
import { composeSceneFormat } from './field-compose';
import {
  gasPorts,
  grainFloats,
  levelColumns,
  liquidHeight,
  mostGrains,
  pipePieces,
  straightPorts,
} from './heat-pump-flow';
import type { HeatPumpPicture } from './heat-pump-grid';
import { driesAt } from './injection-flow';
import type { WebGpuContext } from './webgpu-context';

/** Where the simple machine's wide pipes narrow down to the compressor's: above it and below. */
const gasNarrows = [cutaway.fourWay.top - 22, cutaway.separator.turns + 8];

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

const {
    coil,
    valve,
    compressor,
    fourWay,
    pipe,
    upper,
    lower,
    casing,
    water,
    fans,
    heat,
    separator,
    tank,
    injection,
  } = cutaway,
  /** Units that a cell of the tank's water is wide, and those down to the middle of its upper openings, and up to that of its lower ones (fields/heat-tank.wgsl). */
  tankCell = (tank.right - tank.left) / heatTank.cells[0],
  opening = (heatTank.openings.from + heatTank.openings.high / 2) * tankCell,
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
  `const UPPER = ${upper}.0;`,
  `const LOWER = ${lower}.0;`,
  `const MIDDLE = ${(upper + lower) / 2};`,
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
  // The four-way valve: its chamber's left, right, top and bottom; the pipes to the upper coil, back, and to the lower one.
  `const ROOM4 = ${vector(fourWay.left, fourWay.right, fourWay.top, fourWay.bottom)};`,
  `const FOUR_WALL = ${fourWay.wall}.0;`,
  `const FOUR_PORT = ${fourWay.port}.0;`,
  `const PORTS = ${vector(fourWay.upper, fourWay.back, fourWay.lower)};`,
  // Half its width, its depth and its wall.
  `const CUP = ${vector(fourWay.cup.half, fourWay.cup.deep, fourWay.cup.wall)};`,
  `const BENDS = ${fourWay.bend}.0;`,
  // The liquid separator: its inside's left, right, top and bottom, and its wall; the bent pipe's open end and the middle of its bend.
  `const VESSEL = ${vector(separator.left, separator.right, separator.top, separator.bottom)};`,
  `const VESSEL_WALL = ${separator.wall}.0;`,
  `const BENT = ${vector(separator.open, pipes.mouth + compressor.y, separator.turns)};`,
  // How long both coils' pipes to it are, and in how many fours of pieces their temperatures come.
  `const GAS_PIPES = ${vector(...gasPorts, ...straightPorts)};`,
  `const NARROWS = ${vector(gasNarrows[0], gasNarrows[1])};`,
  `const PIPED = ${pipePieces / 2}u;`,
  `const HEAD = ${cylinder.head}.0;`,
  `const BORE = ${cylinder.half}.0;`,
  `const CRANK = ${cylinder.crank}.0;`,
  `const THROW = ${cylinder.throw}.0;`,
  `const CROWN = ${cylinder.crown}.0;`,
  `const PORT = vec2f(${cylinder.port.map((at) => `${at}.0`).join(', ')});`,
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
  `const PIPE = ${vector(pipe.high, pipe.low, pipe.corner, pipe.bent)};`,
  `const PLACES = ${gasPlaces.all}u;`,
  `const TANK = ${vector(tank.left, tank.right, tank.top, tank.bottom)};`,
  `const TANK_OPENS = ${heatTank.openings.high / 2}.0;`,
  `const TANK_WALL = ${tank.wall}.0;`,
  `const TANK_CELLS = vec2i(${heatTank.cells.join(', ')});`,
  `const TANK_HIGH = ${(tank.top + opening).toFixed(1)};`,
  `const TANK_LOW = ${(tank.bottom - opening).toFixed(1)};`,
  `const TANK_RISER = ${tank.riser}.0;`,
  `const TANK_OVER = ${tank.over}.0;`,
  `const TANK_DOWN = ${tank.down}.0;`,
  `const TANK_SLOTS = ${tank.left + tank.slots}.0;`,
  // The coil in it: where it is cut on the left and on the right, how far its turns lie apart, and half its tube.
  `const TURNS_AT = ${vector(tank.left + heatTank.coil.left * tankCell, tank.left + heatTank.coil.right * tankCell, heatTank.coil.pitch * tankCell, (heatTank.coil.tube / 2 / heatTank.cell) * tankCell)};`,
  `const TURNS_OF = ${heatTank.coil.turns}.0;`,
  `const TANK_COLD = ${heatTank.cold}.0;`,
  `const TAP = ${vector(tank.tap.x, tank.tap.y, tank.tap.basin)};`,
  // The branch for injection: where it leaves the main pipe, goes down, has its valve and goes on; the double pipe's top,
  // bottom and half widths; half widths of its pipes and how thick their wall is.
  `const BRANCH = ${vector(injection.tee, injection.feed, injection.valve, injection.pipe)};`,
  `const BRANCH_DOWN = ${injection.down}.0;`,
  `const JACKET = ${vector(injection.jacket.top, injection.jacket.bottom, injection.jacket.inside, injection.jacket.half)};`,
  `const THIN = ${vector(injection.half, injection.thin, injection.wall)};`,
  `const PORT_FROM = ${vector(...injectionPorts.from)};`,
  `const PORT_ENTERS = ${injectionPorts.rolling.enters}.0;`,
  // Its angle as atan2 has it.
  `const PORT_ROUND = ${vector(injectionPorts.rolling.round, injectionPorts.rolling.angle - 2 * Math.PI, injectionPorts.rolling.half)};`,
  `const PLATE_PORTS = ${vector(...injectionPorts.scroll.flat())};`,
  colours('HEAT', heatColours),
  // By its logarithm.
  colours(
    'PRESSURE',
    pressureColours.map(([bar, ...rgb]) => [Math.log(bar), ...rgb] as const),
  ),
].join('\n');
const headFloats = 64,
  pipedAt = headFloats + 16 * cells;

/** Built on first use. */
export async function createFieldHeatPump(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(`${constants}\n${hashWgsl}\n${noiseWgsl}\n${pumpWgsl}`).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 3, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: 3, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: 3, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: 2, buffer: { type: 'read-only-storage' } },
        { binding: 5, visibility: 2, buffer: { type: 'read-only-storage' } },
        { binding: 6, visibility: 2, buffer: { type: 'read-only-storage' } },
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
    vessel,
    water,
    tubes,
    branch,
    coils,
    fan,
    body,
    turner,
    cup,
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
    pipeline('tank'),
    pipeline('water'),
    pipeline('pipe'),
    pipeline('branch'),
    pipeline('coil'),
    pipeline('fan'),
    pipeline('valve'),
    pipeline('turner'),
    pipeline('turner', 'cup'),
    pipeline('compressor'),
    pipeline('grain'),
    pipeline('compressor', 'metal'),
    pipeline('coil', 'glass'),
    pipeline('drop'),
  ]);
  const words = new Float32Array(pipedAt + 2 * pipePieces),
    params = gpu.createBuffer({ size: words.byteLength, usage: 0x40 | 0x08 }),
    grains = gpu.createBuffer({ size: 4 * grainFloats * mostGrains, usage: 0x80 | 0x08 }),
    levels = gpu.createBuffer({ size: 4 * 2 * levelColumns, usage: 0x80 | 0x08 }),
    /** In the tank's place where there is none. */
    empty = gpu.createBuffer({ size: 4, usage: 0x80 }),
    grouped = (from: GPUBuffer, { gas: { room }, pool, tank }: FieldHeatPump) =>
      gpu.createBindGroup({
        layout,
        entries: [
          ...[params, from, levels, room].map((buffer) => ({ buffer })),
          { buffer: pool.buffer, offset: pool.offset },
          { buffer: tank?.water ?? empty },
          { buffer: tank?.told ?? empty },
        ].map((resource, binding) => ({ binding, resource })),
      });
  let count = 0,
    wet = false,
    tanked = false,
    /** With the coils' grains, and with those of the gas in the compressor. */
    drawn:
      | Readonly<{
          gas: GasPicture;
          tank: FieldHeatPump['tank'];
          own: GPUBindGroup;
          pressed: GPUBindGroup;
        }>
      | undefined;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(pump: FieldHeatPump, view: ViewTransform) {
      const { state, flow, gas: pressed, pool, nodes, column, row, origin, byPressure } = pump;
      if (drawn?.gas !== pressed || drawn.tank !== pump.tank) {
        drawn = {
          gas: pressed,
          tank: pump.tank,
          own: grouped(grains, pump),
          pressed: grouped(pressed.grains, pump),
        };
      }
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        stage = stageOf(state.indoors),
        perUnit = nodes[0] / stage.width,
        start = viewWorldToCss(view, origin),
        // Nodes from the grid's corner to the middle of the machine's own plane.
        [left, up] = [-stage.x * perUnit - 0.5, -stage.y * perUnit - 0.5],
        { heating, discharge, valveFlow, liquidDrawn, heatIn, heatOut, power, electric, straight } =
          state.reading,
        // The little that comes through the separator's hole has boiled before it is seen in the compressor.
        hole = straight ? 0 : heatPumpMachine.separator.hole,
        { level, stir, full } = flow.separator(),
        spilled = full ? Math.max(0, liquidDrawn - hole) : 0,
        [above, below] = coilsOf(state.reading),
        gas = roomGas(state.reading),
        // Apart by a bit also where both coils have the same pressure.
        bars = [Math.log(gas.low), Math.max(Math.log(gas.high), Math.log(gas.low) + 0.05)],
        squeezed = (bar: number) => (Math.log(bar) - bars[0]) / (bars[1] - bars[0]),
        // Down through the valve is more than 0.
        falls = valveFlow ? valveFlow > 0 === heating : heating,
        both = atValve(state.reading),
        turns = flow.turns(),
        turn = turns % 1,
        branch = state.reading.injection,
        filled = ({ density }: { density: number }, { liquidDensity, gasDensity }: typeof above) =>
          liquidHeight((density - gasDensity) / (liquidDensity - gasDensity));
      words.set([
        scale * perUnit * column.x,
        scale * perUnit * column.y,
        scale * perUnit * row.x,
        scale * perUnit * row.y,
        dense * start.x + scale * (left * column.x + up * row.x),
        dense * start.y + scale * (left * column.y + up * row.y),
        width,
        height,
        turn,
        crownAt(turn),
        (falls ? 1 : -1) * Math.max(1e-4, Math.min(1, Math.abs(valveFlow) / 0.008)),
        state.valve,
        gas.suction,
        discharge.temperature,
        spilled,
        compressorKinds.indexOf(gas.kind),
        state.drop.x,
        state.drop.y,
        both[0].temperature,
        both[1].temperature,
        circledTo(turns),
        +byPressure,
        ...bars,
        filled(above.pipes.compressor, above),
        filled(above.pipes.valve, above),
        filled(below.pipes.valve, below),
        filled(below.pipes.compressor, below),
        heating ? heatIn : -heatOut,
        power,
        heating ? heatOut : -heatIn,
        electric,
        ...flow.run(),
        +(state.indoors !== 'air'),
        flow.fans(),
        state.outside,
        state.inside,
        state.reading.metal,
        +heating,
        cupAt(state.reading.slider),
        +straight,
        level,
        filled({ density: spilled ? state.reading.suctionDensity : 0 }, state.reading.evaporator),
        stir,
        0,
        +!!state.tank,
        +!!state.tank?.open,
        200 * (state.tank?.poured ?? 0),
        +(state.tank?.gap !== undefined),
        ...(branch
          ? [
              1,
              Math.log(branch.pressure),
              branch.boiling,
              branch.boiling + Math.max(0, branch.superheat),
              branch.valve,
              propaneAt(state.reading.condenser.pressure, state.reading.beforeValve).temperature,
              driesAt(branch),
              flow.port(),
            ]
          : Array<number>(8).fill(0)),
        +pool.lower,
        pool.share,
        squeezed(above.pressure),
        squeezed(below.pressure),
      ]);
      words.set(flow.piped, pipedAt);
      wet = state.indoors !== 'air';
      tanked = !!state.tank;
      [above, below].forEach((side, k) => {
        let sum = 0;
        // From the left end, where the last cell lies.
        for (let cell = cells - 1; cell >= 0; cell--) {
          const { temperature, vapour } = side.cells[cell],
            kilowatts = side.heat[cell],
            passed = side.after[cell],
            // Water comes from the cell before; air passes only one.
            came = k || !wet ? passed : (side.after[cell + 1] ?? state.inside);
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
      for (const [what, vertices, instances, bound = drawn.own, first = 0] of [
        [sheet, 3, 1],
        [box, 4, 1],
        [fins, 4, 2],
        [air, 4, wet ? airs : 2 * airs],
        // Heat is light: it lies over the pipe.
        [branch, 4, 1],
        [stream, 4, 3],
        [vessel, 4, tanked ? 2 : 0],
        [water, 4, wet ? 2 : 0],
        [tubes, 4, 2],
        [branch, 4, 1, drawn.own, 1],
        [coils, 4, 2],
        [fan, 4, wet ? 3 : 6],
        [body, 4, 1],
        [turner, 4, 1],
        [squeezer, 4, 1],
        [grain, 4, count],
        [grain, 4, drawn.gas.count, drawn.pressed],
        // What of the compressor and of the four-way valve lies in front of their gas.
        [metal, 4, 1],
        [cup, 4, 1],
        // The electricity comes in before the pipes.
        [stream, 4, 1, drawn.own, 3],
        [glass, 4, 2],
        [marker, 4, 1],
      ] as const) {
        if (instances) {
          pass.setPipeline(what);
          pass.setBindGroup(0, bound);
          pass.draw(vertices, instances, 0, first);
        }
      }
    },
    dispose() {
      params.destroy();
      grains.destroy();
      levels.destroy();
      empty.destroy();
    },
  };
}
