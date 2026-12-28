// Lattice Boltzmann grids on the real GPU (fx-c2uwn): the Poiseuille profile of a channel against its parabola, a cylinder
// at Re 100 shedding at a Strouhal number of 0.16-0.20, a cylinder at Re 1000 staying bounded (and blowing up without the
// eddy viscosity), and the wind tunnel and Kármán scenes read through the medium.
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { descendants, outputChoices } from '../../app/output-choices';
import { composeCompositionFrames, type CompositionFrame } from '../../composition';
import { createCombiner } from '../../field';
import { shapeDistance, type ShapeKind } from '../../fields/shape-field';
import type {
  FieldGroupDefinition,
  FieldObjectDefinition,
  GridFieldObject,
} from '../../model/field-document';
import { fieldRefKey } from '../../model/field-output';
import { createFieldScene } from '../../model/field-scenes';
import { activeViews, withAddedView, withSelectedOutput } from '../../model/field-workspace';
import { defaultGridDefinition, type GridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { windSpeed, type WindSceneId } from '../../model/wind-scenes';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import { lbmCoefficients, lbmMinStepsPerSecond, lbmReynolds, lbmSlice } from '../../runtime/grid-solvers/lbm';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createPlaneSum } from '../../runtime/plane-sum';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const sessions: FieldSession[] = [];
let context: WebGpuContext | undefined;
const created: GridAdapter[] = [],
  owned: { destroy(): void }[] = [];
afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
  created.splice(0).forEach((item) => item.dispose());
  owned.splice(0).forEach((resource) => resource.destroy());
  published.clear();
  context?.dispose();
  context = undefined;
});

/** Scene seconds the app runs a wind scene for. */
const SCENE_SECONDS = 3;
const steps = 2000;
/** Nodes per world unit of the test grids, so a lattice length is a length in hundredths. */
const size = 100;

