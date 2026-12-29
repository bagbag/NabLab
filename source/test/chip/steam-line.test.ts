import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

import cylinderWgsl from '../../fields/steam-cylinder.wgsl?raw';
import { layCylinder, wallsOf, type LineParts, type SteamReservoir } from '../../model/line-engine';
import { iron, lagging, steamDensity, steamFlow, wets } from '../../model/steam-facts';
import { cpSteam, drySteam, innerOf, stiffOf } from '../../model/steam-state';
import {
  chipCounts,
  chipSizes,
  cylinderWords,
  lineFill,
  lineTable,
  steamLineWgsl,
  steamStateWgsl,
} from '../../runtime/steam-line-chip';

/** The shaders for pipes and cylinders on the real chip, without the locomotive round them. */
let gpu: GPUDevice;
beforeAll(async () => (gpu = await (await navigator.gpu.requestAdapter())!.requestDevice()));
afterAll(() => gpu.destroy());

const gamma = 1.4,
  /** kg/m³ and Pa: its sound runs 374 m/s. */
  air = { density: 1, pressure: 1e5 },
  sound = Math.sqrt((gamma * air.pressure) / air.density),
  ideal = {
    inner: (density: number, pressure: number) => pressure / (gamma - 1) / density,
    stiff: () => gamma,
  },
  idealWgsl = `fn pressure_of(density: f32, holds: f32) -> f32 { return ${gamma - 1} * holds; }
fn inner_of(density: f32, pressure: f32) -> f32 { return pressure / ${gamma - 1} / density; }
fn stiff_of(density: f32, pressure: f32) -> f32 { return ${gamma}; }`,
  // One run of the gas for each of `asks`: s, m to the piston at its end; with a cylinder s, its angle, m of its valve and radians a second.
  runWgsl = `
struct Table { pipes: array<Laid, PIPES>, linings: array<Lining, PIPES>, cylinder: Cylinder, spare: array<vec4f, 3>,
  holes: array<Hole, LEVELS * WIDEST>, areas: array<vec2f, OPENINGS>, owner: array<i32, 2 * ((SLICES + 1) / 2)>, }
struct State { held: array<vec4f, SLICES>, gas: array<vec4f, SLICES>, stands: array<vec4f, PIPES>, passed: array<vec4f, OPENINGS>,
  lining: array<vec4f, SLICES>, metal: array<vec4f, 2 * PLATES>, films: array<vec4f, PLATES>, }
@group(0) @binding(0) var<storage, read> table: Table;
@group(0) @binding(1) var<storage, read> asks: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> state: State;
fn reservoir(which: i32) -> vec4f {
  var all = RESERVOIRS;
  return all[max(0, -1 - which)];
}
@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) index: u32) {
  let me = i32(index);
  let is_slice = me < SLICES;
  let of_pipe = table.owner[min(me, SLICES - 1)];
  let own = table.pipes[of_pipe];
  let lining = table.linings[of_pipe];
  let its = table.cylinder;
  let part = select(-1, select(select(select(-1, of_pipe - its.rooms, of_pipe - its.rooms >= 0 && of_pipe - its.rooms < 2), 2, of_pipe == its.chest), 3, of_pipe == its.under), is_slice && HAS_CYLINDER == 1);
  let rooms = array(table.pipes[its.rooms], table.pipes[its.rooms + 1]);
  var hole = Hole();
  hole.own = -1;
  if (me < LEVELS * WIDEST) { hole = table.holes[me]; }
  let round = select(-1, me / WIDEST, hole.own >= 0);
  if (is_slice) {
    held[me] = vec4f(state.held[me].xyz, 0.0);
    gas[me] = state.gas[me];
  }
  if (me < PIPES) {
    let s = state.stands[me];
    pipes[me] = Moving(i32(s.x), s.y, 0.0, s.z, s.w, 0.0, 0.0, 0.0, 0.0);
  }
  if (me < OPENINGS) { areas[me] = table.areas[me]; }
  let is_plate = me < PLATES && HAS_CYLINDER == 1;
  var plate = Plate();
  if (is_plate) { plate = Plate(state.metal[2 * me], state.metal[2 * me + 1], state.films[me].x, 0.0, 0.0, 0.0); }
  var wall = vec4f(0.0);
  var film = 0.0;
  if (is_slice) {
    wall = state.lining[me];
    film = state.held[me].w;
  }
  var passes = vec3f(0.0);
  for (var k = 0u; k < arrayLength(&asks); k++) {
    let now = asks[k];
    workgroupBarrier();
    if (HAS_CYLINDER == 1) {
      if (me < 2) { set_side(its, rooms[me], me, now.y, now.z, 0.0, now.x); }
    } else if (me == 0) {
      pipes[0].speed = select(0.0, (now.y - pipes[0].long) / now.x, now.y > 0.0);
      pipes[0].push = 0.0;
    }
    if (me == 0) {
      atomicStore(&fastest, 0u);
      more = 1u;
    }
    workgroupBarrier();
    var through = vec3f(0.0);
    run_gas(me, own, of_pipe, hole, round, now.x, &through);
    passes += through;
    workgroupBarrier();
    if (HAS_CYLINDER == 1) {
      if (is_plate) { plate = soak(plate, 0, me, its, rooms, 0.0, now.x); }
      var loses = vec4f(0.0);
      var gets = vec2f(0.0);
      if (part >= 2) {
        let g = gas[me];
        let h = held[me];
        let met = meet(g, h.x, wall.x, film, lining.metres, 1.0, abs(g.y), lining.across, now.x);
        film += met.turns;
        wall += warm_pipe(wall, met.gets, 20.0, LAGGING, false, now.x).by;
        loses = lining.metres * all_of(met.turns / h.x, met.gives, met.drags);
        let chest = table.pipes[its.chest];
        let kg = slips_past(its, chest, table.pipes[its.under], now.w, now.x);
        if (part == 2) {
          loses += vec4f(kg / h.x, kg * (h.z + g.z * g.w) / h.x, 0.0, kg / h.x);
        } else if (me == own.first) {
          for (var i = chest.first; i < chest.first + chest.slices; i++) { gets += vec2f(kg, kg * (held[i].z + gas[i].z * gas[i].w) / held[i].x); }
        }
      }
      workgroupBarrier();
      if (part == 0 || part == 1) { loses = lost_to_metal(me, me - own.first, part, its, own); }
      if (part == 3 && me == own.first) { gets += washed[0] + washed[1] + washed[2] + washed[3] + washed[4] + washed[5]; }
      if (part >= 0 && me - own.first < pipes[of_pipe].now) { held[me] = keeps_after(held[me], loses) + vec4f(gets.x, 0.0, gets.y, 0.0); }
    }
  }
  workgroupBarrier();
  if (is_slice) {
    state.held[me] = vec4f(held[me].xyz, film);
    state.gas[me] = gas[me];
    state.lining[me] = wall;
  }
  if (is_plate) {
    state.metal[2 * me] = plate.upper;
    state.metal[2 * me + 1] = plate.lower;
    state.films[me] = vec4f(plate.film, 0.0, 0.0, 0.0);
  }
  if (me < PIPES) { state.stands[me] = vec4f(f32(pipes[me].now), pipes[me].long, pipes[me].push, pipes[me].work); }
  if (round >= 0) { state.passed[hole.own] += vec4f(passes, 0.0); }
}`;

