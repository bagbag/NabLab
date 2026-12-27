// Elastic wave grids on the real GPU (fx-ouwcg): P and S front speeds within 1% of vp and vs, the Rayleigh wave at about
// 0.92 vs for Poisson's ratio 0.25, a random state that stays bounded at the default step, a liquid that S waves do not
// enter, and the scenes' sources.
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { GridFieldObject } from '../../model/field-document';
import { createFieldScene, type FieldSceneId } from '../../model/field-scenes';
import { defaultGridDefinition, gridLattice, type GridDefinition } from '../../model/grid-field';
import { earthSeconds, quakeEarth, townForces, townNeighbour, townSurface } from '../../model/quake-ground';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FieldSession } from '../../runtime/field-session';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

let context: WebGpuContext | undefined;
const created: GridAdapter[] = [],
  owned: { destroy(): void }[] = [];
afterEach(() => {
  created.splice(0).forEach((item) => item.dispose());
  owned.splice(0).forEach((resource) => resource.destroy());
  published.clear();
  context?.dispose();
  context = undefined;
});

/** Nodes per world unit of the test grids. */
const size = 100;
const vp = 0.6,
  vs = vp / Math.sqrt(3);

async function adapter(definition: Partial<GridDefinition>, params: Record<string, number> = {}) {
  const node: GridFieldObject = {
    ...scalarObjectDefaults('rock'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('elastic'),
      size,
      ...definition,
      params: { ...defaultGridDefinition('elastic').params, pSpeed: vp, sSpeed: vs, ...params },
    },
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
      size: plate.nodes[0] * plate.nodes[1] * 8 * 4,
      usage: ['storage', 'copy_src'],
    });
    owned.push(buffer);
    target = buffer.gpu;
    published.set(plate, target);
  }
  return target;
}
/** Takes `count` whole slices; returns how many it took. */
const run = (plate: GridAdapter, count: number) =>
  plate.advance((count + 1e-6) * plate.slice, output(plate), 0);

/** The extent's node count per axis. */
const extentNodes = (plate: GridAdapter) => plate.nodes.map((n) => n - 2 * plate.band) as [number, number];

type Plane = 'divergence' | 'curl' | 'vx' | 'vy';
/** One published value at extent node (x, y), after the last `advance`. */
async function sample(plate: GridAdapter, plane: Plane, x: number, y: number): Promise<number> {
  const [nx, ny] = extentNodes(plate),
    node = y * nx + x,
    word = {
      divergence: node,
      curl: nx * ny + node,
      vx: 2 * nx * ny + 2 * node,
      vy: 2 * nx * ny + 2 * node + 1,
    }[plane];
  return (await read(output(plate), 4 * word, 4))[0];
}

type Probe = readonly [plane: Plane, x: number, y: number, from: number, to: number];
/** Per probe, the time of its largest |value| within its window of `from` to `to` s, by a parabola through the peak. */
async function arrivals(plate: GridAdapter, probes: readonly Probe[]) {
  const series = probes.map(() => [] as [number, number][]),
    end = Math.max(...probes.map(([, , , , to]) => to));
  let time = 0;
  while (time < end) {
    time += run(plate, 1) * plate.slice;
    const live = probes.map(([, , , from, to]) => time >= from && time <= to);
    const values = await Promise.all(
      probes.map(([plane, x, y], k) => (live[k] ? sample(plate, plane, x, y) : 0)),
    );
    values.forEach((value, k) => live[k] && series[k].push([time, value]));
  }
  return series.map((points) => {
    const k = points.reduce((best, [, v], i) => (Math.abs(v) > Math.abs(points[best][1]) ? i : best), 0),
      [a, b, c] = [points[k - 1][1], points[k][1], points[k + 1][1]];
    return points[k][0] + ((0.5 * (a - c)) / (a - 2 * b + c)) * plate.slice;
  });
}

/** The speed from the arrival times at two probes 0.4 apart. */
const speed = ([near, far]: readonly number[]) => 0.4 / (far - near);

