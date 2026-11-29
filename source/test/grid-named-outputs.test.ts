import { afterEach, beforeEach, expect, test } from 'vite-plus/test';

import { sameOutput } from '../app/main-controls';
import { descendants, outputChoices } from '../app/output-choices';
import { createLook } from '../looks';
import {
  fieldOutputUnits,
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type GridFieldObject,
} from '../model/field-document';
import { fieldRefKey, validateFieldRef, type FieldRef } from '../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { defaultMainWorkspace, viewQuantities } from '../model/field-workspace';
import {
  defaultGridDefinition,
  gridLattice,
  gridOutputBlockWords,
  gridOutputPlane,
  gridSolverRows,
  type GridOutput,
  type GridSolverRow,
} from '../model/grid-field';
import { squareLattice } from '../model/lattice';
import { scalarObjectDefaults } from '../model/scalar-document';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuSampleKind } from '../runtime/field-gpu-layout';
import { FIELD_GPU_SAMPLING_PROJECTION, prepareFieldGpuSampling } from '../runtime/field-gpu-sampling';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import { createSpatialState } from '../runtime/spatial-state';

// No shipped row declares named outputs yet (the gas and Poisson rows do), so the fluid row stands in for one.
const pressure = { kind: 'scalar', output: 'named', name: 'pressure' } as const;
const flux = { kind: 'vector', output: 'named', name: 'flux' } as const;
const mach = { kind: 'scalar', output: 'named', name: 'mach' } as const;
const named: readonly GridOutput[] = [
  {
    selection: { output: 'velocity', meaning: 'velocity' },
    label: 'Velocity',
    units: 'world/scene-second',
  },
  { selection: { output: 'value' }, label: 'Dye', units: 'dimensionless' },
  { selection: pressure, label: 'Pressure', units: 'a0^-3' },
  { selection: flux, label: 'Flux', units: '1/scene-second' },
  { selection: mach, label: 'Mach', units: 'dimensionless' },
];
const row = gridSolverRows.fluid as { outputs: GridSolverRow['outputs'] };
const shipped = row.outputs;
beforeEach(() => {
  row.outputs = named;
});
afterEach(() => {
  row.outputs = shipped;
});

const references = { painted: '$paint', living: '$live', scalarAggregate: null };
const group = (id: string, children: readonly FieldObjectDefinition[]): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  kind: 'group',
  motion: { mode: 'still' },
  memberMotion: { mode: 'still' },
  aggregate: null,
  children,
});
const pond: GridFieldObject = {
  ...scalarObjectDefaults('pond'),
  motion: { mode: 'still' },
  kind: 'grid',
  grid: defaultGridDefinition('fluid'),
};
const source: FieldDocument = {
  format: 'nablab',
  version: 3,
  root: group('$doc', [
    {
      ...scalarObjectDefaults('$paint'),
      kind: 'field',
      motion: { mode: 'still' },
      gain: 1,
      offset: 0,
      producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
    },
    group('$live', [pond]),
  ]),
};
const ref = (selection: object): FieldRef => ({ object: 'pond', ...selection }) as FieldRef;

test('an output key holds no kind and a name is part of a named output identity', () => {
  expect(fieldRefKey(ref({ output: 'value' }))).toBe('["pond","value",null,null]');
  expect(fieldRefKey(ref({ output: 'velocity', meaning: 'velocity' }))).toBe('["pond","velocity",null,null]');
  expect(fieldRefKey(ref(pressure))).not.toBe(fieldRefKey(ref(mach)));
  expect(sameOutput(ref(pressure), ref(pressure))).toBe(true);
  expect(sameOutput(ref(pressure), ref(mach))).toBe(false);
  expect(sameOutput(ref(flux), ref(pressure))).toBe(false);
});

test('a named reference needs a name and a vector may take one reading', () => {
  validateFieldRef(ref(pressure));
  validateFieldRef(ref(flux));
  expect(() => validateFieldRef(ref({ kind: 'scalar', output: 'named' }))).toThrow(/Unsupported output/);
  expect(() => validateFieldRef(ref({ ...pressure, name: '' }))).toThrow(/Unsupported output/);
  expect(() => validateFieldRef(ref({ ...pressure, name: 'x'.repeat(65) }))).toThrow(/Unsupported output/);
  expect(() => validateFieldRef(ref({ ...pressure, derive: [{ op: 'magnitude' }] }))).toThrow(
    /Unsupported output/,
  );
  const speed = ref({ ...flux, derive: [{ op: 'magnitude' }] });
  validateFieldRef(speed);
  expect(fieldRefKey(speed)).not.toBe(fieldRefKey(ref(flux)));
  expect(() => validateFieldRef(ref({ ...flux, derive: [{ op: 'density' }] }))).toThrow(/Unsupported output/);
});