/** What theory has: Pa on a wall that `air` runs against at this speed, and mass through a hole for each m² and s from gas at rest, not choked. */
const shock = (speed: number) => {
    const s = (speed * speed * (gamma + 1) * air.density) / 2;
    return (
      air.pressure + 0.5 * (s + Math.sqrt(s * s + 4 * s * (1 + (gamma - 1) / (gamma + 1)) * air.pressure))
    );
  },
  nozzle = (density: number, pressure: number, beyond: number) => {
    const ratio = beyond / pressure;
    return (
      ratio ** (1 / gamma) *
      Math.sqrt(((2 * gamma) / (gamma - 1)) * pressure * density * (1 - ratio ** ((gamma - 1) / gamma)))
    );
  };
/** Pipes and openings on the chip; `cylinder` with °C of its iron, its chest and its way out, or a piston in the first pipe. */
function lineOnChip(
  parts: LineParts,
  fill: SteamReservoir,
  cylinder?: Readonly<{ one: ReturnType<typeof layCylinder>; celsius: readonly number[] }>,
) {
  const wet = !!cylinder,
    its = wet ? { inner: innerOf, stiff: stiffOf } : ideal,
    floor = wet ? drySteam.floor : 0,
    still = [
      ...new Set(parts.openings.flatMap(({ from, to }) => [from, to]).filter((end) => !('pipe' in end))),
    ] as SteamReservoir[],
    openings = parts.openings.length
      ? parts.openings
      : // The shader's lists have one at least: from nowhere to nowhere, shut.
        [{ from: { pipe: 0, at: 0 }, to: { pipe: 0, at: 0 }, area: 0 }],
    table = lineTable(parts.pipes, openings, still),
    filled = lineFill(table, fill, its.inner(fill.density, fill.pressure) - floor),
    count = parts.pipes.length,
    hoops = cylinder?.one.its.slices ?? 1,
    plates = hoops + 6,
    lined = new Float32Array(4 * count),
    lining = new Float32Array(4 * table.slices),
    metal = new Float32Array(8 * plates).fill(cylinder?.celsius[0] ?? 0),
    code = [
      table.constants,
      chipCounts({ CYLINDERS: 1, HOOPS: hoops, HAS_CYLINDER: +wet }),
      chipSizes({
        PI: Math.PI,
        CP_STEAM: cpSteam,
        WETS: wets,
        LAGGING: lagging,
        CONDUCTS: iron.conducts,
        HOLDS: iron.holds,
        CONDUCTS_STEAM: steamFlow.conducts,
        TOUGH: steamFlow.tough,
        AIR: [air.density, air.pressure, 0, gamma],
        ...(!wet && { DRY: gamma }),
      }),
      wet
        ? steamStateWgsl
        : `${idealWgsl}\nconst FLOOR = 0.0;\nfn saturation(root: f32) -> vec4f { return vec4f(0.0, 1e9, 0.0, 0.0); }\nfn root_of(pressure: f32) -> f32 { return 1.0; }`,
      steamLineWgsl,
      cylinderWgsl,
      runWgsl.replace(
        'RESERVOIRS',
        `array(${(still.length ? still : [air])
          .map(({ density, pressure }) => [
            density,
            pressure,
            its.inner(density, pressure) + pressure / density - floor,
            its.stiff(density, pressure),
          ])
          .map((values) => `vec4f(${values.join(', ')})`)
          .join(', ')})`,
      ),
    ].join('\n');
  if (cylinder) {
    const { one, celsius } = cylinder;
    [
      { pipe: one.chest, room: one.its.chest, warm: celsius[1] },
      { pipe: one.under, room: one.its.under, warm: celsius[2] },
    ].forEach(({ pipe, room, warm }) => {
      const { first, count: slices } = table.laid[pipe];
      lined.set([room.across, wallsOf(room) / room.slices], 4 * pipe);
      lining.fill(warm, 4 * first, 4 * (first + slices));
    });
  }
  const join = (lists: readonly (Float32Array | Int32Array)[]) =>
      Uint8Array.from(
        lists.flatMap((list) => [...new Uint8Array(list.buffer, list.byteOffset, list.byteLength)]),
      ),
    store = (bytes: Uint8Array<ArrayBuffer>) => {
      const buffer = gpu.createBuffer({ size: 16 * Math.ceil(bytes.byteLength / 16), usage: 0x8c });
      gpu.queue.writeBuffer(buffer, 0, bytes);
      return buffer;
    },
    words = store(
      join([
        table.pipes,
        lined,
        cylinder ? cylinderWords(cylinder.one) : new Float32Array(20),
        // `holes` begins at a multiple of 16 bytes: 80 bytes of the cylinder and three spare ones.
        new Float32Array(12),
        table.holes,
        table.areas,
        table.owner,
      ]),
    ),
    first = join([
      filled.held,
      filled.gas,
      filled.stands,
      new Float32Array(4 * openings.length),
      lining,
      metal,
      new Float32Array(4 * plates),
    ]),
    state = store(first),
    pipeline = gpu.createComputePipeline({
      layout: 'auto',
      compute: { module: gpu.createShaderModule({ code }) },
    });
  let last = new Float32Array(first.buffer);
  const pressure = (slice: number) => last[4 * (table.slices + slice) + 2],
    stands = (pipe: number) => last.subarray(4 * (2 * table.slices + pipe)),
    passed = (opening: number) => last[4 * (2 * table.slices + count + opening)];
  return {
    async run(asks: readonly (readonly number[])[]) {
      for (let from = 0; from < asks.length; from += 200) {
        const some = store(
            new Uint8Array(
              Float32Array.from(
                asks.slice(from, from + 200).flatMap((one) => [0, 1, 2, 3].map((k) => one[k] ?? 0)),
              ).buffer,
            ),
          ),
          encoder = gpu.createCommandEncoder(),
          pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(
          0,
          gpu.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [words, some, state].map((buffer, binding) => ({ binding, resource: { buffer } })),
          }),
        );
        pass.dispatchWorkgroups(1);
        pass.end();
        gpu.queue.submit([encoder.finish()]);
      }
      const to = gpu.createBuffer({ size: state.size, usage: 0x09 }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(state, 0, to, 0, state.size);
      gpu.queue.submit([encoder.finish()]);
      await to.mapAsync(1);
      last = new Float32Array(to.getMappedRange().slice(0));
      to.destroy();
    },
    pressure,
    push: (pipe: number) => stands(pipe)[2],
    work: (pipe: number) => stands(pipe)[3],
    passed,
    total() {
      const all = { mass: 0, heat: 0 };
      table.laid.forEach(({ first: from }, pipe) => {
        for (let i = from; i < from + stands(pipe)[0]; i++) {
          all.mass += last[4 * i];
          all.heat += last[4 * i + 2];
        }
      });
      return all;
    },
  };
}