test('P and S fronts travel at vp and vs within 1%', async () => {
  // A source 80 cells deep in a 240 by 160 extent; probes on its row, 40 and 80 cells to its right. An explosion has no
  // shear and a fault slip's S wave has no divergence there, so each plane sees one wave.
  const extent = { width: 2.4, height: 1.6 },
    params = { sourceX: 0.3 / 2.4, sourceY: 0.5, dropWidth: 0.05 },
    [x0, y0] = [30, 80];
  const p = await adapter({ extent }, { ...params, sourceKind: 0 }),
    s = await adapter({ extent }, { ...params, sourceKind: 1 });
  const pTimes = await arrivals(p, [
    ['divergence', x0 + 40, y0, 0.3, 1.8],
    ['divergence', x0 + 80, y0, 0.3, 1.8],
  ]);
  const sTimes = await arrivals(s, [
    ['curl', x0 + 40, y0, 0.6, 3],
    ['curl', x0 + 80, y0, 0.6, 3],
  ]);
  expect(Math.abs(speed(pTimes) / vp - 1)).toBeLessThan(0.01);
  expect(Math.abs(speed(sTimes) / vs - 1)).toBeLessThan(0.01);
  expect(p.halted || s.halted).toBe(false);
}, 120_000);

test('the surface wave runs at about 0.92 vs for Poisson ratio 0.25', async () => {
  // An explosion 0.08 under the surface; the vertical velocity on the surface row 0.6 and 1.2 from it, each read in a window
  // after its S arrival (the surface wave is the slower and stronger).
  const plate = await adapter(
    { size: 200, extent: { width: 2, height: 0.8 } },
    { sourceKind: 0, sourceX: 0.1, sourceY: 0.1, dropWidth: 0.02 },
  );
  const [x0, near, far] = [40, 160, 280],
    window = (r: number): [number, number] => [(r / vs) * 1.04, (r / (0.92 * vs)) * 1.3],
    [t1, t2] = await arrivals(plate, [
      ['vy', x0 + near, 0, ...window(near / 200)],
      ['vy', x0 + far, 0, ...window(far / 200)],
    ]);
  const speedRatio = (far - near) / 200 / (t2 - t1) / vs;
  expect(Math.abs(speedRatio / 0.92 - 1)).toBeLessThan(0.03);
}, 120_000);

/**
 * Random state in `earth` (a liquid disc of lower P speed and higher density in rock) or in uniform rock, run `slices` at the
 * time step: the largest value before and after, and whether it halted.
 */
async function randomRun(timeStep: number, slices: number, earth: boolean) {
  const plate = await adapter({ extent: { width: 0.8, height: 0.5 }, timeStep });
  run(plate, 0);
  const [nx, ny] = plate.nodes,
    count = nx * ny;
  let seed = 12345;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const level = () => Float32Array.from({ length: 5 * count }, () => 2 * random() - 1),
    { current, previous, third, medium } = plate.inspect(),
    queue = context!.device.gpu.queue;
  queue.writeBuffer(current, 0, level());
  queue.writeBuffer(previous, 0, level());
  queue.writeBuffer(third, 0, level());
  if (earth) {
    // Planes hold the value + 1 where set: P speed 0.45, S speed 0 and density 1.5 in the disc.
    const inside = (k: number) => Math.hypot((k % nx) - nx / 2, Math.floor(k / nx) - ny / 2) < 0.2 * size,
      plane = (value: number) => Float32Array.from({ length: count }, (_, k) => (inside(k) ? 1 + value : 0));
    queue.writeBuffer(medium, 0, plane(0.45));
    queue.writeBuffer(medium, 4 * count, plane(0));
    queue.writeBuffer(medium, 8 * count, plane(1.5));
  }
  const peak = async () => Math.max(...(await read(plate.inspect().current)).map(Math.abs));
  const before = await peak();
  for (let k = 0; k < slices / 500; k++) {
    run(plate, 500);
  }
  const after = await peak();
  await new Promise((resolve) => setTimeout(resolve, 300));
  run(plate, 1);
  return { before, after, halted: plate.halted };
}

test('random state stays bounded over a long run at the default step, in rock and round a liquid core', async () => {
  const step = defaultGridDefinition('elastic').timeStep,
    runs = [
      await randomRun(step, 6000, false),
      await randomRun(step, 6000, true),
      await randomRun(0.99, 6000, false),
      await randomRun(0.99, 6000, true),
    ];
  for (const result of runs) {
    expect(result.halted).toBe(false);
    expect(result.after).toBeLessThan(3 * result.before);
  }
}, 180_000);