/** A grid `width` × `height` nodes whose lattice speed `speed` and lattice viscosity `viscosity` the world values make. */
function lattice(
  width: number,
  height: number,
  speed: number,
  viscosity: number,
  smagorinsky = 0.1,
): Partial<GridDefinition> {
  const slice = speed ? 1 / steps : 1 / lbmMinStepsPerSecond;
  return {
    size,
    extent: { width: width / size, height: height / size },
    params: {
      ...defaultGridDefinition('lbm').params,
      // A fluid at rest has no inflow to set a rate by: its slice is the floor's.
      latticeSpeed: speed || defaultGridDefinition('lbm').params.latticeSpeed,
      inflow: (speed * steps) / size,
      viscosity: viscosity / (size ** 2 * slice),
      smagorinsky,
    },
  };
}
const standing = (definition: Partial<GridDefinition>): GridFieldObject => ({
  ...scalarObjectDefaults('tunnel'),
  motion: { mode: 'still' },
  kind: 'grid',
  grid: { ...defaultGridDefinition('lbm'), ...definition },
});
async function adapter(definition: Partial<GridDefinition>) {
  const node = standing(definition);
  context ??= await createWebGpuContext();
  const result = await createGridAdapter(context, node, 0);
  created.push(result);
  return result;
}
async function read(source: GPUBuffer, offset = 0, bytes = source.size - offset): Promise<Float32Array> {
  const staging = context!.device.createBuffer({ size: bytes, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  owned.push(staging);
  encoder.copyBufferToBuffer(source, offset, staging.gpu, 0, bytes);
  context!.device.gpu.queue.submit([encoder.finish()]);
  const words = new Float32Array(await staging.read(bytes));
  staging.destroy();
  owned.splice(owned.indexOf(staging), 1);
  return words;
}
const published = new Map<GridAdapter, GPUBuffer>();
function output(plate: GridAdapter): GPUBuffer {
  let target = published.get(plate);
  if (!target) {
    const buffer = context!.device.createBuffer({
      size: plate.nodes[0] * plate.nodes[1] * 5 * 4,
      usage: ['storage', 'copy_src'],
    });
    owned.push(buffer);
    target = buffer.gpu;
    published.set(plate, target);
  }
  return target;
}
const replaceGrid = (node: FieldGroupDefinition, grid: GridDefinition): FieldGroupDefinition => ({
  ...node,
  children: node.children.map((child) =>
    child.kind === 'grid' ? { ...child, grid } : child.kind === 'group' ? replaceGrid(child, grid) : child,
  ),
});
/** `count` slices (a fluid at rest, with no inflow to set a rate, runs at the floor's). */
const run = (plate: GridAdapter, count: number) =>
  plate.advance(count * lbmSlice(plate.definition), output(plate), 0);
/** Solid where `solid(x, y)` holds or is positive, written to the obstacles plane before the first slice. */
function obstacles(plate: GridAdapter, solid: (x: number, y: number) => boolean | number) {
  const [nx, ny] = plate.nodes;
  run(plate, 0);
  context!.device.gpu.queue.writeBuffer(
    plate.inspect().medium,
    0,
    Float32Array.from({ length: nx * ny }, (_, k) => Number(solid(k % nx, Math.floor(k / nx)))),
  );
}

const c = [
  [0, 0],
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
];
/** (density, u, v) in lattice units from the nine populations of a node, held as deviations from their weights. */
function moments(f: ArrayLike<number>, at = 0): readonly [number, number, number] {
  let rho = 1,
    u = 0,
    v = 0;
  c.forEach(([cx, cy], i) => {
    rho += f[at + i];
    u += cx * f[at + i];
    v += cy * f[at + i];
  });
  return [rho, u / rho, v / rho];
}
const nodeBytes = 9 * 4;

test('a channel between two walls develops the Poiseuille parabola within 1%', async () => {
  // 32 fluid rows between solid rows, halfway bounce-back walls at y = 0.5 and 32.5, the relaxation time at which that
  // wall sits exactly where the link says (Λ = (τ − ½)² = 3/16, Krüger section 5.3.3.2).
  const rows = 32,
    magic = Math.sqrt(3 / 16) / 3,
    plate = await adapter(lattice(128, rows + 2, 0.03, magic, 0));
  obstacles(plate, (_, y) => y === 0 || y === rows + 1);
  run(plate, 20000);
  const [nx] = plate.nodes,
    state = await read(plate.inspect().current),
    profile = Array.from({ length: rows }, (_, k) => moments(state, 9 * ((k + 1) * nx + 64))[1]);
  const mean = profile.reduce((total, u) => total + u, 0) / rows,
    peak = 1.5 * mean;
  const worst = Math.max(
    ...profile.map((u, k) => {
      const s = (k + 0.5) / rows;
      return Math.abs(u - 6 * mean * s * (1 - s)) / peak;
    }),
  );
  // Friction needs a pressure drop along the channel, so the density would have to rise at the inflow. The sponge there
  // swallows pressure waves by pulling the density back to 1, which leaves a mean of 0.027 of the 0.03 that blows in.
  // The scenes have slip walls and no such drop.
  expect(mean).toBeGreaterThan(0.026);
  expect(mean).toBeLessThan(0.031);
  expect(worst).toBeLessThan(0.01);
  expect(plate.halted).toBe(false);
}, 180_000);

/**
 * One slice of a single node `from` holding 0.01 in population `i` (relaxation time 1: the collision leaves only the moments),
 * read back at node `at` as (ρ, ρu, ρv).
 */
async function oneSlice(
  from: readonly [number, number],
  i: number,
  at: readonly [number, number],
  solid: (x: number, y: number) => boolean,
) {
  const plate = await adapter(lattice(64, 32, 0, 1 / 6, 0)),
    node = ([x, y]: readonly [number, number]) => (y * plate.nodes[0] + x) * nodeBytes;
  obstacles(plate, solid);
  const f = new Float32Array(9);
  f[i] = 0.01;
  context!.device.gpu.queue.writeBuffer(plate.inspect().current, node(from), f);
  run(plate, 1);
  const [rho, u, v] = moments(await read(plate.inspect().current, node(at), nodeBytes));
  return [rho, rho * u, rho * v];
}

test('a wall node sends a population back the way it came (halfway bounce-back)', async () => {
  // Heading east into a solid node, the population returns heading west: momentum -0.01, not lost to the wall.
  const [rho, u, v] = await oneSlice([10, 5], 1, [10, 5], (x, y) => x === 11 && y === 5);
  expect(rho).toBeCloseTo(1.01, 5);
  expect(u).toBeCloseTo(-0.01, 5);
  expect(v).toBeCloseTo(0, 6);
}, 60_000);

test('the top edge is a slip wall: a population leaving it returns with its y component flipped and its x kept', async () => {
  // Heading (1, -1) out of row 0 from node (9, 0): node (10, 0) receives it as (1, +1), the mirror of its stream out.
  const [rho, u, v] = await oneSlice([9, 0], 8, [10, 0], () => false);
  expect(rho).toBeCloseTo(1.01, 5);
  expect(u).toBeCloseTo(0.01, 5);
  expect(v).toBeCloseTo(0.01, 5);
}, 60_000);

/** A solid disc of radius `radius` at (cx, cy), half a node off the axis so the street starts. */
const disc = (cx: number, cy: number, radius: number) => (x: number, y: number) =>
  Math.hypot(x - cx, y - cy) <= radius;

/** The shift in samples, up to `most` either way, at which the far series repeats the near one best: 0 for a standing wave. */
function delay(near: readonly number[], far: readonly number[], most: number) {
  let best = { shift: 0, match: -Infinity };
  for (let shift = -most; shift <= most; shift++) {
    let match = 0;
    for (let k = most; k < near.length - most; k++) {
      match += near[k] * far[k + shift];
    }
    if (match > best.match) {
      best = { shift, match };
    }
  }
  return best.shift;
}

test('a cylinder at Re 100 sheds a street that travels at a Strouhal number of 0.16-0.20, with a drag coefficient of 1.2-2.4 and a lift that averages to nothing', async () => {
  // D = 30 nodes in a channel 200 high, whose 15% blockage lifts the free-stream drag of 1.3 toward 1.7; lattice speed 0.06.
  const diameter = 30,
    speed = 0.06,
    plate = await adapter(lattice(400, 200, speed, (speed * diameter) / 100)),
    sum = createPlaneSum(context!.device.gpu);
  owned.push({ destroy: () => sum.dispose() });
  obstacles(plate, disc(80, 100.5, diameter / 2));
  run(plate, 14000);
  const every = 50,
    count = 500,
    across = async (x: number) =>
      moments(await read(plate.inspect().current, (100 * 400 + x) * nodeBytes, nodeBytes))[2];
  const near: number[] = [],
    far: number[] = [],
    drag: number[] = [],
    lift: number[] = [];
  for (let k = 0; k < count; k++) {
    run(plate, every);
    // Five and six and a half diameters downstream on the axis.
    const [v, later, force] = await Promise.all([
      across(80 + 5 * diameter),
      across(80 + 6.5 * diameter),
      forceOn(plate, sum, 80, 100.5, diameter),
    ]);
    near.push(v);
    far.push(later);
    drag.push(force.drag);
    lift.push(force.lift);
  }
  const middle = mean(near),
    rises = near.flatMap((v, k) => (k > 0 && near[k - 1] < middle && v >= middle ? [k] : [])),
    strouhal = ((rises.length - 1) * diameter) / ((rises.at(-1)! - rises[0]) * every * speed),
    late = delay(near, far, 28),
    amplitude = Math.max(...lift.map(Math.abs)),
    reading = `${rises.length} rises, St ${strouhal.toFixed(3)}, delay ${late * every} steps, Cd ${mean(drag).toFixed(3)}, mean Cl ${mean(lift).toFixed(4)}, Cl peak ${amplitude.toFixed(3)}`;
  expect(plate.halted).toBe(false);
  expect(Math.max(...near.map(Math.abs)), reading).toBeGreaterThan(0.01);
  expect(rises.length, reading).toBeGreaterThan(5);
  expect(strouhal, reading).toBeGreaterThan(0.16);
  expect(strouhal, reading).toBeLessThan(0.2);
  // 45 nodes at the wind's speed are 750 steps, and the wake lags a little; a standing wave has 0 or half a beat, 1400.
  expect(late * every, reading).toBeGreaterThan(600);
  expect(late * every, reading).toBeLessThan(1100);
  expect(mean(drag), reading).toBeGreaterThan(1.2);
  expect(mean(drag), reading).toBeLessThan(2.4);
  // The street swings the lift by a few tenths of Cd; its mean over whole periods is a small part of that.
  expect(amplitude, reading).toBeGreaterThan(0.1);
  expect(Math.abs(mean(lift)), reading).toBeLessThan(0.1 * amplitude);
}, 60_000);

test('the tunnel does not ring at its quarter-wave period', async () => {
  // An empty tunnel in a steady wind gets its slowest standing wave: a density highest at the inflow and 0 at the outflow.
  // It swings once in four crossings at c_s = 1/√3. A sponge that relaxes the density alone reflects it whole.
  const speed = 0.06,
    plate = await adapter(lattice(400, 32, speed, 0.02)),
    [nx, ny] = plate.nodes,
    weights = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36],
    crossing = nx * Math.sqrt(3);
  obstacles(plate, () => false);
  run(plate, 8000);
  const state = await read(plate.inspect().current);
  for (let k = 0; k < nx * ny; k++) {
    const wave = 0.02 * Math.cos(((Math.PI / 2) * (k % nx)) / nx);
    weights.forEach((w, i) => (state[9 * k + i] += w * wave));
  }
  context!.device.gpu.queue.writeBuffer(plate.inspect().current, 0, state);
  /** How far the velocity between the sponges strays from the wind, in shares of the wave's own 0.02 c_s. */
  const stray = async () => {
    const now = await read(plate.inspect().current);
    let most = 0;
    for (let x = 0.1 * nx; x < 0.9 * nx; x++) {
      most = Math.max(most, Math.abs(moments(now, 9 * (16 * nx + x))[1] - speed));
    }
    return most / (0.02 / Math.sqrt(3));
  };
  run(plate, Math.round(crossing / 2));
  const before = await stray();
  // Three crossings in, the velocity of a wave that rings is at its peak again: 0.88 with the density alone relaxed.
  run(plate, Math.round(2.5 * crossing));
  const after = await stray(),
    reading = `${before.toFixed(3)} at first, ${after.toFixed(3)} after three crossings`;
  expect(before, reading).toBeGreaterThan(0.4);
  expect(after, reading).toBeLessThan(0.1);
}, 60_000);

async function cylinderAt(reynolds: number, smagorinsky: number) {
  const diameter = 30,
    speed = 0.06,
    plate = await adapter(lattice(400, 200, speed, (speed * diameter) / reynolds, smagorinsky));
  obstacles(plate, disc(80, 100.5, diameter / 2));
  run(plate, 20000);
  const state = await read(plate.inspect().current);
  let fastest = 0,
    densest = 0;
  for (let k = 0; k < state.length / 9; k++) {
    const [rho, u, v] = moments(state, 9 * k);
    fastest = Math.max(fastest, Math.hypot(u, v));
    densest = Math.max(densest, Math.abs(rho - 1));
  }
  return { plate, fastest, densest };
}

test('a cylinder at Re 1000 stays bounded with the eddy viscosity', async () => {
  const { plate, fastest, densest } = await cylinderAt(1000, 0.1);
  expect(plate.halted).toBe(false);
  expect(fastest).toBeLessThan(0.25);
  // The impulsive start rings the tunnel by about u / c_s = 10%.
  expect(densest).toBeLessThan(0.2);
}, 180_000);

test('at Re 10000 the eddy viscosity keeps the cylinder bounded where plain BGK runs away', async () => {
  const smooth = await cylinderAt(10000, 0.1);
  expect(smooth.plate.halted).toBe(false);
  expect(smooth.fastest).toBeLessThan(0.3);
  const plain = await cylinderAt(10000, 0);
  expect(plain.plate.halted || !(plain.fastest < 0.3)).toBe(true);
}, 180_000);

test.each([
  ['grid-lbm-wind-tunnel', [-0.3, 0.1], [0.3, 0.43]],
  ['grid-lbm-karman', [-0.3, 0.4], [0.06, 0.5]],
  ['grid-lbm-car', [-0.3, 0.1], [0.21, 0.76]],
  ['grid-lbm-spinning-ball', [-0.3, 0.1], [0.24, 0.5]],
] as const)(
  'the %s scene develops its flow without a halt: the wind upstream of the body, rest inside it',
  async (id, upstream, inside) => {
    const { document, workspace } = createFieldScene(id),
      canvas = window.document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    window.document.body.append(canvas);
    let halted = false;
    const session = new FieldSession(canvas, {
      onEvent: (event) => (halted ||= event.kind === 'grid-halted'),
    });
    sessions.push(session);
    await session.ready;
    let commit: FieldSessionCommit = await session.replace(document, workspace);
    const descriptor = commit.outputs.find((item) => item.descriptor.ref.object === `${id}-grid`)!.descriptor;
    // The wind crosses the picture in about 4 s. A read a second lets the GPU catch up and a halt land.
    for (let second = 0; second < 5; second++) {
      commit = await session.advance(1);
      const observed = await session.observe(
        {
          view: 0,
          kind: 'samples',
          output: descriptor.ref,
          latticeId: descriptor.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points: [upstream, inside],
        },
        commit.generation.document,
      );
      if (observed.kind !== 'samples') {
        throw Error('Missing samples');
      }
      const [far, wall] = observed.samples;
      expect(far.components[0]).toBeGreaterThan(0.8 * windSpeed);
      expect(far.components[0]).toBeLessThan(1.2 * windSpeed);
      expect(Math.hypot(...wall.components)).toBeLessThan(0.05 * windSpeed);
    }
    expect(halted).toBe(false);
  },
  60_000,
);

test('a wind scene runs in the app without the grid blowing up', async () => {
  const host = window.document.createElement('div');
  window.document.body.append(host);
  const mounted = mountMainExplorer(host, initialMainRecipe('grid-lbm-wind-tunnel'));
  try {
    const controller = mounted.controller;
    await controller.ready;
    await expect
      .poll(() => controller.committed.value !== null && !controller.busy.value, { timeout: 20000 })
      .toBe(true);
    for (let now = 0, halted = false; now < SCENE_SECONDS * 1000 && !halted; now += 16) {
      await controller.frame(now);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      halted = controller.startedAgain.value !== undefined;
      expect(halted).toBe(false);
    }
    // The loop did advance the scene, not idle.
    expect(controller.committed.value!.time).toBeGreaterThan(SCENE_SECONDS * 0.9);
  } finally {
    mounted.dispose();
    host.remove();
  }
}, 60_000);

test('a grid Flow reads its speed and curl: speed is |u|, and curl is positive counterclockwise as drawn, with Vorticity', async () => {
  const { document, workspace: scene } = createFieldScene('grid-lbm-karman'),
    grid = descendants(document.root).find((node) => node.kind === 'grid')!,
    pick = (suffix: string) => outputChoices([grid]).find((choice) => choice.label.endsWith(suffix))!.output;
  const outputs = [
    pick(' · Velocity'),
    pick(' · speed'),
    pick(' · curl'),
    pick(' · Vorticity'),
    pick(' · divergence'),
  ];
  // One view per output: view 0 keeps the Flow and the others are copies re-pointed.
  let workspace = scene;
  const ids = [activeViews(scene)[0].id];
  for (let k = 1; k < outputs.length; k++) {
    const added = withAddedView(workspace, ids[0])!;
    workspace = withSelectedOutput(added.workspace, [added.id], outputs[k]);
    ids.push(added.id);
  }
  const canvas = window.document.createElement('canvas');
  canvas.width = canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  await session.replace(document, workspace);
  await session.advance(1);
  const commit = await session.advance(1);
  // Just above the post (y down), where the flow speeds up away from its wall, then just below, and the wake.
  const points = [
    [0.06, 0.452],
    [0.06, 0.548],
    [0.2, 0.47],
    [0.2, 0.53],
    [-0.3, 0.4],
    // Inside the post.
    [0.06, 0.5],
  ] as const;
  const at = async (k: number) => {
    const descriptor = commit.outputs.find(
        (item) => fieldRefKey(item.descriptor.ref) === fieldRefKey(outputs[k]),
      )!.descriptor,
      observed = await session.observe(
        {
          view: ids[k],
          kind: 'samples',
          output: descriptor.ref,
          latticeId: descriptor.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points,
        },
        commit.generation.document,
      );
    if (observed.kind !== 'samples') {
      throw Error('Missing samples');
    }
    return observed.samples;
  };
  // One capture at a time.
  const [flow, speed, curl, vorticity, divergence] = [
    await at(0),
    await at(1),
    await at(2),
    await at(3),
    await at(4),
  ];
  const outside = points.slice(0, 5);
  outside.forEach((_, p) => {
    expect(speed[p].components[0]).toBeCloseTo(Math.hypot(...flow[p].components), 3);
    expect(Number.isFinite(curl[p].components[0])).toBe(true);
  });
  expect(speed[4].components[0]).toBeGreaterThan(0.3);
  // Counterclockwise as drawn: a wall below the flow shears it clockwise (negative), a wall above it the other way.
  expect(curl[0].components[0]).toBeLessThan(-1);
  expect(curl[1].components[0]).toBeGreaterThan(1);
  // The solver's Vorticity is the same quantity, read from its own plane: the ratio is the central difference's
  // against the solver's, which a factor 2 in the divisor would break.
  for (const p of [0, 1]) {
    expect(Math.sign(vorticity[p].components[0])).toBe(Math.sign(curl[p].components[0]));
    expect(curl[p].components[0] / vorticity[p].components[0]).toBeGreaterThan(0.8);
    expect(curl[p].components[0] / vorticity[p].components[0]).toBeLessThan(1.25);
  }
  // A reading in a wall is no value, like the solver's own output there.
  expect(curl[5].nativeValid).toBe(false);
  expect(divergence[5].nativeValid).toBe(false);
  expect(curl[0].nativeValid && divergence[0].nativeValid).toBe(true);
}, 120_000);

test('the Pressure output is c_s² (ρ − 1) of the Density output, 0 at rest', async () => {
  const plate = await adapter(lattice(32, 16, 0, 1 / 6, 0)),
    [nx, ny] = plate.nodes,
    count = nx * ny,
    weights = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36],
    planes = async () => {
      run(plate, 0);
      const words = await read(output(plate));
      return {
        density: words.subarray(3 * count, 4 * count),
        pressure: words.subarray(4 * count, 5 * count),
      };
    };
  // The first advance restarts the grid, so the state is written after it: ρ = 1 + 0.001 x with no velocity, in all three
  // levels (the output mixes the previous and the current).
  expect((await planes()).pressure.every((p) => p === 0)).toBe(true);
  const state = new Float32Array(count * 9);
  for (let node = 0; node < count; node++) {
    weights.forEach((w, i) => (state[node * 9 + i] = w * 0.001 * (node % nx)));
  }
  const { current, previous, third } = plate.inspect();
  [current, previous, third].forEach((level) => context!.device.gpu.queue.writeBuffer(level, 0, state));
  const { density, pressure } = await planes();
  expect(density[nx - 1]).toBeCloseTo(1 + 0.001 * (nx - 1), 5);
  for (let node = 0; node < count; node++) {
    expect(pressure[node]).toBeCloseTo((density[node] - 1) / 3, 6);
  }
  expect(pressure[nx - 1]).toBeGreaterThan(0.01 / 3);
}, 60_000);

