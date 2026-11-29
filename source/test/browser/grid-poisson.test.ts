// The Poisson grid on the real GPU (fx-tcgex): a capacitor's gap holds V/d, a grounded ring shields its inside, a drag
// converges within 30 slices, a 100:1 layer takes the field in inverse proportion (flux continuity), and a source with
// nothing held (reflecting or wrapping) is solved with the mean projected out.
import { afterEach, expect, test } from 'vite-plus/test';

import { patchLook } from '../../looks';
import type { GridFieldObject } from '../../model/field-document';
import { fieldRefKey, type FieldRef } from '../../model/field-output';
import { createFieldScene } from '../../model/field-scenes';
import { withSelectedOutput } from '../../model/field-workspace';
import { defaultGridDefinition, type GridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FieldSession } from '../../runtime/field-session';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined;
const created: GridAdapter[] = [],
  owned: { destroy(): void }[] = [];
const sessions: FieldSession[] = [];
afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
  created.splice(0).forEach((item) => item.dispose());
  owned.splice(0).forEach((resource) => resource.destroy());
  context?.dispose();
  context = undefined;
});

const size = 128;
async function poisson(patch: Partial<GridDefinition> = {}) {
  context ??= await createWebGpuContext();
  const node: GridFieldObject = {
    ...scalarObjectDefaults('poisson'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('poisson'),
      size,
      edges: 'reflect',
      // The planes are written by hand, so the binding only supplies the conductor's potential.
      inputs: { conductor: { object: 'conductor', mapping: { level: 0, held: 1 } } },
      ...patch,
    },
  };
  const grid = await createGridAdapter(context, node, 0),
    buffer = context.device.createBuffer({
      size: grid.nodes[0] * grid.nodes[1] * 5 * 4,
      usage: ['storage', 'copy_src'],
    });
  created.push(grid);
  owned.push(buffer);
  return { grid, target: buffer.gpu };
}
type Solve = Awaited<ReturnType<typeof poisson>>;

// The medium roles' planes, in the row's order: conductivity − 1, charge, conductor margin, ground margin.
const roles = { conductivity: 0, charge: 1, conductor: 2, ground: 3 } as const;
function write({ grid }: Solve, role: keyof typeof roles, f: (x: number, y: number) => number) {
  const [nx, ny] = grid.nodes,
    { medium, mediumStride } = grid.inspect();
  context!.device.gpu.queue.writeBuffer(
    medium,
    roles[role] * mediumStride,
    Float32Array.from({ length: nx * ny }, (_, k) => f(k % nx, Math.floor(k / nx))),
  );
}
/** Takes `slices` slices and reads phi, or with `all` the whole published block (phi, Field, Flux). */
async function solve({ grid, target }: Solve, slices: number, all = false): Promise<Float32Array> {
  const taken = grid.advance(slices * grid.slice, target, 0);
  expect(taken).toBe(slices);
  const staging = context!.device.createBuffer({ size: target.size, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  owned.push(staging);
  encoder.copyBufferToBuffer(target, 0, staging.gpu, 0, target.size);
  context!.device.gpu.queue.submit([encoder.finish()]);
  const words = new Float32Array(await staging.read(target.size));
  return all ? words : words.subarray(0, grid.nodes[0] * grid.nodes[1]);
}

/** The relative residual ‖b − Aφ‖/‖b₀‖ over the free nodes: b₀ is the residual of the start, held values only. */
function residual(
  it: Solve,
  phi: Float32Array,
  k: (x: number, y: number) => number,
  held: (x: number, y: number) => number | undefined,
) {
  const [nx, ny] = it.grid.nodes,
    at = (x: number, y: number) => y * nx + x;
  const measure = (value: (x: number, y: number) => number) => {
    let sum = 0;
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        if (held(x, y) !== undefined) {
          continue;
        }
        let r = 0;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const [u, v] = [x + dx, y + dy];
          if (u >= 0 && u < nx && v >= 0 && v < ny) {
            const face = (2 * k(x, y) * k(u, v)) / (k(x, y) + k(u, v));
            r -= face * (value(x, y) - value(u, v));
          }
        }
        sum += r * r;
      }
    }
    return Math.sqrt(sum);
  };
  return measure((x, y) => phi[at(x, y)]) / measure((x, y) => held(x, y) ?? 0);
}

// Plates on rows 24..103, the live one at x 78..80 (held at 1), the grounded one at x 47..49.
const plate = (x: number, y: number, left: number) => y >= 24 && y < 104 && x >= left && x < left + 3;
const live =
  (shift = 0) =>
  (x: number, y: number) =>
    plate(x - shift, y, 78) ? 1 : 0;
const grounded =
  (shift = 0) =>
  (x: number, y: number) =>
    plate(x - shift, y, 47) ? 1 : 0;