test('a poke lands under the click: an explosion makes divergence there, a slip makes curl', async () => {
  const [x0, y0] = [80, 50],
    world = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
  // Where the largest |value| of one published plane lies after a few slices, in extent nodes.
  const peak = async (sourceKind: number, plane: 'divergence' | 'curl') => {
    const extent = { width: 1.6, height: 1 },
      plate = await adapter({ extent }, { sourceStrength: 0, sourceKind, dropWidth: 0.03 }),
      lattice = gridLattice({ ...defaultGridDefinition('elastic'), size, extent }, world),
      [nx, ny] = extentNodes(plate);
    run(plate, 0);
    plate.poke([{ x: (lattice.i0 + x0) / size, y: (lattice.j0 + y0) / size, amplitude: 1 }], world);
    run(plate, 5);
    const words = await read(output(plate), 0, 4 * nx * ny * 2),
      values = Array.from(
        words.subarray(plane === 'divergence' ? 0 : nx * ny, plane === 'divergence' ? nx * ny : 2 * nx * ny),
        Math.abs,
      ),
      best = values.indexOf(Math.max(...values));
    return { at: [best % nx, Math.floor(best / nx)], peak: values[best] };
  };
  const [explosion, slip, quiet] = [
    await peak(0, 'divergence'),
    await peak(1, 'curl'),
    await peak(0, 'curl'),
  ];
  expect(Math.hypot(explosion.at[0] - x0, explosion.at[1] - y0)).toBeLessThan(8);
  expect(Math.hypot(slip.at[0] - x0, slip.at[1] - y0)).toBeLessThan(8);
  expect(slip.peak).toBeGreaterThan(0.1);
  expect(quiet.peak).toBeLessThan(1e-3 * slip.peak);
}, 60_000);

test('S waves do not enter a liquid and its curl stays zero', async () => {
  // A fault slip beside a block of vs = 0: inside it the velocity is a gradient, whose staggered curl is exactly 0.
  const { inside, outside } = await (async () => {
    const plate = await adapter(
      { extent: { width: 2.4, height: 1.2 } },
      { sourceKind: 1, sourceX: 0.2, sourceY: 0.5, dropWidth: 0.05 },
    );
    run(plate, 0);
    const [nx, ny] = plate.nodes,
      [bx, by] = [plate.band, plate.band],
      count = nx * ny,
      plane = new Float32Array(count);
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        plane[y * nx + x] = x - bx >= 120 && x - bx < 200 && y - by >= 30 && y - by < 90 ? 1 : 0;
      }
    }
    context!.device.gpu.queue.writeBuffer(plate.inspect().medium, 4 * count, plane);
    let worst = 0,
      beside = 0,
      time = 0;
    while (time < 3) {
      time += run(plate, 4) * plate.slice;
      worst = Math.max(
        worst,
        Math.abs(await sample(plate, 'curl', 160, 60)),
        Math.abs(await sample(plate, 'curl', 140, 50)),
        Math.abs(await sample(plate, 'curl', 130, 60)),
      );
      beside = Math.max(beside, Math.abs(await sample(plate, 'curl', 100, 60)));
    }
    return { inside: worst, outside: beside };
  })();
  expect(outside).toBeGreaterThan(0.05);
  expect(inside).toBeLessThan(1e-3 * outside);
}, 120_000);

/** Opens a scene in a session; `at(time, sample)` after each `step` scene seconds up to `until`, `sample` reading the scene's grid output. */
async function watch(
  id: FieldSceneId,
  step: number,
  until: number,
  points: readonly (readonly [number, number])[],
  at: (time: number, values: readonly number[]) => void,
) {
  const { document, workspace } = createFieldScene(id),
    canvas = window.document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  try {
    await session.ready;
    await session.replace(document, workspace);
    await session.restartTime('start');
    for (let time = 0; time < until - 1e-9; time += step) {
      const commit = await session.advance(step),
        descriptor = commit.outputs.find((item) => item.descriptor.ref.object === `${id}-grid`)!.descriptor,
        observed = await session.observe(
          {
            view: 0,
            kind: 'samples',
            output: descriptor.ref,
            latticeId: descriptor.lattice.id,
            policyRevision: 0,
            geometryRevision: 0,
            points: points.map((point) => [...point] as [number, number]),
          },
          commit.generation.document,
        );
      if (observed.kind !== 'samples') {
        throw Error('Missing samples');
      }
      at(
        commit.time,
        observed.samples.map((item) => item.components[0] ?? 0),
      );
    }
  } finally {
    session.dispose();
    canvas.remove();
  }
}
/** Just inside the surface row of the conversion scene's extent, 0.2 down. */
const surface = 0.2016;

/**
 * A quake scene's own ground at `gridSize` nodes per unit with its origin at `origin`, in units from the top left corner.
 * The fault breaks once, in a pulse that a coarse grid carries, unless `params` say otherwise.
 */