test('a row lays its named outputs out in order, scalars one plane and vectors two, found by name only', () => {
  const grid = pond.grid;
  expect(gridOutputPlane(grid, 100, 'velocity')).toEqual({ word: 0, components: 2 });
  expect(gridOutputPlane(grid, 100, 'value')).toEqual({ word: 200, components: 1 });
  expect(gridOutputPlane(grid, 100, 'pressure')).toEqual({ word: 300, components: 1 });
  expect(gridOutputPlane(grid, 100, 'flux')).toEqual({ word: 400, components: 2 });
  expect(gridOutputPlane(grid, 100, 'mach')).toEqual({ word: 600, components: 1 });
  expect(gridOutputBlockWords(grid, 100)).toBe(700);
  // The tag is never a name: a missed call site fails closed instead of reading the first named plane.
  expect(() => gridOutputPlane(grid, 100, 'named')).toThrow(/found by its name/);
  expect(() => gridOutputPlane(grid, 100, 'nothing')).toThrow(/publish no nothing output/);
});

test('each name has its own units and an undeclared name is refused', () => {
  const index = validateFieldDocument(source);
  expect(fieldOutputUnits(index, ref(pressure))).toBe('a0^-3');
  expect(fieldOutputUnits(index, ref(flux))).toBe('1/scene-second');
  expect(fieldOutputUnits(index, ref({ ...flux, derive: [{ op: 'magnitude' }] }))).toBe('1/scene-second');
  expect(fieldOutputUnits(index, ref({ ...flux, derive: [{ op: 'divergence' }] }))).toBe('1/world');
  expect(fieldOutputUnits(index, ref({ ...flux, derive: [{ op: 'curl' }] }))).toBe('1/world');
  expect(fieldOutputUnits(index, ref(mach))).toBe('dimensionless');
  expect(() => fieldOutputUnits(index, ref({ ...mach, name: 'schlieren' }))).toThrow(/no 'schlieren' output/);
  // A name does not stand for the other kind.
  expect(() => fieldOutputUnits(index, ref({ ...flux, kind: 'scalar' }))).toThrow(/no 'flux' output/);
});

test('every named output is its own grid-sample reading its own plane', () => {
  const index = validateFieldDocument(source),
    lattice = squareLattice(17),
    program = createOrderedFieldProgram(
      source,
      index,
      [pressure, flux, mach, pressure].map((selection) => ({ ref: ref(selection), lattice })),
    );
  // Asking for a name again shares its instruction and root.
  expect(program.instructions.filter(({ kind }) => kind === 'grid-sample')).toHaveLength(3);
  expect(program.roots.map((root) => program.instructions[root.instruction])).toMatchObject([
    {
      id: 'pond',
      kind: 'grid-sample',
      selection: pressure,
      output: { nativeKind: 'scalar', units: 'a0^-3' },
    },
    {
      id: 'pond',
      kind: 'grid-sample',
      selection: flux,
      output: { nativeKind: 'vector', units: '1/scene-second' },
    },
    { id: 'pond', kind: 'grid-sample', selection: mach },
  ]);

  const prepared = prepareFieldProgram(
      program,
      source,
      createSpatialState(source.root),
      [],
      new Map([['pond', 5]]),
    ),
    cells = gridLattice(pond.grid, { x: 0.5, y: 0.5 });
  const count = cells.nx * cells.ny;
  expect(
    program.roots.map((root) => {
      const descriptor = prepared.descriptors.find((item) => item.instruction === root.instruction);
      return descriptor?.kind === 'grid-sample' && [descriptor.wordOffset, descriptor.components];
    }),
  ).toEqual([
    [5 + 3 * count, 1],
    [5 + 4 * count, 2],
    [5 + 6 * count, 1],
  ]);
});

