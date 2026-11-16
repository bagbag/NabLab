// Lattice Boltzmann grids on the real GPU (fx-c2uwn): the Poiseuille profile of a channel against its parabola, a cylinder
// at Re 100 shedding at a Strouhal number of 0.16-0.20, a cylinder at Re 1000 staying bounded (and blowing up without the
// eddy viscosity), and the wind tunnel and Kármán scenes read through the medium.
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { GridFieldObject } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { defaultGridDefinition, type GridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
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

/** Scene seconds the car scene must run clean. */
const CAR_SECONDS = 10;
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
  return {
    size,
    extent: { width: width / size, height: height / size },
    params: {
      ...defaultGridDefinition('lbm').params,
      steps,
      inflow: (speed * steps) / size,
      viscosity: (viscosity * steps) / size ** 2,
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
      size: plate.nodes[0] * plate.nodes[1] * 4 * 4,
      usage: ['storage', 'copy_src'],
    });
    owned.push(buffer);
    target = buffer.gpu;
    published.set(plate, target);
  }
  return target;
}
/** `lattice steps` slices. */
const run = (plate: GridAdapter, count: number) => plate.advance(count / steps, output(plate), 0);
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

test('the car scene runs in the app for its scene seconds without the grid blowing up', async () => {
  // Re 400 at a lattice speed of 0.08 halted at 0.6-1.0 s: the lattice speed, not the viscosity, keeps it stable.
  const host = window.document.createElement('div');
  window.document.body.append(host);
  const mounted = mountMainExplorer(host, initialMainRecipe('grid-lbm-car'));
  try {
    const controller = mounted.controller;
    await controller.ready;
    await expect
      .poll(() => controller.committed.value !== null && !controller.busy.value, { timeout: 20000 })
      .toBe(true);
    for (let now = 0, halted = false; now < CAR_SECONDS * 1000 && !halted; now += 16) {
      await controller.frame(now);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      halted = controller.haltedGrids.value.size > 0;
      expect(halted).toBe(false);
    }
    // The loop did advance the scene, not idle.
    expect(controller.committed.value!.time).toBeGreaterThan(CAR_SECONDS * 0.9);
  } finally {
    mounted.dispose();
    host.remove();
  }
}, 300_000);