const platesHeld =
  (shift = 0) =>
  (x: number, y: number) =>
    live(shift)(x, y) ? 1 : grounded(shift)(x, y) ? 0 : undefined;
async function capacitor(patch: Partial<GridDefinition> = {}) {
  const it = await poisson(patch);
  write(it, 'conductor', live());
  write(it, 'ground', grounded());
  return it;
}

test('a capacitor gap holds V/d: the field between the plates is uniform to 1%', async () => {
  const it = await capacitor(),
    phi = await solve(it, 60),
    [nx] = it.grid.nodes,
    row = 64,
    // Between the last ground node (49) and the first live node (78): 29 cells apart at potential 0 and 1.
    d = 78 - 49;
  for (let x = 52; x < 75; x++) {
    const field = (phi[row * nx + x + 1] - phi[row * nx + x]) * 1;
    expect(Math.abs(field * d - 1)).toBeLessThan(0.01);
  }
  expect(phi[row * nx + 49]).toBe(0);
  expect(phi[row * nx + 78]).toBe(1);
  expect(context!.failure).toBeUndefined();
});

test('a grounded ring shields its inside: the potential within is below 1e-3 of the outside', async () => {
  const it = await poisson(),
    ring = (x: number, y: number) => {
      const r = Math.hypot(x - 64, y - 64);
      return r >= 22 && r < 25 ? 1 : 0;
    };
  // A live plate outside the ring, at 1.
  write(it, 'conductor', (x, y) => (x >= 105 && x < 108 && y >= 30 && y < 98 ? 1 : 0));
  write(it, 'ground', ring);
  const phi = await solve(it, 60),
    [nx] = it.grid.nodes;
  let inside = 0,
    outside = 0;
  for (let y = 0; y < nx; y++) {
    for (let x = 0; x < nx; x++) {
      const r = Math.hypot(x - 64, y - 64);
      if (r < 22) {
        inside = Math.max(inside, Math.abs(phi[y * nx + x]));
      } else if (r > 26 && !(x >= 105 && x < 108)) {
        outside = Math.max(outside, Math.abs(phi[y * nx + x]));
      }
    }
  }
  expect(outside).toBeGreaterThan(0.5);
  expect(inside).toBeLessThan(1e-3 * outside);
});

test('after a 5-cell drag the residual is below 1e-4 within 5 slices at the default iterations (30 are allowed)', async () => {
  const it = await capacitor(),
    uniform = () => 1,
    cold = await solve(it, 60);
  expect(cold[64 * size + 78]).toBe(1);
  expect(residual(it, cold, uniform, platesHeld())).toBeLessThan(1e-4);
  write(it, 'conductor', live(5));
  write(it, 'ground', grounded(5));
  const trail: number[] = [];
  for (let slice = 1; slice <= 5; slice++) {
    trail.push(residual(it, await solve(it, 1), uniform, platesHeld(5)));
  }
  // Measured on both GPUs: 1.7e-3 3.2e-4 2.7e-5 after 3 slices; the margin is two slices.
  expect(trail[4]).toBeLessThan(1e-4);
});

test('Field and Flux are published: Field -grad phi across the gap, and Flux equals it where k is 1', async () => {
  const it = await capacitor(),
    out = await solve(it, 60, true),
    n = size * size,
    at = 64 * size + 63,
    // Field points from the live plate (right, phi 1) to the grounded one: along -x, 1/d per world unit.
    expected = size / (78 - 49);
  expect(out[n + 2 * at]).toBeCloseTo(-expected, 0);
  expect(Math.abs(out[n + 2 * at] / -expected - 1)).toBeLessThan(0.01);
  expect(Math.abs(out[n + 2 * at + 1])).toBeLessThan(0.01 * expected);
  expect(out[3 * n + 2 * at]).toBeCloseTo(out[n + 2 * at], 3);
});

test('a 100:1 layer takes the field in inverse proportion: flux is continuous across it', async () => {
  const it = await capacitor();
  // Conductivity 100 (the plane holds k − 1) in the left half of the gap, across the whole box.
  const k = (x: number) => (x < 64 ? 100 : 1);
  write(it, 'conductivity', (x) => k(x) - 1);
  const phi = await solve(it, 90, true),
    [nx] = it.grid.nodes,
    row = 64,
    slope = (x: number) => phi[row * nx + x + 1] - phi[row * nx + x];
  // Away from the layers' interface and the plates, the field is 1/100 as strong in the conductive layer.
  const ratio = slope(58) / slope(70);
  const n = size * size,
    flux = (x: number) => phi[3 * n + 2 * (row * nx + x)];
  expect(Math.abs(flux(58) / flux(70) - 1)).toBeLessThan(0.02);
  expect(ratio).toBeGreaterThan(0.0095);
  expect(ratio).toBeLessThan(0.0105);
  expect(residual(it, phi, k, platesHeld())).toBeLessThan(1e-4);
});