const mean = (values: number[]) => values.reduce((total, v) => total + v, 0) / values.length;

/** Drag and lift coefficients of the cylinder at (cx, cy) read from the force plane, in a box around it. */
function forceOn(
  plate: GridAdapter,
  sum: ReturnType<typeof createPlaneSum>,
  cx: number,
  cy: number,
  diameter: number,
) {
  const reach = Math.ceil(diameter / 2) + 4;
  return sum
    .read(plate.inspect().meanSquare, plate.nodes, 2, {
      x0: Math.floor(cx) - reach,
      y0: Math.floor(cy) - reach,
      x1: Math.floor(cx) + reach,
      y1: Math.floor(cy) + reach,
    })
    .then(([x, y]) => lbmCoefficients(plate.definition, diameter / size, [x, y]));
}

/** The Re 100 cylinder of the test above at a fixed world inflow, run at lattice speed `latticeSpeed`: its mean drag. */
async function dragAtLatticeSpeed(latticeSpeed: number) {
  // World inflow 1.2 on 100 nodes a unit is lattice speed 0.06 at 2000 steps a second; ν = 0.3 · 1.2 / 100 is Re 100 on 0.3.
  const diameter = 30,
    definition = lattice(400, 200, 0.06, (0.06 * diameter) / 100),
    plate = await adapter({ ...definition, params: { ...definition.params, latticeSpeed } }),
    sum = createPlaneSum(context!.device.gpu);
  owned.push({ destroy: () => sum.dispose() });
  obstacles(plate, disc(80, 100.5, diameter / 2));
  plate.advance(7, output(plate), 0);
  const drag: number[] = [];
  for (let k = 0; k < 400; k++) {
    plate.advance(0.025, output(plate), 0);
    drag.push((await forceOn(plate, sum, 80, 100.5, diameter)).drag);
  }
  return { reynolds: lbmReynolds(plate.definition, 0.3), drag: mean(drag), halted: plate.halted };
}

