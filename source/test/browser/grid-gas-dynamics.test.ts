// Gas-dynamics grids on the real GPU (fx-0maku): Sod's shock tube against its exact Riemann solution, a pressure-ratio-1000
// blast that stays positive and conserves mass and energy in a closed box, a wall that leaves a gas at rest at rest, and
// the Sod scene's initial regions read through the medium.
import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { subjectPolicy, viewQuantities, withEligibleLineProbe } from '../../model/field-workspace';
import { defaultGridDefinition, type GridDefinition } from '../../model/grid-field';
import { exactRiemann, type Primitive } from '../../model/riemann';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import { gasGamma } from '../../runtime/grid-solvers/gas-dynamics';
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

const node = (definition: Partial<GridDefinition>): GridFieldObject => ({
  ...scalarObjectDefaults('tube'),
  motion: { mode: 'still' },
  kind: 'grid',
  grid: { ...defaultGridDefinition('gas-dynamics'), edges: 'reflect', ...definition },
});
async function adapter(definition: Partial<GridDefinition>) {
  context ??= await createWebGpuContext();
  const result = await createGridAdapter(context, node(definition), 0);
  created.push(result);
  return result;
}
async function read(source: GPUBuffer): Promise<Float32Array> {
  const staging = context!.device.createBuffer({ size: source.size, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  owned.push(staging);
  encoder.copyBufferToBuffer(source, 0, staging.gpu, 0, source.size);
  context!.device.gpu.queue.submit([encoder.finish()]);
  return new Float32Array(await staging.read(source.size));
}
const published = new Map<GridAdapter, GPUBuffer>();
function output(plate: GridAdapter): GPUBuffer {
  let target = published.get(plate);
  if (!target) {
    const buffer = context!.device.createBuffer({
      size: plate.nodes[0] * plate.nodes[1] * 6 * 4,
      usage: ['storage', 'copy_src'],
    });
    owned.push(buffer);
    target = buffer.gpu;
    published.set(plate, target);
  }
  return target;
}
const run = (plate: GridAdapter, seconds: number) => plate.advance(seconds, output(plate), 0);

/** Writes `state(x, y)` (cell indices) into all three levels, as conserved variables. */
function writeState(plate: GridAdapter, state: (x: number, y: number) => Primitive) {
  const [nx, ny] = plate.nodes,
    values = new Float32Array(nx * ny * 4);
  for (let k = 0; k < nx * ny; k++) {
    const [rho, u, v, p] = state(k % nx, Math.floor(k / nx));
    values.set([rho, rho * u, rho * v, p / (gasGamma - 1) + 0.5 * rho * (u * u + v * v)], 4 * k);
  }
  const { current, previous, third } = plate.inspect();
  [current, previous, third].forEach((level) => context!.device.gpu.queue.writeBuffer(level, 0, values));
}
const component = (state: Float32Array, c: number) =>
  Float32Array.from({ length: state.length / 4 }, (_, k) => state[k * 4 + c]);
const pressures = (state: Float32Array) =>
  Float32Array.from(
    { length: state.length / 4 },
    (_, k) =>
      (gasGamma - 1) *
      (state[4 * k + 3] - (0.5 * (state[4 * k + 1] ** 2 + state[4 * k + 2] ** 2)) / state[4 * k]),
  );
const sum = (values: ArrayLike<number>) => {
  let total = 0;
  for (let k = 0; k < values.length; k++) {
    total += values[k];
  }
  return total;
};

test('Sod shock tube at 400 cells matches the exact solution to 2% L1 in density, conserving mass and energy', async () => {
  // Sod's problem: (1, 0, 1) left, (0.125, 0, 0.1) right of the membrane at x = 0.5, to t = 0.2. The strip is 20 rows high
  // and closed, so the waves never reach an end. The error is normalized: sum |ρ − ρ_exact| / sum ρ_exact over the row.
  const left: Primitive = [1, 0, 0, 1],
    right: Primitive = [0.125, 0, 0, 0.1],
    plate = await adapter({
      size: 400,
      extent: { width: 1, height: 0.05 },
      params: { ...defaultGridDefinition('gas-dynamics').params, density: 0.125, pressure: 0.1 },
      inputs: {
        density: { object: 'left', mapping: { level: 0, value: 1 } },
        pressure: { object: 'left', mapping: { level: 0, value: 1 } },
      },
    }),
    [nx, ny] = plate.nodes;
  run(plate, 0);
  writeState(plate, (x) => (x < nx / 2 ? left : right));
  const before = await read(plate.inspect().current);
  run(plate, 0.2);
  const t = plate.time - plate.slice,
    after = await read(plate.inspect().current),
    exact = exactRiemann(left, right),
    rho = component(after, 0).slice((ny >> 1) * nx, (ny >> 1) * nx + nx);
  let error = 0,
    total = 0;
  for (let x = 0; x < nx; x++) {
    const reference = exact.at(((x + 0.5) / nx - 0.5) / t)[0];
    error += Math.abs(rho[x] - reference);
    total += reference;
  }
  expect(error / total).toBeLessThan(0.02);
  // The row is the same in every row of the strip, and the tube conserves what it holds.
  const first = component(after, 0).slice(0, nx);
  expect(Math.max(...rho.map((value, x) => Math.abs(value - first[x])))).toBeLessThan(1e-4);
  expect(Math.abs(sum(component(after, 0)) / sum(component(before, 0)) - 1)).toBeLessThan(1e-5);
  expect(Math.abs(sum(component(after, 3)) / sum(component(before, 3)) - 1)).toBeLessThan(1e-5);
  expect(plate.halted).toBe(false);
  expect(context!.failure).toBeUndefined();
});

test('a pressure-ratio-1000 blast stays positive, conserves mass and energy in a closed box and does not halt', async () => {
  const plate = await adapter({
      size: 128,
      params: { ...defaultGridDefinition('gas-dynamics').params, density: 1, pressure: 1 },
      inputs: { pressure: { object: 'blast', mapping: { level: 0, value: 1000 } } },
    }),
    [nx, ny] = plate.nodes;
  run(plate, 0);
  writeState(plate, (x, y) => [1, 0, 0, Math.hypot(x - nx / 2, y - ny / 2) < 8 ? 1000 : 1]);
  const before = await read(plate.inspect().current);
  let state = before;
  for (let k = 0; k < 8; k++) {
    run(plate, 0.0025);
    state = await read(plate.inspect().current);
    expect(Math.min(...component(state, 0))).toBeGreaterThan(0);
    expect(Math.min(...pressures(state))).toBeGreaterThan(0);
  }
  expect(plate.time).toBeGreaterThan(0.019);
  expect(plate.halted).toBe(false);
  expect(Math.abs(sum(component(state, 0)) / sum(component(before, 0)) - 1)).toBeLessThan(1e-4);
  expect(Math.abs(sum(component(state, 3)) / sum(component(before, 3)) - 1)).toBeLessThan(1e-4);
  // The blast has moved gas: the centre is rarefied and the momentum nonzero.
  expect(Math.max(...component(state, 1).map(Math.abs))).toBeGreaterThan(1);
  expect(context!.failure).toBeUndefined();
});

test('a gas at rest around a wall block stays at rest, and a pulse reflects off the wall without losing mass', async () => {
  const plate = await adapter({ size: 128 }),
    [nx, ny] = plate.nodes,
    inside = (x: number, y: number) => x >= 80 && x < 90 && y >= 40 && y < 90;
  run(plate, 0);
  const walls = Float32Array.from({ length: nx * ny }, (_, k) =>
    inside(k % nx, Math.floor(k / nx)) ? 1 : 0,
  );
  context!.device.gpu.queue.writeBuffer(plate.inspect().medium, 0, walls);
  writeState(plate, () => [1, 0, 0, 1]);
  run(plate, 0.5);
  let state = await read(plate.inspect().current);
  expect(Math.max(...component(state, 1).map(Math.abs), ...component(state, 2).map(Math.abs))).toBeLessThan(
    1e-5,
  );
  expect(Math.max(...pressures(state).map((p) => Math.abs(p - 1)))).toBeLessThan(1e-5);
  // A pressure pulse left of the wall: it hits it, the mass in the fluid cells holds and nothing leaks into the wall.
  writeState(plate, (x, y) => [1, 0, 0, inside(x, y) ? 1 : Math.hypot(x - 50, y - 64) < 6 ? 5 : 1]);
  const before = await read(plate.inspect().current);
  run(plate, 0.3);
  state = await read(plate.inspect().current);
  expect(Math.abs(sum(component(state, 0)) / sum(component(before, 0)) - 1)).toBeLessThan(1e-5);
  expect(Math.max(...component(state, 1).map(Math.abs))).toBeGreaterThan(0.01);
  expect(plate.halted).toBe(false);
});

test('schlieren draws no gradient between a gas and a wall that stores another density', async () => {
  const plate = await adapter({ size: 64 }),
    [nx, ny] = plate.nodes,
    inside = (x: number, y: number) => x >= 40 && x < 50 && y >= 10 && y < 50;
  run(plate, 0);
  const walls = Float32Array.from({ length: nx * ny }, (_, k) =>
    inside(k % nx, Math.floor(k / nx)) ? 1 : 0,
  );
  context!.device.gpu.queue.writeBuffer(plate.inspect().medium, 0, walls);
  writeState(plate, (x, y) => [inside(x, y) ? 1 : 3, 0, 0, 1]);
  run(plate, 0.01);
  const planes = await read(output(plate)),
    row = 30 * nx;
  // Fluid cells at the wall's two faces: the gas is at rest and uniform, so the raw gradient is zero.
  expect(planes[5 * nx * ny + row + 39]).toBeCloseTo(0, 6);
  expect(planes[5 * nx * ny + row + 50]).toBeCloseTo(0, 6);
});

// The scene is Sod with every pressure a hundredth of Sod's, so one second is Sod time 0.1: the contact has moved to 0.593
// and the shock to 0.675, leaving the left plateau (rho 0.4263) at 0.55 and the right one (0.2656) at 0.65. `name` is the
// output the view shows and the probe reads: the native density, or a named one (fx-1s5qp).
async function sodSamples(
  name?: string,
  points: readonly (readonly [number, number])[] = [
    [0.2, 0.5],
    [0.55, 0.5],
    [0.65, 0.5],
    [0.9, 0.5],
    [0.675, 0.5],
  ],
): Promise<number[]> {
  const scene = createFieldScene('grid-gas-dynamics-sod'),
    { document } = scene,
    living = scene.workspace.viewState,
    view = living.views[0],
    policy = subjectPolicy(view);
  if (!policy) {
    throw Error('The Sod scene shows a scalar');
  }
  const workspace = withEligibleLineProbe({
      ...scene.workspace,
      viewState: {
        ...living,
        views: [
          {
            ...view,
            ...viewQuantities(
              name
                ? { object: view.subject.object, kind: 'scalar' as const, output: 'named' as const, name }
                : { object: view.subject.object, output: 'value' as const },
              policy,
            ),
          },
          ...living.views.slice(1),
        ],
      },
    }),
    canvas = window.document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  await session.replace(document, workspace);
  let commit: FieldSessionCommit = await session.restartTime('start');
  // The diaphragm holds at first.
  const { grid } = document.root.children[0] as GridFieldObject;
  for (const seconds of [grid.params.hold, 0.5, 0.5]) {
    commit = await session.advance(seconds);
  }
  const descriptor = commit.outputs.find(
      (item) => item.descriptor.ref.object === 'grid-gas-dynamics-sod-grid',
    )!.descriptor,
    observed = await session.observe(
      {
        view: 0,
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
  return observed.samples.map((sample) => sample.components[0]);
}

test('the Sod scene, run through the medium, shows its two star plateaus at Sod time 0.1', async () => {
  const [far, left, right, ambient] = await sodSamples();
  expect(far).toBeCloseTo(1, 2);
  expect(left).toBeCloseTo(0.4263, 1);
  expect(right).toBeCloseTo(0.2656, 1);
  expect(ambient).toBeCloseTo(0.125, 2);
});

test('a probe reads the named Pressure output: the star pressure on both plateaus, the two ends untouched', async () => {
  const [far, left, right, ambient] = await sodSamples('pressure');
  expect(far).toBeCloseTo(0.01, 3);
  expect(left).toBeCloseTo(0.003031, 4);
  expect(right).toBeCloseTo(0.003031, 4);
  expect(ambient).toBeCloseTo(0.001, 4);
});

test('Mach reads 0.93 on the left plateau (u 0.0928 over c 0.0998) and 0.73 on the right, and 0 at rest', async () => {
  const [far, left, right, ambient] = await sodSamples('mach');
  expect(far).toBeLessThan(0.01);
  expect(left).toBeCloseTo(0.93, 1);
  expect(right).toBeCloseTo(0.73, 1);
  expect(ambient).toBeLessThan(0.01);
});

test('schlieren reads |∇ρ|h/ρ: near zero on plateaus and equal to the Sod density difference at the shock', async () => {
  const h = 1 / 800,
    // The nodes around the shock at 0.6752.
    near = Array.from({ length: 9 }, (_, k) => 0.675 + (k - 4) * h),
    [far, left, right, ambient] = await sodSamples('schlieren'),
    slopes = await sodSamples(
      'schlieren',
      near.map((x) => [x, 0.5]),
    ),
    densities = await sodSamples(
      undefined,
      near.map((x) => [x, 0.5]),
    ),
    shock = Math.max(...slopes.slice(1, -1).map((slope) => slope!)),
    at = slopes.indexOf(shock),
    rawFromDensity = Math.abs(densities[at + 1]! - densities[at - 1]!) / (2 * densities[at]!);
  expect(far).toBeLessThan(2e-4);
  expect(left).toBeLessThan(2e-4);
  expect(right).toBeLessThan(2e-4);
  expect(ambient).toBeLessThan(2e-4);
  expect(shock).toBeGreaterThan(0.2);
  expect(shock).toBeCloseTo(rawFromDensity, 2);
});