test('gas squeezed to an eighth and let go keeps p V^1.4, its mass and its energy', async () => {
  const line = lineOnChip({ pipes: [{ long: 0.8, area: 0.1, slices: 8, piston: 0.8 }], openings: [] }, air),
    before = line.total(),
    steps = 2000,
    asks = Array.from({ length: steps }, (_, k) => [
      1e-3,
      0.8 - 0.35 * (1 - Math.cos((2 * Math.PI * (k + 1)) / steps)),
    ]);
  await line.run(asks.slice(0, steps / 2));
  expect(line.pressure(0) / air.pressure / 8 ** gamma).toBeCloseTo(1, 2);
  await line.run(asks.slice(steps / 2));
  const after = line.total();
  // In 32 bits, over thousands of steps.
  expect(after.mass / before.mass).toBeCloseTo(1, 4);
  expect((after.heat + line.work(0)) / before.heat).toBeCloseTo(1, 3);
});

test.each([5, 40])(
  'a piston in a pipe of %i slices feels its own shock until the echo comes',
  async (slices) => {
    const line = lineOnChip({ pipes: [{ long: 4, area: 0.1, slices, piston: 4 }], openings: [] }, air),
      speed = 0.1 * sound,
      until = 3 / sound;
    await line.run([[until, 4 - speed * until]]);
    expect(line.push(0) / shock(speed)).toBeCloseTo(1, 2);
  },
);

