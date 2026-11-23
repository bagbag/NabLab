import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { withFollowedOutputs } from '../../app/output-choices';
import type { OrbitalProducer, OrbitalTerm } from '../../model/complex-field';
import type { FieldDocument, FieldObjectDefinition } from '../../model/field-document';
import { applyFieldEdits, combineAmplitudeGroupOperations } from '../../model/field-edits';
import { fieldRefKey } from '../../model/field-output';
import { kindOf } from '../../model/quantity';
import type { FieldSession } from '../../runtime/field-session';
import { TrackedSession, observeSamples } from '../fixtures/observe';
import { orbitalReference, orbitalStates, type OrbitalPoint } from '../fixtures/orbital-reference';

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

const recipe = initialMainRecipe('orbital-superposition', 17);
const output = recipe.workspace.modes.living.views[0].binding.output;
if (kindOf(output) !== 'complex') {
  throw Error('The orbital scene must publish a complex amplitude');
}

// An oblique orthonormal turn (the old slice axes, folded into the orientation), so every Cartesian component of the
// shader's point is exercised: the atom's axis i in the screen chart is (right[i], up[i], normal[i]).
const right = [2 / 3, 2 / 3, 1 / 3] as const,
  up = [-1 / 3, 2 / 3, -2 / 3] as const,
  normal = [
    right[1] * up[2] - right[2] * up[1],
    right[2] * up[0] - right[0] * up[2],
    right[0] * up[1] - right[1] * up[0],
  ] as const,
  origin = [0.3, -0.2, 0.5] as const,
  dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  chartOrigin = [dot(right, origin), dot(up, origin), dot(normal, origin)] as const,
  orientation = [0, 1, 2].map((i) => [
    right[i],
    up[i],
    normal[i],
  ]) as unknown as OrbitalProducer['orientation'],
  bohrPerLocalUnit = 12;
// The scene frame is the identity (centre 0.5, size 1): world (u, v) lies at origin + scale * (right * (u - 0.5) + up * (0.5 - v)).
const bohr = (u: number, v: number): OrbitalPoint =>
  [0, 1, 2].map(
    (i) => origin[i] + bohrPerLocalUnit * (right[i] * (u - 0.5) + up[i] * (0.5 - v)),
  ) as unknown as OrbitalPoint;

const withProducer = (node: FieldObjectDefinition, producer: OrbitalProducer): FieldObjectDefinition =>
  node.kind === 'complex-field'
    ? { ...node, producer }
    : node.kind === 'group'
      ? { ...node, children: node.children.map((child) => withProducer(child, producer)) }
      : node;

/** Replaces the scene's orbital with these terms and reads its amplitude at world points after each advance. */
async function open(
  terms: readonly OrbitalTerm[],
  slice: Pick<OrbitalProducer['slice'], 'originBohr'> = { originBohr: chartOrigin },
  turn: OrbitalProducer['orientation'] = orientation,
  rate = 1,
) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const session = new TrackedSession(canvas);
  sessions.push(session);
  await session.ready;
  const producer: OrbitalProducer = {
    kind: 'orbital',
    terms,
    slice: { ...slice, bohrPerLocalUnit },
    orientation: turn,
    modelTimeRate: rate,
  };
  const edited: FieldDocument = {
    ...recipe.document,
    root: withProducer(recipe.document.root, producer) as FieldDocument['root'],
  };
  const first = await session.replace(edited, recipe.workspace, false);
  const lattice = first.outputs.find((entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(output))!
    .descriptor.lattice;
  return {
    session,
    read: async (points: readonly (readonly [number, number])[]) =>
      (await observeSamples(session, output, lattice.id, points)).samples.map(
        (sample) => [sample.components[0], sample.components[1]] as const,
      ),
  };
}

const grid: (readonly [number, number])[] = [];
for (const u of [0.13, 0.31, 0.5, 0.67, 0.86]) {
  for (const v of [0.18, 0.42, 0.77]) {
    grid.push([u, v]);
  }
}

