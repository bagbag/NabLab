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
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import {
  lbmCoefficients,
  lbmMinStepsPerSecond,
  lbmReynolds,
  lbmSlice,
  lbmStepsPerSecond,
} from '../../runtime/grid-solvers/lbm';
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

/** Scene seconds the car and wing scenes must run clean. */
const SCENE_SECONDS = 10;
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
async function adapter(definition: Partial<GridDefinition>) {
  const node: GridFieldObject = {
    ...scalarObjectDefaults('tunnel'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...defaultGridDefinition('lbm'), ...definition },
  };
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
/** Solid where `solid(x, y)`, written to the obstacles plane before the first slice. */
function obstacles(plate: GridAdapter, solid: (x: number, y: number) => boolean) {
  const [nx, ny] = plate.nodes;
  run(plate, 0);
  context!.device.gpu.queue.writeBuffer(
    plate.inspect().medium,
    0,
    Float32Array.from({ length: nx * ny }, (_, k) => (solid(k % nx, Math.floor(k / nx)) ? 1 : 0)),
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
  expect(mean).toBeGreaterThan(0.029);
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

/** The probe's vertical velocity every `every` slices for `count` samples after `warm` slices. */
async function wake(plate: GridAdapter, warm: number, every: number, count: number, probe: number) {
  run(plate, warm);
  const series: number[] = [];
  for (let k = 0; k < count; k++) {
    run(plate, every);
    series.push(moments(await read(plate.inspect().current, probe * nodeBytes, nodeBytes))[2]);
  }
  return series;
}
/** A solid disc of radius `radius` at (cx, cy), half a node off the axis so the street starts. */
const disc = (cx: number, cy: number, radius: number) => (x: number, y: number) =>
  Math.hypot(x - cx, y - cy) <= radius;

test('a cylinder at Re 100 sheds a street at a Strouhal number of 0.16-0.20', async () => {
  // D = 30 nodes in a channel 200 high (15% blockage), lattice speed 0.06: ν = 0.06 · 30 / 100.
  const diameter = 30,
    speed = 0.06,
    plate = await adapter(lattice(400, 200, speed, (speed * diameter) / 100));
  obstacles(plate, disc(80, 100.5, diameter / 2));
  const every = 50,
    count = 500,
    // Five diameters downstream on the axis.
    series = await wake(plate, 14000, every, count, 100 * 400 + 80 + 5 * diameter);
  const mean = series.reduce((total, v) => total + v, 0) / count,
    rising = series.filter((v, k) => k > 0 && series[k - 1] - mean < 0 && v - mean >= 0).length,
    first = series.findIndex((v, k) => k > 0 && series[k - 1] - mean < 0 && v - mean >= 0),
    last = series.findLastIndex((v, k) => k > 0 && series[k - 1] - mean < 0 && v - mean >= 0),
    frequency = (rising - 1) / ((last - first) * every),
    strouhal = (frequency * diameter) / speed;
  expect(Math.max(...series.map(Math.abs))).toBeGreaterThan(0.01);
  const reading = `${rising} rises, St ${strouhal.toFixed(3)}`;
  expect(rising, reading).toBeGreaterThan(5);
  expect(strouhal, reading).toBeGreaterThan(0.16);
  expect(strouhal, reading).toBeLessThan(0.2);
  expect(plate.halted).toBe(false);
}, 180_000);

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

test('the wind tunnel and Kármán scenes carry the inflow upstream of their obstacle and stop the flow inside it', async () => {
  for (const [id, upstream, speed, inside] of [
    ['grid-lbm-wind-tunnel', [0.05, 0.4], 0.625, [0.3, 0.5]],
    ['grid-lbm-karman', [0.05, 0.4], 0.469, [0.25, 0.5]],
  ] as const) {
    const { document, workspace } = createFieldScene(id),
      canvas = window.document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    window.document.body.append(canvas);
    const session = new FieldSession(canvas, {});
    sessions.push(session);
    await session.ready;
    let commit: FieldSessionCommit = await session.replace(document, workspace, false);
    commit = await session.advance(0.5);
    commit = await session.advance(0.5);
    const descriptor = commit.outputs.find((item) => item.descriptor.ref.object === `${id}-grid`)!.descriptor,
      observed = await session.observe(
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
    expect(far.components[0]).toBeGreaterThan(0.8 * speed);
    expect(far.components[0]).toBeLessThan(1.2 * speed);
    expect(Math.hypot(...wall.components)).toBeLessThan(0.05 * speed);
  }
});

test.each(['grid-lbm-car', 'grid-lbm-wind-tunnel'] as const)(
  'the %s scene runs in the app for its scene seconds without the grid blowing up',
  async (id) => {
    // Each scene runs at 75% of the first lattice speed at which it halted within 10 s in Chromium and Firefox: the
    // hatchbacks at 0.12, the wing at 0.12 tilted 30 degrees.
    const host = window.document.createElement('div');
    window.document.body.append(host);
    const mounted = mountMainExplorer(host, initialMainRecipe(id));
    try {
      const controller = mounted.controller;
      await controller.ready;
      await expect
        .poll(() => controller.committed.value !== null && !controller.busy.value, { timeout: 20000 })
        .toBe(true);
      for (let now = 0, halted = false; now < SCENE_SECONDS * 1000 && !halted; now += 16) {
        await controller.frame(now);
        await new Promise((resolve) => requestAnimationFrame(resolve));
        halted = controller.haltedGrids.value.size > 0;
        expect(halted).toBe(false);
      }
      // The loop did advance the scene, not idle.
      expect(controller.committed.value!.time).toBeGreaterThan(SCENE_SECONDS * 0.9);
    } finally {
      mounted.dispose();
      host.remove();
    }
  },
  300_000,
);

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
  await session.replace(document, workspace, false);
  await session.advance(0.5);
  const commit = await session.advance(0.5);
  // Just above the cylinder (y down), where the flow speeds up away from its wall, then just below, and the wake.
  const points = [
    [0.25, 0.453],
    [0.25, 0.547],
    [0.45, 0.47],
    [0.45, 0.53],
    [0.05, 0.4],
    // Inside the cylinder.
    [0.25, 0.5],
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

test('a cylinder at Re 100 feels a drag coefficient of 1.2-2.4 and a lift that averages to nothing', async () => {
  // The Strouhal test's cylinder (15% blockage lifts the free-stream 1.3 toward 1.7), sampled for about nine periods.
  const diameter = 30,
    speed = 0.06,
    plate = await adapter(lattice(400, 200, speed, (speed * diameter) / 100)),
    sum = createPlaneSum(context!.device.gpu);
  owned.push({ destroy: () => sum.dispose() });
  obstacles(plate, disc(80, 100.5, diameter / 2));
  run(plate, 14000);
  const drag: number[] = [],
    lift: number[] = [];
  for (let k = 0; k < 500; k++) {
    run(plate, 50);
    const coefficients = await forceOn(plate, sum, 80, 100.5, diameter);
    drag.push(coefficients.drag);
    lift.push(coefficients.lift);
  }
  const amplitude = Math.max(...lift.map(Math.abs)),
    reading = `Cd ${mean(drag).toFixed(3)}, mean Cl ${mean(lift).toFixed(4)}, Cl peak ${amplitude.toFixed(3)}`;
  expect(mean(drag), reading).toBeGreaterThan(1.2);
  expect(mean(drag), reading).toBeLessThan(2.4);
  // The street swings the lift by a few tenths of Cd; its mean over whole periods is a small part of that.
  expect(amplitude, reading).toBeGreaterThan(0.1);
  expect(Math.abs(mean(lift)), reading).toBeLessThan(0.1 * amplitude);
}, 300_000);

/** The Re 100 cylinder of the tests above at a fixed world inflow, run at lattice speed `latticeSpeed`: its mean drag. */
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
 * and the groups are a hard union.
 */
function sceneObstacles(
  id: 'grid-lbm-car' | 'grid-lbm-wind-tunnel',
  groupIds: readonly string[],
  moved: Readonly<Record<string, Partial<CompositionFrame>>>,
) {
  const { document } = createFieldScene(id),
    tunnel = descendants(document.root),
    grid = (tunnel.find((node) => node.id === `${id}-grid`) as GridFieldObject).grid,
    // A node's depth at world (x, y) under the frame `parent`, positive inside.
    depth = (node: FieldObjectDefinition, parent: CompositionFrame): ((x: number, y: number) => number) => {
      const frame = composeCompositionFrames(parent, { ...node.frame, ...moved[node.id] });
      if (node.kind === 'group') {
        const aggregate = node.aggregate?.kind === 'scalar' ? node.aggregate : null,
          combine = createCombiner(aggregate?.method ?? 'union', { blend: aggregate?.blend }),
          children = node.children.map((child) => depth(child, frame));
        return (x, y) => combine(children.map((child) => child(x, y)));
      }
      const { shape, aspect = 1 } = (node as { producer: { shape: ShapeKind; aspect?: number } }).producer,
        c = Math.cos(-frame.rotation),
        s = Math.sin(-frame.rotation);
      return (x, y) =>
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
    // Node centres: columns at (i + ½)/size, rows from the grid's top edge at y = 0.25.
    solid = (x: number, y: number) =>
      groups.some((group) => group((x + 0.5) / grid.size, 0.25 + (y + 0.5) / grid.size) > 0);
  return { grid, solid };
}

/** The car scene's cars, the follower `follower` further back and the spoiler at rotation `tilt`. */
function carObstacles(follower: number, tilt: number) {
  const { document } = createFieldScene('grid-lbm-car'),
    x = descendants(document.root).find((node) => node.id === 'follower-car')!.frame.x;
  return sceneObstacles('grid-lbm-car', ['leader-car', 'follower-car'], {
    'follower-car': { x: x + follower },
    'leader-spoiler': { rotation: tilt },
  });
}

/**
 * Mean drag and lift coefficients on `length` of the obstacles in each column range of `ranges` (world x), after 5 s,
 * over the next 5 s.
 */
async function meanForces(
  { grid, solid }: ReturnType<typeof sceneObstacles>,
  length: number,
  ranges: readonly (readonly [number, number])[],
) {
  const plate = await adapter(grid),
    sum = createPlaneSum(context!.device.gpu);
  owned.push({ destroy: () => sum.dispose() });
  obstacles(plate, solid);
  plate.advance(5, output(plate), 0);
  const force = async ([from, to]: readonly [number, number]) => {
      const [x, y] = await sum.read(plate.inspect().meanSquare, plate.nodes, 2, {
        x0: Math.floor(from * grid.size),
        y0: 0,
        x1: Math.ceil(to * grid.size),
        y1: plate.nodes[1],
      });
      return lbmCoefficients(grid, length, [x, y]);
    },
    samples: { drag: number; lift: number }[][] = ranges.map(() => []);
  for (let k = 0; k < 100; k++) {
    plate.advance(0.05, output(plate), 0);
    for (const [at, range] of ranges.entries()) {
      samples[at].push(await force(range));
    }
  }
  return {
    halted: plate.halted,
    perSecond: lbmStepsPerSecond(grid),
    forces: samples.map((series) => ({
      drag: mean(series.map((f) => f.drag)),
      lift: mean(series.map((f) => f.lift)),
    })),
  };
}

/** The car scene's leader and follower forces on the car length, the follower and spoiler as in `carObstacles`. */
async function carForces(follower: number, tilt: number) {
  const {
    halted,
    perSecond,
    forces: [leader, behind],
  } = await meanForces(carObstacles(follower, tilt), 0.24, [
    [0.09, 0.35],
    [0.47 + follower, 0.73 + follower],
  ]);
  return { halted, perSecond, leader, follower: behind };
}

test('the follower drafts in the leader’s wake: its mean drag differs from the leader’s, rises as it drops back to clear air, and the spoiler’s tilt moves the lift', async () => {
  // Cd and Cl on the car length, means over 5 s after 5 s. Measured at the scene's tilt -0.3 (trailing end up): leader 2.74 against follower
  // -0.25 (the wake pushes it); follower 0.2 further back, its tail at the outflow sponge, 1.83; spoiler lift 1.79 against
  // 2.22 untilted. The tolerances are half those differences or less.
  const tilt = -0.3,
    base = await carForces(0, tilt),
    back = await carForces(0.2, tilt),
    flat = await carForces(0, 0),
    reading = JSON.stringify({ base, back, flat });
  expect(base.halted || back.halted || flat.halted).toBe(false);
  expect(base.leader.drag, reading).toBeGreaterThan(1.5);
  expect(base.leader.drag - base.follower.drag, reading).toBeGreaterThan(1);
  expect(back.follower.drag - base.follower.drag, reading).toBeGreaterThan(1);
  expect(flat.leader.lift - base.leader.lift, reading).toBeGreaterThan(0.2);
}, 900_000);

/** The wind tunnel wing's mean forces on its chord, tilted `degrees` nose up. */
async function wingForces(degrees: number) {
  const {
    halted,
    forces: [wing],
  } = await meanForces(
    sceneObstacles('grid-lbm-wind-tunnel', ['wing'], { wing: { rotation: (degrees * Math.PI) / 180 } }),
    0.2,
    [[0.18, 0.5]],
  );
  return { halted, ...wing };
}

test('the wing’s tilt moves its lift, a nose-down tilt pushes it down, and a steep tilt stalls it into drag', async () => {
  // Cd and Cl on the chord, means over 5 s after 5 s at the scene's lattice speed 0.09. Measured: level Cd 0.14 Cl 0.03;
  // 10 degrees (the scene's tilt) Cd 0.22 Cl 0.69; -10 degrees Cl -0.27; 30 degrees, the flow off the top, Cd 1.49 Cl
  // 2.23. At Re 1000 the stall shows as drag, not as a lift drop. The tolerances are half those differences or less.
  const level = await wingForces(0),
    tilted = await wingForces(10),
    down = await wingForces(-10),
    stalled = await wingForces(30),
    reading = JSON.stringify({ level, tilted, down, stalled });
  expect(level.halted || tilted.halted || down.halted || stalled.halted).toBe(false);
  expect(tilted.lift - level.lift, reading).toBeGreaterThan(0.3);
  expect(down.lift, reading).toBeLessThan(-0.1);
  expect(stalled.drag - tilted.drag, reading).toBeGreaterThan(0.4);
}, 900_000);

test('moving the follower and tilting the spoiler as edits move the solid the grid feels', async () => {
  const { document, workspace } = createFieldScene('grid-lbm-car'),
    canvas = window.document.createElement('canvas');
  canvas.width = canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit = await session.replace(document, workspace, false);
  const descriptor = commit.outputs.find(
      (item) => item.descriptor.ref.object === 'grid-lbm-car-grid',
    )!.descriptor,
    // Behind the follower (0.48-0.72), and under the spoiler's trailing end at its tilt -0.3, where a tilt of 0.3 puts it in.
    points = [
      [0.85, 0.7],
      [0.355, 0.5975],
    ] as const,
    speeds = async () => {
      commit = await session.advance(0.5);
      const observed = await session.observe(
        {
          view: 0,
          kind: 'samples',
          output: descriptor.ref,
          latticeId: descriptor.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points: [...points],
        },
        commit.generation.document,
      );
      return observed.kind === 'samples'
        ? observed.samples.map((sample) => Math.hypot(...sample.components))
        : [];
    };
  await speeds();
  const [wake, above] = await speeds();
  expect(wake).toBeGreaterThan(0.005);
  expect(above).toBeGreaterThan(0.01);
  const follower = descendants(document.root).find((node) => node.id === 'follower-car')!.frame,
    spoiler = descendants(document.root).find((node) => node.id === 'leader-spoiler')!.frame;
  await session.edit([
    { kind: 'patch-spatial-transform', target: 'follower-car', patch: { frame: { x: follower.x + 0.2 } } },
    {
      kind: 'patch-spatial-transform',
      target: 'leader-spoiler',
      patch: { frame: { rotation: -spoiler.rotation } },
    },
  ]);
  const [inside, under] = await speeds();
  expect(inside).toBeLessThan(0.002);
  expect(under).toBeLessThan(0.002);
}, 300_000);

test('raising the inflow live from 0.2 to 1 on a developed car flow does not halt the grid', async () => {
  // The lattice speed is held, so the faster inflow runs 5 times the steps a second instead of a 5 times faster lattice flow.
  const { document, workspace } = createFieldScene('grid-lbm-car'),
    grid = (descendants(document.root).find((node) => node.id === 'grid-lbm-car-grid') as GridFieldObject)
      .grid,
    // 1024 nodes a unit, where the fixed-rate flow halted: the finer the grid, the less viscosity a lattice step carries.
    withInflow = (inflow: number): GridDefinition => ({
      ...grid,
      size: 1024,
      // The lattice speed the old car ran at: at the scene's own 0.09, 5 times the inflow on 1024 nodes halts.
      params: { ...grid.params, inflow, latticeSpeed: 0.04 },
    }),
    canvas = window.document.createElement('canvas');
  canvas.width = canvas.height = 64;
  window.document.body.append(canvas);
  let halted = false;
  const session = new FieldSession(canvas, { onEvent: (event) => (halted ||= event.kind === 'grid-halted') });
  sessions.push(session);
  await session.ready;
  let commit = await session.replace(
    { ...document, root: replaceGrid(document.root, withInflow(0.2)) },
    workspace,
    false,
  );
  const descriptor = commit.outputs.find(
    (item) => item.descriptor.ref.object === 'grid-lbm-car-grid',
  )!.descriptor;
  /** Runs `seconds` in quarter-second steps, each ended by a read of the wake: the GPU has caught up and a halt has landed. */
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
          points: [[0.8, 0.4]],
        },
        commit.generation.document,
      );
      speed = observed.kind === 'samples' ? Math.hypot(...observed.samples[0].components) : NaN;
    }
    return speed;
  };
  expect(await runCar(3)).toBeGreaterThan(0.05);
  expect(halted).toBe(false);
  await session.edit([{ kind: 'replace-grid', target: 'grid-lbm-car-grid', grid: withInflow(1) }]);
  // The wake moves at about the inflow: 1, five times the first. A halted grid reads 0.
  expect(await runCar(4)).toBeGreaterThan(0.3);
  expect(halted).toBe(false);
}, 600_000);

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

test('one LBM reduction distinguishes an occupied zero-force body from empty and boundary-rim masks', async () => {
  context ??= await createWebGpuContext();
  const gpu = context.device.gpu,
    nodes = [8, 6] as const,
    count = nodes[0] * nodes[1],
    forceBuffer = gpu.createBuffer({
      size: count * 2 * 4,
      usage: 0x80 | 0x08,
    }),
    mediumBuffer = gpu.createBuffer({
      size: count * 4,
      usage: 0x80 | 0x08,
    }),
    sum = createPlaneSum(gpu);
  owned.push({ destroy: () => forceBuffer.destroy() }, { destroy: () => mediumBuffer.destroy() });
  owned.push({ destroy: () => sum.dispose() });
  gpu.queue.writeBuffer(forceBuffer, 0, new Float32Array(count * 2));
  const medium = new Float32Array(count);
  gpu.queue.writeBuffer(mediumBuffer, 0, medium);
  let result = await sum.readLbmForces(forceBuffer, mediumBuffer, nodes);
  expect(result).toEqual({ force: [0, 0], occupied: 0, rim: 0 });

  medium[3 * nodes[0] + 4] = 0.5;
  gpu.queue.writeBuffer(mediumBuffer, 0, medium);
  result = await sum.readLbmForces(forceBuffer, mediumBuffer, nodes);
  expect(result).toEqual({ force: [0, 0], occupied: 1, rim: 0 });

  medium[2 * nodes[0] + 1] = 1;
  gpu.queue.writeBuffer(mediumBuffer, 0, medium);
  result = await sum.readLbmForces(forceBuffer, mediumBuffer, nodes);
  expect(result).toEqual({ force: [0, 0], occupied: 2, rim: 1 });

  medium[2 * nodes[0] + 1] = 0;
  gpu.queue.writeBuffer(mediumBuffer, 0, medium);
  result = await sum.readLbmForces(forceBuffer, mediumBuffer, nodes);
  expect(result).toEqual({ force: [0, 0], occupied: 1, rim: 0 });

  const forces = new Float32Array(count * 2);
  forces.fill(2, 0, count);
  forces.fill(-3, count);
  gpu.queue.writeBuffer(forceBuffer, 0, forces);
  result = await sum.readLbmForces(forceBuffer, mediumBuffer, nodes);
  expect(result).toEqual({ force: [count * 2, count * -3], occupied: 1, rim: 0 });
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