/** ‖(b − mean b) − Aφ‖/‖b − mean b‖ for uniform conductivity 1 and nothing held, with b = h²ρ. */
function projectedResidual(phi: Float32Array, rho: (x: number, y: number) => number, wrap: boolean) {
  const b = Float64Array.from(phi, (_, k) => rho(k % size, Math.floor(k / size)) / size ** 2),
    mean = b.reduce((a, c) => a + c, 0) / b.length;
  let top = 0,
    bottom = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let ap = 0;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const [u, v] = wrap ? [(x + dx + size) % size, (y + dy + size) % size] : [x + dx, y + dy];
        if (u >= 0 && u < size && v >= 0 && v < size) {
          ap += phi[y * size + x] - phi[v * size + u];
        }
      }
      top += (b[y * size + x] - mean - ap) ** 2;
      bottom += (b[y * size + x] - mean) ** 2;
    }
  }
  return Math.sqrt(top / bottom);
}

// Net charge +1 is not a solvable Neumann or periodic source: the solve takes it with its mean removed.
const blob = (cx: number, strength: number) => (x: number, y: number) =>
  Math.hypot(x - cx, y - 64) < 6 ? strength : 0;
const unbalanced = (x: number, y: number) => blob(40, 1)(x, y) + blob(88, -0.5)(x, y);

test.each(['reflect', 'wrap'] as const)(
  'with nothing held and %s edges the source is solved with its mean projected out',
  async (edges) => {
    const it = await poisson({ edges });
    write(it, 'charge', unbalanced);
    const phi = await solve(it, 60),
      mean = phi.reduce((a, b) => a + b, 0) / phi.length;
    expect(Math.abs(mean)).toBeLessThan(1e-4);
    expect(projectedResidual(phi, unbalanced, edges === 'wrap')).toBeLessThan(1e-3);
    // The positive charge raises phi, the negative one lowers it.
    expect(phi[64 * size + 40]).toBeGreaterThan(0);
    expect(phi[64 * size + 88]).toBeLessThan(0);
    expect(phi.every(Number.isFinite)).toBe(true);
    expect(it.grid.halted).toBe(false);
  },
);

test('the capacitor scene solves through the medium pass: 1 at the live plate, 0 at the grounded one, half between', async () => {
  const scene = createFieldScene('grid-poisson-capacitor'),
    canvas = window.document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit = await session.replace(scene.document, scene.workspace, false);
  for (let t = 0; t < 1; t += 0.25) {
    commit = await session.advance(0.25);
  }
  const descriptor = commit.outputs.find(
      (item) => item.descriptor.ref.object === 'grid-poisson-capacitor-grid',
    )!.descriptor,
    observed = await session.observe(
      {
        view: 0,
        kind: 'samples',
        output: descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        // The live plate, the grounded plate and the middle of the gap, then a point beyond the ends.
        points: [
          [0.5, 0.415],
          [0.5, 0.585],
          [0.5, 0.5],
          [0.1, 0.9],
        ],
      },
      commit.generation.document,
    );
  if (observed.kind !== 'samples') {
    throw Error('Missing samples');
  }
  const [live, ground, middle, corner] = observed.samples.map((sample) => sample.components[0]);
  expect(live).toBeCloseTo(1, 2);
  expect(ground).toBeCloseTo(0, 2);
  expect(middle).toBeCloseTo(0.5, 1);
  expect(corner).toBeGreaterThan(0);
  expect(corner).toBeLessThan(0.5);
});

type PoissonShowcase = 'grid-poisson-lightning-rod' | 'grid-poisson-faraday-cage';

async function poissonShowcaseSession(id: PoissonShowcase) {
  const scene = createFieldScene(id),
    canvas = window.document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit = await session.replace(scene.document, scene.workspace, false);
  for (let t = 0; t < 1; t += 0.25) {
    commit = await session.advance(0.25);
  }
  return { scene, session, commit };
}

async function sceneFieldSamples(
  id: PoissonShowcase,
  session: FieldSession,
  commit: Awaited<ReturnType<FieldSession['replace']>>,
  points: readonly (readonly [number, number])[],
) {
  const field: FieldRef = {
      object: `${id}-grid`,
      kind: 'vector',
      output: 'named',
      name: 'field',
    },
    descriptor = commit.outputs.find(
      ({ descriptor: candidate }) => fieldRefKey(candidate.ref) === fieldRefKey(field),
    )?.descriptor;
  if (!descriptor) {
    throw new Error(`Missing named Field for ${id}`);
  }
  const observed = await session.observe(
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
    throw new Error(`Missing Field vector samples for ${id}`);
  }
  return observed.samples;
}