test.each(orbitalStates)(
  'state n=%i l=%i m=%i: GPU amplitude matches the CPU reference on an oblique slice',
  async (n, l, m) => {
    const { read } = await open([{ n, l, m, coefficient: [1, 0] }]);
    const gpu = await read(grid),
      expected = grid.map(([u, v]) => orbitalReference(bohr(u, v), [n, l, m]));
    const peak = Math.max(...expected.map(([re, im]) => Math.hypot(re, im)));
    expect(peak).toBeGreaterThan(1e-4);
    gpu.forEach(([re, im], i) => {
      expect(Math.abs(re - expected[i][0])).toBeLessThan(2e-3 * peak);
      expect(Math.abs(im - expected[i][1])).toBeLessThan(2e-3 * peak);
    });
  },
);

test('a deliberately wrong state is caught: 2p m=1 against the m=-1 reference differs by far more than the tolerance', async () => {
  const { read } = await open([{ n: 2, l: 1, m: 1, coefficient: [1, 0] }]);
  const gpu = await read(grid),
    wrong = grid.map(([u, v]) => orbitalReference(bohr(u, v), [2, 1, -1]));
  const peak = Math.max(...wrong.map(([re, im]) => Math.hypot(re, im)));
  const worst = Math.max(
    ...gpu.map(([re, im], i) => Math.max(Math.abs(re - wrong[i][0]), Math.abs(im - wrong[i][1]))),
  );
  expect(worst).toBeGreaterThan(2e-3 * peak);
});