async function ground(
  id: 'grid-elastic-earthquake' | 'grid-elastic-earth',
  gridSize: number,
  origin: readonly [number, number],
  params: Record<string, number> = {},
) {
  const { grid } = createFieldScene(id).document.root.children[0] as GridFieldObject,
    plate = await adapter(
      { ...grid, size: gridSize },
      { ...grid.params, repeat: 0, rupture: 0, dropWidth: 0.013, ...params },
    );
  run(plate, 0);
  const [nx, ny] = plate.nodes,
    far = Float32Array.from(
      { length: nx * ny },
      (_, k) =>
        1 +
        Math.hypot(
          ((k % nx) - plate.band + 0.5) / gridSize - origin[0],
          (Math.floor(k / nx) - plate.band + 0.5) / gridSize - origin[1],
        ),
    );
  context!.device.gpu.queue.writeBuffer(plate.inspect().medium, 3 * 4 * nx * ny, far);
  const cell = (at: number) => Math.round(at * gridSize - 0.5);
  return { plate, cell, delay: 60 * plate.slice };
}
/** The largest |value| of an output plane over the nodes `keep` admits (in units from the corner). */
async function largest(
  plate: GridAdapter,
  plane: number,
  gridSize: number,
  keep: (x: number, y: number) => boolean,
) {
  const [nx, ny] = extentNodes(plate),
    words = await read(output(plate), 4 * plane * nx * ny, 4 * nx * ny);
  expect(words.every(Number.isFinite)).toBe(true);
  return words.reduce(
    (most, value, k) =>
      keep(((k % nx) + 0.5) / gridSize, (Math.floor(k / nx) + 0.5) / gridSize)
        ? Math.max(most, Math.abs(value))
        : most,
    0,
  );
}

test('the town feels P, then S, at their speeds, and a slower wave rolls along its shaped surface', async () => {
  // Rock alone, so the straight way at the rock's speeds is the wave's. A wide pulse is felt about 2σ before its middle,
  // so times are taken between two stations in line with the origin.
  const { pSpeed, sSpeed } = (
      createFieldScene('grid-elastic-earthquake').document.root.children[0] as GridFieldObject
    ).grid.params,
    deep = await ground('grid-elastic-earthquake', 400, [0.62, 0.3], { softDepth: 0, sourceKind: 0 }),
    start = deep.delay,
    [near, far] = await arrivals(deep.plate, [
      ['divergence', deep.cell(0.62), deep.cell(0.4), start + 0.15, start + 0.6],
      ['divergence', deep.cell(0.62), deep.cell(0.5), start + 0.45, start + 0.95],
    ]);
  expect(0.1 / (far - near)).toBeGreaterThan(0.97 * pSpeed);
  expect(0.1 / (far - near)).toBeLessThan(1.03 * pSpeed);

  const slip = await ground('grid-elastic-earthquake', 400, [0.62, 0.3], {
      softDepth: 0,
      sourceKind: 1,
      faultDip: 0,
    }),
    [nearS, farS] = await arrivals(slip.plate, [
      ['curl', slip.cell(0.62), slip.cell(0.4), start + 0.35, start + 0.9],
      ['curl', slip.cell(0.62), slip.cell(0.5), start + 0.9, start + 1.5],
    ]);
  expect(0.1 / (farS - nearS)).toBeGreaterThan(0.97 * sSpeed);
  expect(0.1 / (farS - nearS)).toBeLessThan(1.03 * sSpeed);

  // The plain is flat right of x = 0.57; a shallow quake there sends a Rayleigh wave along it at 0.92 of the S speed.
  const shallow = await ground('grid-elastic-earthquake', 400, [0.58, 0.245], {
      softDepth: 0,
      sourceKind: 0,
    }),
    rolling = 0.919 * sSpeed,
    [nearR, farR] = await arrivals(shallow.plate, [
      ['vy', shallow.cell(0.75), shallow.cell(0.236), start + 0.16 / rolling, start + 0.2 / rolling],
      ['vy', shallow.cell(0.9), shallow.cell(0.236), start + 0.3 / rolling, start + 0.36 / rolling],
    ]);
  expect(0.15 / (farR - nearR)).toBeGreaterThan(0.95 * rolling);
  expect(0.15 / (farR - nearR)).toBeLessThan(1.03 * rolling);
}, 120_000);