test('the lightning rod tip field exceeds the nearby bare-ground field by 3x', async () => {
  const id = 'grid-poisson-lightning-rod',
    { scene, session, commit: initial } = await poissonShowcaseSession(id),
    [tip] = await sceneFieldSamples(id, session, initial, [[0.3, 0.695]]);
  expect(tip!.nativeValid).toBe(true);
  expect(tip!.components).toHaveLength(2);
  expect(tip!.components.every(Number.isFinite)).toBe(true);
  const tipMagnitude = Math.hypot(...tip!.components);
  let commit = await session.edit(
    [{ kind: 'set-enabled', targets: ['rod-tip'], enabled: false }],
    false,
    scene.workspace,
  );
  for (let t = 0; t < 1; t += 0.25) {
    commit = await session.advance(0.25);
  }
  const [bareGround] = await sceneFieldSamples(id, session, commit, [[0.3, 0.695]]),
    bareGroundMagnitude = Math.hypot(...bareGround!.components);
  expect(bareGround!.nativeValid).toBe(true);
  expect(bareGround!.components).toHaveLength(2);
  expect(bareGround!.components.every(Number.isFinite)).toBe(true);
  expect(Number.isFinite(bareGroundMagnitude)).toBe(true);
  expect(bareGroundMagnitude).toBeGreaterThan(0);
  expect(tipMagnitude).toBeGreaterThan(3 * bareGroundMagnitude);
});

test('the grounded Faraday cage reduces its interior field below 1e-3 of the outside field', async () => {
  const { session, commit } = await poissonShowcaseSession('grid-poisson-faraday-cage'),
    samples = await sceneFieldSamples('grid-poisson-faraday-cage', session, commit, [
      [0.29, 0.49],
      [0.3, 0.5],
      [0.31, 0.51],
      [0.48, 0.49],
      [0.5, 0.52],
      [0.52, 0.51],
    ]),
    outside = samples.slice(0, 3),
    inside = samples.slice(3),
    magnitudes = (values: typeof samples) =>
      values.map((sample) => {
        expect(sample.nativeValid).toBe(true);
        expect(sample.components).toHaveLength(2);
        expect(sample.components.every(Number.isFinite)).toBe(true);
        return Math.hypot(...sample.components);
      }),
    outsideMagnitude = Math.max(...magnitudes(outside));
  expect(outsideMagnitude).toBeGreaterThan(0);
  for (const magnitude of magnitudes(inside)) {
    expect(magnitude).toBeLessThan(1e-3 * outsideMagnitude);
  }
});

test('a Poisson named Field samples magnitude and signed Direction through the live session plan', async () => {
  const scene = createFieldScene('grid-poisson-capacitor'),
    field: FieldRef = {
      object: 'grid-poisson-capacitor-grid',
      kind: 'vector',
      output: 'named',
      name: 'field',
    },
    magnitude = { ...field, derive: [{ op: 'magnitude' }] } as FieldRef,
    direction = { ...field, derive: [{ op: 'direction' }] } as FieldRef,
    selected = withSelectedOutput(scene.workspace, [0], magnitude),
    view = selected.viewState.views[0]!,
    workspace = {
      ...selected,
      viewState: {
        ...selected.viewState,
        views: [
          {
            ...view,
            look: patchLook(view.look, {
              layers: {
                field: { draw: 'cyclic', quantity: direction },
                contours: { quantity: magnitude, levels: { count: 6 } },
              },
            }),
          },
          ...selected.viewState.views.slice(1),
        ],
      },
    },
    canvas = window.document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit = await session.replace(scene.document, workspace, false);
  for (let t = 0; t < 1; t += 0.25) {
    commit = await session.advance(0.25);
  }
  expect((await session.draw())?.drawErrors).toEqual([]);
  const observe = async (output: FieldRef) => {
    const descriptor = commit.outputs.find(
      (item) => fieldRefKey(item.descriptor.ref) === fieldRefKey(output),
    )!.descriptor;
    return session.observe(
      {
        view: 0,
        kind: 'samples',
        source: 'drawn',
        output: descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points: [[0.5, 0.5]],
      },
      commit.generation.document,
    );
  };
  const magnitudeObserved = await observe(magnitude),
    directionObserved = await observe(direction);
  if (magnitudeObserved.kind !== 'samples' || directionObserved.kind !== 'samples') {
    throw Error('Missing named Field samples');
  }
  expect(magnitudeObserved.samples[0]!.nativeValid).toBe(true);
  expect(directionObserved.samples[0]!.nativeValid).toBe(true);
  expect(magnitudeObserved.samples[0]!.components[0]).toBeCloseTo(1 / 0.15, 0);
  expect(directionObserved.samples[0]!.components[0]).toBeCloseTo(Math.PI / 2, 1);
});