test('the GPU sampler reads a named scalar or vector natively', () => {
  const root = (kind: FieldGpuSampleKind) => ({
    buffer: { size: 64 * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes } as GPUBuffer,
    sampleOffset: 0,
    lattice: squareLattice(8),
    kind,
  });
  expect(
    prepareFieldGpuSampling({ root: root(FIELD_GPU_SAMPLE_ABI.scalarKind), selection: pressure }).projection,
  ).toBe(FIELD_GPU_SAMPLING_PROJECTION.native);
  expect(
    prepareFieldGpuSampling({ root: root(FIELD_GPU_SAMPLE_ABI.vectorKind), selection: flux }).projection,
  ).toBe(FIELD_GPU_SAMPLING_PROJECTION.native);
  expect(
    prepareFieldGpuSampling({
      root: root(FIELD_GPU_SAMPLE_ABI.vectorKind),
      selection: { kind: 'scalar', output: 'named', name: 'flux', projection: 'direction' },
    }),
  ).toMatchObject({
    projection: FIELD_GPU_SAMPLING_PROJECTION.direction,
    outputKind: FIELD_GPU_SAMPLE_ABI.scalarKind,
    scalar: true,
  });
  expect(() =>
    prepareFieldGpuSampling({ root: root(FIELD_GPU_SAMPLE_ABI.vectorKind), selection: pressure }),
  ).toThrow(/incompatible/);
});

test('Preview output lists named vector readings and a saved view of one round-trips', () => {
  const index = validateFieldDocument(source);
  const choices = outputChoices(descendants(source.root).filter((node) => node.id === 'pond'));
  expect(choices.map((choice) => choice.label)).toEqual([
    'pond · Velocity',
    'pond · Velocity · speed',
    'pond · Velocity · divergence',
    'pond · Velocity · curl',
    'pond · Velocity · direction',
    'pond · Dye',
    'pond · Pressure',
    'pond · Flux',
    'pond · Flux · speed',
    'pond · Flux · divergence',
    'pond · Flux · curl',
    'pond · Flux · direction',
    'pond · Mach',
  ]);
  expect(choices.map((choice) => fieldRefKey(choice.output))).toEqual(
    [
      { output: 'velocity', meaning: 'velocity' },
      { output: 'velocity', derive: [{ op: 'magnitude' }] },
      { output: 'velocity', derive: [{ op: 'divergence' }] },
      { output: 'velocity', derive: [{ op: 'curl' }] },
      { output: 'velocity', derive: [{ op: 'direction' }] },
      { output: 'value' },
      pressure,
      flux,
      { ...flux, derive: [{ op: 'magnitude' }] },
      { ...flux, derive: [{ op: 'divergence' }] },
      { ...flux, derive: [{ op: 'curl' }] },
      { ...flux, derive: [{ op: 'direction' }] },
      mach,
    ].map((selection) => fieldRefKey(ref(selection))),
  );
  for (const choice of choices) {
    fieldOutputUnits(index, choice.output);
  }
  const look = createLook('color-field');
  for (const selection of [pressure, flux]) {
    const workspace = defaultMainWorkspace(references.scalarAggregate, look, viewQuantities(ref(selection)));
    const decoded = decodeFieldRecipe(encodeFieldRecipe(source, workspace));
    expect(decoded.document).toEqual(source);
    expect(fieldRefKey(decoded.workspace.viewState.views[0].subject)).toBe(fieldRefKey(ref(selection)));
  }
});

test('no shipped row repeats an output name, so no output hides another', () => {
  row.outputs = shipped;
  for (const [solver, { outputs }] of Object.entries(gridSolverRows)) {
    const names = outputs.map(({ selection }) =>
      selection.output === 'named' ? selection.name : selection.output,
    );
    expect(new Set(names).size, solver).toBe(names.length);
    expect(names, solver).not.toContain('named');
  }
});

test('a group that reads a named output through childOutputs keeps it across a recipe round-trip', () => {
  const sum: FieldGroupDefinition = {
    ...group('sum', [pond]),
    aggregate: {
      kind: 'scalar',
      method: 'sum',
      units: 'a0^-3',
      gain: 1,
      offset: 0,
      childOutputs: { pond: pressure },
    },
  };
  const grouped: FieldDocument = {
    ...source,
    root: { ...source.root, children: [source.root.children[0], group('$live', [sum])] },
  };
  validateFieldDocument(grouped);
  const look = createLook('color-field'),
    workspace = defaultMainWorkspace(references.scalarAggregate, look, viewQuantities(ref(pressure)));
  expect(decodeFieldRecipe(encodeFieldRecipe(grouped, workspace)).document).toEqual(grouped);
});