test('a place shakes harder and far longer on soft ground than on bare rock, and nothing moves above it', async () => {
  // The same place and quake with and without the soft layers, so the quake's own pattern and distance drop out.
  const felt = async (softDepth: number) => {
    const { plate, cell, delay } = await ground('grid-elastic-earthquake', 512, [0.6, 0.485], { softDepth });
    let peak = 0,
      energy = 0;
    for (let time = 0; time < delay + 7; time += 12 * plate.slice) {
      run(plate, 12);
      // The top node, on which a building would stand: in slow sand the shaking fades within a few cells below it.
      const speedThere = Math.abs(await sample(plate, 'vx', cell(0.76), Math.ceil(townSurface(0.76) * 512)));
      peak = Math.max(peak, speedThere);
      energy += speedThere ** 2;
    }
    expect(await largest(plate, 1, 512, (x, y) => y < townSurface(x) - 0.01)).toBe(0);
    return { peak, energy };
  };
  const rock = await felt(0),
    soft = await felt(0.075);
  expect(soft.peak).toBeGreaterThan(1.2 * rock.peak);
  expect(soft.energy).toBeGreaterThan(2 * rock.energy);
}, 120_000);

test('soft ground breaks more than bare rock at the same place, and Restart finds the town whole', async () => {
  // The scene's own quake, whose uneven breaks reach the house's pitch. Bare rock at the same place is the same distance
  // from it.
  const { rupture, dropWidth } = (
    createFieldScene('grid-elastic-earthquake').document.root.children[0] as GridFieldObject
  ).grid.params;
  const felt = async (softDepth: number) => {
    const { plate, cell } = await ground('grid-elastic-earthquake', 768, [0.6, 0.485], {
      softDepth,
      rupture,
      dropWidth,
    });
    for (let time = 0; time < 5.5; time += 60 * plate.slice) {
      run(plate, 60);
    }
    const [nx, ny] = extentNodes(plate),
      force = async (row: number, x: number) =>
        (await read(output(plate), 4 * (6 * nx * ny + row * nx + cell(x)), 4))[0];
    return {
      plate,
      house: await force(townForces.house, 0.7),
      tower: await force(townForces.tower, 0.765),
      force,
    };
  };
  const rock = await felt(0),
    soft = await felt(0.075);
  expect(soft.house).toBeGreaterThan(1.4 * rock.house);
  // The tower's slow sway falls in with the soft ground's.
  expect(soft.tower).toBeGreaterThan(1.5 * rock.tower);
  // The picture's limits: a chimney falls on the plain, the house on the hill stays whole.
  expect(await soft.force(townForces.house, townNeighbour)).toBeGreaterThan(townForces.chimney);
  expect(await soft.force(townForces.house, 0.235)).toBeLessThan(townForces.tiles);
  soft.plate.restart(0);
  run(soft.plate, 30);
  expect(await soft.force(townForces.house, 0.7)).toBe(0);
}, 120_000);

test('the tower swings on in its own rhythm after the quake', async () => {
  const { plate, cell } = await ground('grid-elastic-earthquake', 512, [0.6, 0.485]),
    [nx, ny] = extentNodes(plate),
    sways: number[] = [];
  let time = 0;
  const crossings: number[] = [];
  while (time < 10) {
    run(plate, 6);
    time += 6 * plate.slice;
    if (time < 6) {
      continue;
    }
    const sway = (await read(output(plate), 4 * (6 * nx * ny + nx + cell(0.765)), 4))[0],
      before = sways.at(-1);
    if (before !== undefined && before < 0 !== sway < 0) {
      crossings.push(time - (6 * plate.slice * sway) / (sway - before));
    }
    sways.push(sway);
  }
  const beat = (crossings.length - 1) / 2 / (crossings.at(-1)! - crossings[0]);
  expect(beat).toBeGreaterThan(0.95 * 1.25);
  expect(beat).toBeLessThan(1.05 * 1.25);
}, 120_000);