test('real 2p_x (m=-1 minus m=+1) is positive along +x, negative along -x and real', async () => {
  const half = Math.SQRT1_2;
  const { read } = await open(
    [
      { n: 2, l: 1, m: -1, coefficient: [half, 0] },
      { n: 2, l: 1, m: 1, coefficient: [-half, 0] },
    ],
    { originBohr: [0, 0, 0] },
    [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  );
  const [plus, minus] = await read([
    [0.5 + 0.1, 0.5],
    [0.5 - 0.1, 0.5],
  ]);
  expect(plus[0]).toBeGreaterThan(0);
  expect(minus[0]).toBeLessThan(0);
  expect(plus[0] + minus[0]).toBeCloseTo(0, 6);
  expect(Math.abs(plus[1])).toBeLessThan(1e-3 * plus[0]);
});

test('a 1s + 2s superposition density beats at the energy gap, scaled by the model-time rate', async () => {
  const half = Math.SQRT1_2,
    rate = 2.3,
    gap = 0.5 * (1 - 1 / 4),
    period = (2 * Math.PI) / (gap * rate);
  const point: readonly [number, number] = [0.58, 0.46],
    p = bohr(...point);
  const a = orbitalReference(p, [1, 0, 0])[0] * half,
    b = orbitalReference(p, [2, 0, 0])[0] * half;
  expect(Math.abs(a * b)).toBeGreaterThan(1e-4);
  const { session, read } = await open(
    [
      { n: 1, l: 0, m: 0, coefficient: [half, 0] },
      { n: 2, l: 0, m: 0, coefficient: [half, 0] },
    ],
    { originBohr: chartOrigin },
    orientation,
    rate,
  );
  const density = async () => {
    const [[re, im]] = await read([point]);
    return re * re + im * im;
  };
  const samples: number[] = [await density()];
  for (let k = 1; k <= 8; k++) {
    await session.advance(period / 8);
    samples.push(await density());
  }
  const peak = (a + b) ** 2;
  samples.forEach((value, k) => {
    const expected = a * a + b * b + 2 * a * b * Math.cos((2 * Math.PI * k) / 8);
    expect(Math.abs(value - expected)).toBeLessThan(2e-3 * peak);
  });
  expect(Math.abs(samples[8] - samples[0])).toBeLessThan(2e-3 * peak);
  expect(Math.abs(samples[4] - (a - b) ** 2)).toBeLessThan(2e-3 * peak);
});

const firstComplex = (node: FieldObjectDefinition): FieldObjectDefinition | undefined =>
  node.kind === 'complex-field'
    ? node
    : node.kind === 'group'
      ? node.children.map(firstComplex).find((child) => child)
      : undefined;

test('Combine: summing amplitudes minus summing densities is the interference term 2 Re(psi1 psi2*)', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const session = new TrackedSession(canvas);
  sessions.push(session);
  await session.ready;
  // Two 1s orbitals 0.8 bohr apart on the axis-aligned slice (1 local unit = 4 bohr, frame size 1).
  const scale = 4,
    centers = [0.4, 0.6] as const;
  const producer: OrbitalProducer = {
    kind: 'orbital',
    terms: [{ n: 1, l: 0, m: 0, coefficient: [1, 0] }],
    slice: { originBohr: [0, 0, 0], bohrPerLocalUnit: scale },
    orientation: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    modelTimeRate: 1,
  };
  const orbitalAt = (cx: number, id: string): FieldObjectDefinition => {
    const found = firstComplex(recipe.document.root);
    return {
      ...found!,
      id,
      name: id,
      producer,
      frame: { ...found!.frame, x: cx, y: 0.5, size: 1 },
    } as FieldObjectDefinition;
  };
  const members = [orbitalAt(centers[0], 'orb-a'), orbitalAt(centers[1], 'orb-b')];
  const withMembers = (node: FieldObjectDefinition): FieldObjectDefinition =>
    node.kind !== 'group'
      ? node
      : node.id === 'orbital-superposition'
        ? { ...node, children: members }
        : { ...node, children: node.children.map(withMembers) };
  const document2 = { ...recipe.document, root: withMembers(recipe.document.root) as FieldDocument['root'] };
  const start = { ...recipe.workspace, selection: [] };
  const first = await session.replace(document2, start, false);
  const lattice = first.outputs.find((entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(output))!
    .descriptor.lattice;
  const points: (readonly [number, number])[] = [
    [0.5, 0.5],
    [0.45, 0.62],
    [0.7, 0.4],
  ];
  const amplitudes = (await observeSamples(session, output, lattice.id, points)).samples.map(
    (sample) => sample.components[0] ** 2 + sample.components[1] ** 2,
  );

  const operations = combineAmplitudeGroupOperations(
      document2,
      'orbital-superposition',
      'incoherent-density',
    ),
    switched = applyFieldEdits(document2, operations);
  const densityOutput = { object: 'orbital-superposition', output: 'density' } as const;
  const workspace = withFollowedOutputs(start, switched.document);
  const edited = await session.edit(operations, false, workspace);
  const densityLattice = edited.outputs.find(
    (entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(densityOutput),
  )!.descriptor.lattice;
  const densities = (await observeSamples(session, densityOutput, densityLattice.id, points)).samples.map(
    (sample) => sample.components[0],
  );

  points.forEach(([u, v], i) => {
    const relative = (cx: number): OrbitalPoint => [scale * (u - cx), scale * (0.5 - v), 0];
    const [ar, ai] = orbitalReference(relative(centers[0]), [1, 0, 0]),
      [br, bi] = orbitalReference(relative(centers[1]), [1, 0, 0]);
    const interference = 2 * (ar * br + ai * bi),
      incoherent = ar * ar + ai * ai + br * br + bi * bi;
    expect(Math.abs(densities[i] - incoherent)).toBeLessThan(2e-3 * incoherent);
    expect(Math.abs(amplitudes[i] - densities[i] - interference)).toBeLessThan(2e-3 * incoherent);
  });
  expect(Math.abs(amplitudes[0] - densities[0])).toBeGreaterThan(0.1 * densities[0]);
});