test('one Re 100 cylinder at two lattice speeds has the same Reynolds number and a mean drag within 3%', async () => {
  const slow = await dragAtLatticeSpeed(0.04),
    fast = await dragAtLatticeSpeed(0.06);
  expect(slow.reynolds).toBeCloseTo(100, 6);
  expect(fast.reynolds).toBe(slow.reynolds);
  expect(slow.halted || fast.halted).toBe(false);
  const reading = `Cd ${slow.drag.toFixed(3)} at 0.04, ${fast.drag.toFixed(3)} at 0.06`;
  expect(fast.drag, reading).toBeGreaterThan(1.2);
  expect(Math.abs(slow.drag - fast.drag) / fast.drag, reading).toBeLessThan(0.03);
}, 600_000);

/**
 * A scene's obstacle groups in a grid of its own definition: the obstacle plane solid where a group (frames patched by
 * `moved`, by node id) covers a node; a group combines its children by its method and blend, nested groups included,
 * and the groups are a hard union. It has `nodes` a unit: by default fewer than any wind scene, for a short test.
 */
function sceneObstacles(
  id: WindSceneId,
  groupIds: readonly string[],
  moved: Readonly<Record<string, Partial<CompositionFrame>>> = {},
  nodes = 256,
) {
  const { document } = createFieldScene(id),
    tunnel = descendants(document.root),
    grid = { ...(tunnel.find((node) => node.id === `${id}-grid`) as GridFieldObject).grid, size: nodes },
    // A node's depth at world (x, y) under the frame `parent`, positive inside.
    depth = (node: FieldObjectDefinition, parent: CompositionFrame): ((x: number, y: number) => number) => {
      const frame = composeCompositionFrames(parent, { ...node.frame, ...moved[node.id] });
      if (node.kind === 'group') {
        const aggregate = node.aggregate?.kind === 'scalar' ? node.aggregate : null,
          combine = createCombiner(aggregate?.method ?? 'union', { blend: aggregate?.blend }),
          children = node.children.filter(({ enabled }) => enabled).map((child) => depth(child, frame));
        return (x, y) => combine(children.map((child) => child(x, y)));
      }
      const { offset = 0 } = node as { offset?: number },
        { shape, aspect = 1 } = (node as { producer: { shape: ShapeKind; aspect?: number } }).producer,
        c = Math.cos(-frame.rotation),
        s = Math.sin(-frame.rotation);
      return (x, y) =>
        offset +
        frame.size *
          shapeDistance(
            shape,
            aspect,
            (c * (x - frame.x) - s * (y - frame.y)) / frame.size,
            (s * (x - frame.x) + c * (y - frame.y)) / frame.size,
          );
    },
    groups = groupIds.map((groupId) =>
      depth(
        tunnel.find((node) => node.id === groupId)!,
        { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      ),
    ),
    // Node centres: rows from the top at y = 0, columns from the tunnel's left end.
    left = 0.5 - grid.extent.width / 2,
    solid = (x: number, y: number) =>
      Math.max(...groups.map((group) => group(left + (x + 0.5) / grid.size, (y + 0.5) / grid.size)));
  return { grid, solid };
}

/** Mean drag and lift coefficients of a wind scene's bodies, each over its own stretch of world x and over `seconds` from `after`, and how far the lift strays from its mean. */
async function meanForces(
  { grid, solid }: ReturnType<typeof sceneObstacles>,
  ranges: readonly (readonly [number, number])[] = [[-1, 2]],
  after = 5,
  seconds = 5,
) {
  const plate = await adapter(grid),
    sum = createPlaneSum(context!.device.gpu);
  owned.push({ destroy: () => sum.dispose() });
  obstacles(plate, solid);
  plate.advance(after, output(plate), 0);
  const left = 0.5 - grid.extent.width / 2;
  const samples: { drag: number; lift: number }[][] = ranges.map(() => []);
  for (let k = 0; k < 100; k++) {
    plate.advance(seconds / 100, output(plate), 0);
    for (const [at, [from, to]] of ranges.entries()) {
      const [x, y] = await sum.read(plate.inspect().meanSquare, plate.nodes, 2, {
        x0: Math.floor((from - left) * grid.size),
        y0: 0,
        x1: Math.ceil((to - left) * grid.size),
        y1: plate.nodes[1],
      });
      samples[at].push(lbmCoefficients(grid, grid.reynoldsLength!, [x, y]));
    }
  }
  expect(plate.halted).toBe(false);
  return samples.map((series) => {
    const lift = mean(series.map((f) => f.lift));
    return {
      drag: mean(series.map((f) => f.drag)),
      lift,
      swing: Math.sqrt(mean(series.map((f) => (f.lift - lift) ** 2))),
    };
  });
}

test('the car close behind the van drags less than the van and less than far behind it', async () => {
  const behind = async (rear: number) => {
    const middle = (0.2 + rear) / 2;
    const [van, car] = await meanForces(
      sceneObstacles('grid-lbm-car', ['front', 'rear'], { rear: { x: rear } }),
      [
        [-1, middle],
        [middle, 2],
      ],
      5,
      15,
    );
    return { van: van.drag, car: car.drag };
  };
  const close = await behind(0.6),
    far = await behind(1.15),
    reading = JSON.stringify({ close, far });
  expect(close.car, reading).toBeLessThan(0.7 * close.van);
  expect(close.car, reading).toBeLessThan(0.8 * far.car);
}, 300_000);

test('the wing on its balance lifts and drags as the same model did in its own program', async () => {
  const { document } = createFieldScene('grid-lbm-wind-tunnel'),
    { grid } = descendants(document.root).find(({ kind }) => kind === 'grid') as GridFieldObject,
    at = async (tilt: number) =>
      (
        await meanForces(
          { grid: { ...grid, params: { ...grid.params, tilt } }, solid: () => 0 },
          undefined,
          8,
          8,
        )
      )[0];
  const [best, steep] = [await at(8), await at(16)],
    reading = JSON.stringify({ best, steep });
  // Measured in docs/field-experiments.md, "The wing": 0.82 and 0.071 at 8 degrees, 1.26 and 0.206 at 16.
  expect(Math.abs(best.lift - 0.82), reading).toBeLessThan(0.05);
  expect(Math.abs(best.drag - 0.071), reading).toBeLessThan(0.01);
  expect(Math.abs(steep.lift - 1.26), reading).toBeLessThan(0.08);
  expect(Math.abs(steep.drag - 0.206), reading).toBeLessThan(0.03);
}, 300_000);

test('a quick pull of the wing from 8 to 24 degrees lifts it far above what it holds there, drops it below and settles', async () => {
  const { document } = createFieldScene('grid-lbm-wind-tunnel'),
    node = descendants(document.root).find(({ kind }) => kind === 'grid') as GridFieldObject,
    tilted = (tilt: number): GridDefinition => ({ ...node.grid, params: { ...node.grid.params, tilt } }),
    plate = await adapter(tilted(8)),
    sum = createPlaneSum(context!.device.gpu);
  owned.push({ destroy: () => sum.dispose() });
  plate.advance(8, output(plate), 0);
  // Where `adapter` stood it: at the scene's place it would need new storage.
  plate.update(standing(tilted(24)));
  // 16 degrees at 60 a second.
  const turn = 16 / 60;
  plate.advance(turn, output(plate), 0);
  expect(plate.wing!.tilt).toBeCloseTo(24, 1);
  const lifts: number[] = [],
    each = 0.05;
  for (let k = 0; k < 150; k++) {
    plate.advance(each, output(plate), 0);
    const [x, y] = await sum.read(plate.inspect().meanSquare, plate.nodes, 2, {
      x0: 0,
      y0: 0,
      x1: plate.nodes[0],
      y1: plate.nodes[1],
    });
    lifts.push(lbmCoefficients(node.grid, node.grid.reynoldsLength!, [x, y]).lift);
  }
  expect(plate.halted).toBe(false);
  // Means over half a second, by the seconds from the end of the turn to the end of each.
  const wide = Math.round(0.5 / each),
    means = lifts.slice(wide - 1).map((_, k) => mean(lifts.slice(k, k + wide))),
    after = (k: number) => (k + wide) * each,
    peak = Math.max(...means),
    low = Math.min(...means.slice(means.indexOf(peak))),
    settled = mean(lifts.slice(Math.round(5.5 / each))),
    reading = JSON.stringify({
      peak,
      peakAt: after(means.indexOf(peak)),
      low,
      lowAt: after(means.indexOf(low)),
      settled,
    });
  // docs/field-experiments.md, "The wing": 2.33 after 0.8 s, 1.16 after some 3.3 s, then 1.35 to 1.41.
  expect(Math.abs(peak - 2.33), reading).toBeLessThan(0.2);
  expect(after(means.indexOf(peak)), reading).toBeLessThan(1.3);
  expect(Math.abs(low - 1.16), reading).toBeLessThan(0.12);
  expect(after(means.indexOf(low)), reading).toBeGreaterThan(2.5);
  expect(after(means.indexOf(low)), reading).toBeLessThan(4.5);
  expect(Math.abs(settled - 1.38), reading).toBeLessThan(0.1);
}, 300_000);

test('a spinning cylinder is pulled up with the published force, and fast spin stops its shedding', async () => {
  // Mittal and Kumar (J. Fluid Mech. 476, 2003, figure 11) in open air at Re 200: Cl about 2.4 at spin 1 and 5.3 at spin 2.
  const at = async (spin: number, nodes?: number) => {
    const { grid, solid } = sceneObstacles('grid-lbm-spinning-ball', ['ball'], {}, nodes);
    return (
      await meanForces({ grid: { ...grid, params: { ...grid.params, spin } }, solid }, undefined, 10)
    )[0];
  };
  // The fastest spin on the scene's own nodes: on 256 it halts.
  const [one, two, fast] = [await at(1), await at(2), await at(2.5, 384)],
    reading = JSON.stringify({ one, two, fast });
  expect(Math.abs(one.lift / 2.4 - 1), reading).toBeLessThan(0.25);
  expect(Math.abs(two.lift / 5.3 - 1), reading).toBeLessThan(0.25);
  expect(fast.swing, reading).toBeLessThan(one.swing / 5);
}, 300_000);

test('raising the inflow live from 0.2 to 1 does not halt the grid, as the same rise at a fixed rate would', async () => {
  // The lattice speed is held, so the faster inflow runs 5 times the steps a second instead of a 5 times faster lattice flow.
  const { document, workspace } = createFieldScene('grid-lbm-car'),
    grid = (descendants(document.root).find((node) => node.id === 'grid-lbm-car-grid') as GridFieldObject)
      .grid,
    withInflow = (inflow: number, latticeSpeed: number): GridDefinition => ({
      ...grid,
      size: 128,
      params: { ...grid.params, inflow, latticeSpeed },
    });
  /** The wake's speed 2 s after the rise, and whether the grid halted. */
  const raised = async (latticeSpeed: number) => {
    const canvas = window.document.createElement('canvas');
    canvas.width = canvas.height = 64;
    window.document.body.append(canvas);
    let halted = false;
    const session = new FieldSession(canvas, {
      onEvent: (event) => (halted ||= event.kind === 'grid-halted'),
    });
    sessions.push(session);
    await session.ready;
    let commit = await session.replace(
      { ...document, root: replaceGrid(document.root, withInflow(0.2, 0.06)) },
      workspace,
    );
    const descriptor = commit.outputs.find(
      (item) => item.descriptor.ref.object === 'grid-lbm-car-grid',
    )!.descriptor;
    /** Runs `seconds` in quarters, each ended by a read of the wake: the GPU has caught up and a halt has landed. */
    const runCar = async (seconds: number) => {
      let speed = 0;
      for (let t = 0; t < seconds; t += 0.25) {
        commit = await session.advance(0.25);
        const observed = await session.observe(
          {
            view: 0,
            kind: 'samples',
            output: descriptor.ref,
            latticeId: descriptor.lattice.id,
            policyRevision: 0,
            geometryRevision: 0,
            points: [[0.8, 0.3]],
          },
          commit.generation.document,
        );
        speed = observed.kind === 'samples' ? Math.hypot(...observed.samples[0].components) : NaN;
      }
      return speed;
    };
    expect(await runCar(4)).toBeGreaterThan(0.05);
    expect(halted).toBe(false);
    await session.edit([
      { kind: 'replace-grid', target: 'grid-lbm-car-grid', grid: withInflow(1, latticeSpeed) },
    ]);
    return { speed: await runCar(2), halted };
  };
  // The wake moves at about the inflow: 1, five times the first. A halted grid reads 0.
  const held = await raised(0.06);
  expect(held.halted).toBe(false);
  expect(held.speed).toBeGreaterThan(0.3);
  expect((await raised(0.3)).halted).toBe(true);
}, 60_000);

test('the force on a cylinder is the momentum the flow loses between two columns around it', async () => {
  // A steady Re 20 flow past a cylinder on the channel's axis: the x momentum crossing the link between columns a and a + 1
  // less that crossing the link between b and b + 1 is what the cylinder takes, and a symmetric body has no lift. Away from
  // the inflow column and the sponge, which add momentum of their own.
  const diameter = 30,
    speed = 0.06,
    plate = await adapter(lattice(400, 200, speed, (speed * diameter) / 20)),
    sum = createPlaneSum(context!.device.gpu);
  owned.push({ destroy: () => sum.dispose() });
  obstacles(plate, disc(80, 99.5, diameter / 2));
  run(plate, 40000);
  const [nx, ny] = plate.nodes,
    state = await read(plate.inspect().current),
    // The x momentum crossing the link between columns x and x + 1, summed over the rows: the eastward populations of x
    // and the westward ones of x + 1, full populations (the weights add the rest pressure 1/3 of each row).
    flux = (x: number) => {
      let total = 0;
      for (let y = 0; y < ny; y++) {
        for (const i of [1, 5, 8]) {
          total += state[9 * (y * nx + x) + i] + 1 / (i === 1 ? 9 : 36);
        }
        for (const i of [3, 6, 7]) {
          total += state[9 * (y * nx + x + 1) + i] + 1 / (i === 3 ? 9 : 36);
        }
      }
      return total;
    },
    taken = flux(30) - flux(200),
    [forceX, forceY] = await sum.read(plate.inspect().meanSquare, plate.nodes, 2, {
      x0: 0,
      y0: 0,
      x1: nx,
      y1: ny,
    }),
    scale = 0.5 * speed ** 2 * diameter,
    reading = `momentum ${taken.toFixed(5)}, force ${forceX.toFixed(5)}, lift ${forceY.toExponential(2)}, Cd ${(forceX / scale).toFixed(3)}`;
  expect(plate.halted).toBe(false);
  expect(forceX, reading).toBeGreaterThan(0);
  expect(Math.abs(forceX - taken) / forceX, reading).toBeLessThan(0.03);
  expect(Math.abs(forceY), reading).toBeLessThan(1e-3 * forceX);
}, 300_000);

test('the force on a solid node is 2 c f of the population heading into it, and lift is up as drawn', async () => {
  // A population of 0.01 at node (10, 5) heading east into a solid node, then south (+y, down as drawn) into another.
  const plate = await adapter(lattice(64, 32, 0.03, 1 / 6, 0)),
    sum = createPlaneSum(context!.device.gpu);
  owned.push({ destroy: () => sum.dispose() });
  const [nx, ny] = plate.nodes;
  for (const [population, solid, expected] of [
    [1, [11, 5], [0.02, 0]],
    [2, [10, 6], [0, 0.02]],
  ] as const) {
    obstacles(plate, (x, y) => x === solid[0] && y === solid[1]);
    const f = new Float32Array(9);
    f[population] = 0.01;
    context!.device.gpu.queue.writeBuffer(plate.inspect().current, (5 * nx + 10) * nodeBytes, f);
    run(plate, 0);
    const [fx, fy] = await sum.read(plate.inspect().meanSquare, plate.nodes, 2, {
      x0: 0,
      y0: 0,
      x1: nx,
      y1: ny,
    });
    expect(fx).toBeCloseTo(expected[0], 6);
    expect(fy).toBeCloseTo(expected[1], 6);
    // A body pushed down as drawn has negative lift.
    const { drag, lift } = lbmCoefficients(plate.definition, 1, [fx, fy]);
    expect(Math.sign(lift)).toBe(-Math.sign(fy));
    expect(Math.sign(drag)).toBe(Math.sign(fx));
  }
}, 60_000);

test('a plane sum clips its region to the plane and survives a dispose in flight', async () => {
  const plate = await adapter(lattice(32, 16, 0, 1 / 6, 0)),
    [nx, ny] = plate.nodes,
    sum = createPlaneSum(context!.device.gpu);
  run(plate, 0);
  const plane = plate.inspect().meanSquare;
  context!.device.gpu.queue.writeBuffer(plane, 0, new Float32Array(nx * ny * 2).fill(1));
  const [all] = await sum.read(plane, plate.nodes, 2, { x0: 0, y0: 0, x1: nx, y1: ny });
  expect(all).toBe(nx * ny);
  // Past the plane on every side clips to it; a negative bound would have wrapped; an inverted or empty one is 0.
  expect((await sum.read(plane, plate.nodes, 2, { x0: -5, y0: -5, x1: nx + 9, y1: ny + 9 }))[0]).toBe(
    nx * ny,
  );
  expect((await sum.read(plane, plate.nodes, 2, { x0: 4, y0: 2, x1: 4, y1: 9 }))[0]).toBe(0);
  expect((await sum.read(plane, plate.nodes, 2, { x0: 9, y0: 2, x1: 3, y1: 9 }))[0]).toBe(0);
  const inFlight = sum.read(plane, plate.nodes, 2, { x0: 0, y0: 0, x1: nx, y1: ny });
  sum.dispose();
  expect((await inFlight)[0]).toBe(nx * ny);
  await expect(sum.read(plane, plate.nodes, 2, { x0: 0, y0: 0, x1: nx, y1: ny })).rejects.toThrow('disposed');
}, 60_000);

test('a cylinder at Re 20 has a drag coefficient of 2.2-2.44', async () => {
  // The steady Re 20 cylinder's drag falls steeply with Re, so a wrong ν_lat scale moves it where the Re 100 comparisons
  // barely do. Unconfined it is Cd ≈ 2.05 (Tritton, Dennis and Chang); here 2.32, the rest from the 7.5% blockage and the
  // cylinder sitting 6.7D behind a uniform inlet (at 2.7D it reads 2.74). The band is ±5% of that measurement (Cd is
  // deterministic): a viscosity 1.15x too high or too low falls outside it.
  const diameter = 30,
    speed = 0.06,
    plate = await adapter(lattice(600, 400, speed, (speed * diameter) / 20)),
    sum = createPlaneSum(context!.device.gpu);
  owned.push({ destroy: () => sum.dispose() });
  obstacles(plate, disc(200, 200.5, diameter / 2));
  run(plate, 30000);
  const { drag } = await forceOn(plate, sum, 200, 200.5, diameter);
  expect(plate.halted).toBe(false);
  expect(drag, `Cd ${drag.toFixed(3)}`).toBeGreaterThan(2.2);
  expect(drag, `Cd ${drag.toFixed(3)}`).toBeLessThan(2.44);
}, 180_000);