test('a steady flow through openings and a pipe loses what the openings take, however many slices', async () => {
  const flow = async (slices: number) => {
      const line = lineOnChip(
        {
          pipes: [{ long: 2, area: 0.02, slices }],
          openings: [
            { from: { density: 1.5, pressure: 1.5e5 }, to: { pipe: 0, at: 0.5 }, area: 0.002 },
            { from: { pipe: 0, at: 1 }, to: air, area: 0.002 },
          ],
        },
        air,
      );
      await line.run(Array.from({ length: 100 }, () => [0.01]));
      const mass = line.passed(1);
      await line.run(Array.from({ length: 10 }, () => [0.01]));
      return { rate: (line.passed(1) - mass) / 0.1, line };
    },
    coarse = await flow(4),
    { rate, line } = await flow(16);
  expect(coarse.rate / rate).toBeCloseTo(1, 2);
  // Both openings by themselves would pass this much at the pressure that sets in.
  expect(Math.abs((0.002 * nozzle(1.5, 1.5e5, line.pressure(0))) / rate - 1)).toBeLessThan(0.02);
});

test('it takes as much steam for its work as the engine that Dixwell measured', async () => {
  // 8 by 24 inches, 60.4 turns a minute, shut off at 0.44 of the stroke: 12.7 hp, and 42.2 pounds of steam for each in an
  // hour (Peabody, Thermodynamics of the Steam-Engine, table XXV).
  const its = {
      bore: 0.2032,
      stroke: 0.6096,
      rodTakes: (0.038 / 0.2032) ** 2,
      rod: 1.2192,
    },
    /** bar that the exhaust pipe holds against the steam. */
    back = 1.08,
    between = (x: number, a: number, b: number, from: number, to: number) =>
      from + (to - from) * Math.max(0, Math.min(1, (x - a) / (b - a))),
    /** Its slide valve's way from its middle, in half ports: it shuts at once. */
    asked = (angle: number) => {
      const turn = angle % (2 * Math.PI),
        t = turn % Math.PI,
        at =
          t < 1.43
            ? between(t, 0, 0.25, 1.5, 3.3)
            : t < 2.75
              ? between(t, 1.43, 1.55, 3.3, 1.3)
              : between(t, 2.75, Math.PI, 1.3, -1.5);
      return turn < Math.PI ? at : -at;
    },
    parts: LineParts = { pipes: [], openings: [] },
    bar = (p: number) => ({ density: steamDensity(p), pressure: p * 1e5 }),
    unit = its.stroke / 24,
    face = (Math.PI * its.bore ** 2) / 32,
    one = layCylinder(
      parts,
      {
        ...its,
        slices: 7,
        neck: 1.75 * unit,
        portWalls: 6 * face + 12 * unit * unit,
        valve: {
          lap: (4 / 3) * unit,
          exhaust: -unit / 3,
          port: 2 * unit,
          face: face / unit,
          rim: (4 * (16.5 + 4 / 3) + (2 * face) / unit / unit) * unit,
        },
        relief: { bar: 9, area: 0 },
        chest: { slices: 11, long: 45 * unit, area: (86.17 / 45) * face, across: 4 * unit },
        under: { slices: 8, long: 29.7 * unit, area: (63.3 / 29.7) * face, across: 4 * unit },
      },
      0.1,
      bar(1.013),
    );
  parts.openings.push(
    { from: bar(4.48), to: one.inlet, area: 0.003 },
    { from: one.outlet, to: bar(back), area: 4 * face },
  );
  // The chest as hot as its steam, or it takes some of it for minutes.
  const line = lineOnChip(parts, bar(back), { one, celsius: [128, 147, 102] }),
    speed = 2 * Math.PI * 1.0067,
    dt = 5e-4,
    done = () => ({
      steam: line.passed(parts.openings.length - 2) / 0.4536,
      work: (line.work(one.rooms[0]) + line.work(one.rooms[1])) / 2.6845e6,
    }),
    turn = Math.round((2 * Math.PI) / speed / dt),
    asks = Array.from({ length: 2 * turn }, (_, k) => {
      const angle = 0.1 + speed * dt * k;
      return [dt, angle, asked(angle) * unit, speed];
    });
  await line.run(asks.slice(0, turn));
  const first = done();
  await line.run(asks.slice(turn));
  const last = done(),
    used = last.steam - first.steam,
    work = last.work - first.work;
  expect(used / work / 42.2).toBeGreaterThan(0.9);
  expect(used / work / 42.2).toBeLessThan(1.1);
  expect((work * 3600 * 1.0067) / 12.7).toBeGreaterThan(0.9);
  expect((work * 3600 * 1.0067) / 12.7).toBeLessThan(1.1);
});