test('the Earth keeps S waves out of its liquid core and stays calm for a long time', async () => {
  const gridSize = 400,
    { centre, radius, core, innerCore } = quakeEarth,
    { plate, cell, delay } = await ground('grid-elastic-earth', gridSize, [0.5, 0.5 - 0.965 * radius]),
    share = (x: number, y: number) => Math.hypot(x - centre.x, y - centre.y) / radius;
  // Straight through the centre to 0.9 of the radius on the far side takes P 1108 s at PREM's speeds. Echoes from the
  // surface above the quake follow from 1240 s on.
  const seconds = earthSeconds(
      (createFieldScene('grid-elastic-earth').document.root.children[0] as GridFieldObject).grid.params
        .pSpeed,
    ),
    [arrival] = await arrivals(plate, [
      ['divergence', cell(0.5), cell(0.5 + 0.9 * radius), delay + 1060 / seconds, delay + 1200 / seconds],
    ]);
  expect((arrival - delay) * seconds).toBeGreaterThan(1090);
  expect((arrival - delay) * seconds).toBeLessThan(1145);
  const liquid = await largest(
      plate,
      1,
      gridSize,
      (x, y) => share(x, y) > innerCore + 0.03 && share(x, y) < core - 0.03,
    ),
    mantle = await largest(plate, 1, gridSize, (x, y) => share(x, y) > core + 0.03 && share(x, y) < 0.95);
  expect(mantle).toBeGreaterThan(0);
  // Not exactly 0 as in a uniform liquid: the core grows denser with depth, so its pressure waves turn a little.
  expect(liquid).toBeLessThan(0.02 * mantle);
  // The round free surface neither feeds energy in nor breaks up.
  const early = await largest(plate, 1, gridSize, () => true);
  for (let time = 0; time < 40; time += 60 * plate.slice) {
    run(plate, 60);
  }
  expect(await largest(plate, 1, gridSize, () => true)).toBeLessThan(early);
}, 180_000);

test('the conversion scene shows no curl before the P wave meets a boundary and S waves after', async () => {
  const points = Array.from({ length: 63 }, (_, k): [number, number] => [
    0.1 + 0.1 * (k % 9),
    surface + 0.1 * Math.floor(k / 9),
  ]);
  let before = 0,
    after = 0;
  await watch('grid-elastic-conversion', 0.05, 1.2, points, (time, values) => {
    const peak = Math.max(...values.map(Math.abs));
    if (time < 0.15) {
      before = Math.max(before, peak);
    } else {
      after = Math.max(after, peak);
    }
  });
  expect(after).toBeGreaterThan(0.5);
  expect(before).toBeLessThan(1e-3 * after);
}, 120_000);

test('each scene runs in the app without halting and draws', async () => {
  // Capture published scene times. Wall time alone can leave the front short of its target on a slower GPU.
  for (const id of ['grid-elastic-earthquake', 'grid-elastic-earth', 'grid-elastic-conversion'] as const) {
    const host = window.document.createElement('div');
    host.style.width = '1000px';
    window.document.body.append(host);
    await page.viewport(1280, 900);
    const mounted = mountMainExplorer(
      host,
      initialMainRecipe(id === 'grid-elastic-earthquake' ? 'droplets' : id),
    );
    try {
      const controller = mounted.controller;
      await controller.ready;
      await expect
        .poll(() => controller.committed.value !== null && !controller.busy.value, { timeout: 20000 })
        .toBe(true);
      if (id === 'grid-elastic-earthquake') {
        await page.getByRole('button', { name: 'All scenes', exact: true }).click();
        const picker = page.getByRole('dialog', { name: 'Scene browser', exact: true });
        await picker.getByRole('searchbox', { name: 'Search scenes' }).fill('Earthquake town');
        await picker.getByRole('button', { name: /^Earthquake town/ }).click();
        await picker.getByRole('button', { name: 'Open', exact: true }).click();
        await expect.poll(() => controller.acceptedView.workspace.viewState.provenance).toMatchObject({ id });
        await applied(controller);
      }
      const button = (label: string) =>
        Array.from(host.querySelectorAll('button')).find((item) => item.textContent?.startsWith(label))!;
      let waited = 0;
      for (const seconds of id === 'grid-elastic-earthquake' ? [1.5, 3, 4.5] : [1.5, 3]) {
        controller.restartTime('start');
        await expect
          .poll(() => controller.committed.value!.time, { timeout: 45_000 })
          .toBeGreaterThanOrEqual(seconds);
        waited = controller.committed.value!.time;
        button('Pause').click();
        await applied(controller);
        expect(controller.startedAgain.value).toBeUndefined();
        await page.screenshot({
          path: browserScreenshotPath(`${id}-${seconds}s.png`),
          element:
            id === 'grid-elastic-earthquake'
              ? host
              : (host.querySelector<HTMLElement>('.explorer-stage') ?? host),
        });
        button('Play').click();
      }
      expect(controller.error.value).toBe('');
      expect(waited).toBeGreaterThan(1);
    } finally {
      mounted.dispose();
      host.remove();
    }
  }
}, 300_000);
