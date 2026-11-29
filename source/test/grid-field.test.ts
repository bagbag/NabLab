import { expect, test } from 'vite-plus/test';

import { composeCompositionFrames } from '../composition';
import { createLook } from '../looks';
import type { EmitterProducer } from '../model/complex-field';
import {
  fieldOutputUnits,
  validateFieldDocument,
  type ComplexFieldObject,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type GridFieldObject,
  type ScalarFieldObject,
} from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import type { FieldRef } from '../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { defaultMainWorkspace, viewQuantities } from '../model/field-workspace';
import {
  copyGridDefinition,
  defaultGridDefinition,
  emitterUnits,
  gridBandCells,
  gridCellAxes,
  gridEmitterWavelength,
  gridLattice,
  gridMediumRoles,
  gridNeededSize,
  gridOutputBlockWords,
  gridOutputPlane,
  gridUnitsOf,
  gridUnitsRows,
  validateGridDefinition,
  waveSpeed,
  type GridDefinition,
} from '../model/grid-field';
import { squareLattice } from '../model/lattice';
import { scalarObjectDefaults } from '../model/scalar-document';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import { prepareFieldWgsl } from '../runtime/field-wgsl';
import { heatSlice, heatSolver } from '../runtime/grid-solvers/reaction-diffusion';
import {
  waveFootprint,
  waveFootprintGain,
  waveSlice,
  waveSolver,
  waveStabilityLimit,
} from '../runtime/grid-solvers/wave';
import {
  gridHeatFootprint,
  gridLockInReference,
  gridPhaseUnavailable,
  type GridEmitter,
} from '../runtime/grid-webgpu';
import { createSpatialState } from '../runtime/spatial-state';
import { waveKick, waveOmegaDt } from './fixtures/wave-dispersion';

const group = (
  id: string,
  children: readonly FieldObjectDefinition[],
  aggregate: FieldGroupDefinition['aggregate'] = null,
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  kind: 'group',
  motion: { mode: 'still' },
  memberMotion: { mode: 'still' },
  aggregate,
  children,
});
const walls: ScalarFieldObject = {
  ...scalarObjectDefaults('wall'),
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
};
const wave = (grid: Partial<GridDefinition> = {}, base: Partial<GridFieldObject> = {}): GridFieldObject => ({
  ...scalarObjectDefaults('pond'),
  motion: { mode: 'still' },
  kind: 'grid',
  grid: { ...defaultGridDefinition('wave'), ...grid },
  ...base,
});
const bound = (object = 'wall') => wave({ inputs: { walls: { object, mapping: { level: 0.5 } } } });
function document(...living: FieldObjectDefinition[]): FieldDocument {
  return {
    format: 'nablab',
    version: 3,
    root: group('$doc', living),
  };
}

test('a wave grid with a bound wall field admits and publishes its row outputs, value first', () => {
  const index = validateFieldDocument(document(walls, bound()));
  expect(fieldOutputUnits(index, { object: 'pond', output: 'value' })).toBe('dimensionless');
  expect(fieldOutputUnits(index, { object: 'pond', output: 'density' })).toBe('dimensionless');
  expect(fieldOutputUnits(index, { object: 'pond', output: 'amplitude' })).toBe('dimensionless');
  expect(
    fieldOutputUnits(index, {
      object: 'pond',
      output: 'amplitude',
      derive: [{ op: 'phase' }],
    }),
  ).toBe('radian');
  expect(() => fieldOutputUnits(index, { object: 'pond', output: 'velocity', meaning: 'velocity' })).toThrow(
    /no 'velocity' output/,
  );
  // The native output is the first: a scalar sum takes the grid's value.
  const sum = group('sum', [wave()], {
    kind: 'scalar',
    method: 'sum',
    units: 'dimensionless',
    gain: 1,
    offset: 0,
  });
  expect(() => validateFieldDocument(document(sum))).not.toThrow();
});

const rejects = (node: FieldObjectDefinition, message: RegExp) =>
  expect(() => validateFieldDocument(document(walls, node))).toThrow(message);

test('a grid only moves, and its settings stay in the row ranges', () => {
  rejects(wave({}, { frame: { x: 0.5, y: 0.5, size: 2, rotation: 0 } }), /frame size 1/);
  rejects(wave({}, { frame: { x: 0.5, y: 0.5, size: 1, rotation: 0.1 } }), /frame size 1/);
  rejects(wave({}, { motion: { mode: 'drift' } }), /Still motion/);
  rejects(wave({ size: 4096 }), /Grid size/);
  rejects(wave({ timeStep: 1 }), /time step/);
  rejects(wave({ params: {} }), /params requires exactly dropWidth, bandWidth, averaging/);
  rejects(wave({ params: { dropWidth: 0.01, bandWidth: 0.1, averaging: 2 } }), /Band width/);
  rejects(wave({ inputs: { mass: { object: 'wall', mapping: {} } } }), /no 'mass' input/);
  rejects(wave({ inputs: { walls: { object: 'wall', mapping: {} } } }), /mapping requires exactly level/);
  rejects(bound('missing'), /binds no usable object/);
  rejects(bound('pond'), /binds no usable object/);
  rejects(bound('$doc'), /binds no usable object|organization group/);
});

test('quantum flux is refused on wrap edges and kept within three quanta', () => {
  const quantum = (edges: GridDefinition['edges'], flux: number): GridDefinition => {
    const base = defaultGridDefinition('quantum');
    return { ...base, edges, params: { ...base.params, flux } };
  };
  expect(() => validateGridDefinition(quantum('wrap', 0))).not.toThrow();
  expect(() => validateGridDefinition(quantum('open', 0.25))).not.toThrow();
  expect(() => validateGridDefinition(quantum('reflect', -3))).not.toThrow();
  expect(() => validateGridDefinition(quantum('wrap', 0.25))).toThrow(/flux needs open or reflecting edges/);
  expect(() => validateGridDefinition(quantum('open', 3.5))).toThrow(/Flux/);
});

test('independent grid parameter edits compose and Undo restores only the edited parameter', () => {
  const start = document(wave({ ...defaultGridDefinition('ising') }));
  const temperature = applyFieldEdits(start, [
    { kind: 'patch-grid-parameter', target: 'pond', parameter: 'temperature', value: 2.5 },
  ]);
  const field = applyFieldEdits(temperature.document, [
    { kind: 'patch-grid-parameter', target: 'pond', parameter: 'field', value: 2 },
  ]);
  expect(field.document.root.children[0]).toMatchObject({
    grid: { params: { temperature: 2.5, field: 2 } },
  });
  expect(applyFieldEdits(field.document, field.inverse).document).toEqual(temperature.document);
  expect(() =>
    applyFieldEdits(start, [
      { kind: 'patch-grid-parameter', target: 'pond', parameter: 'temperature', value: -1 },
    ]),
  ).toThrow();
});

test('a recipe keeps exactly the authored grid and drops anything else', () => {
  const source = document(walls, bound()),
    look = createLook('color-field'),
    workspace = defaultMainWorkspace(null, look, viewQuantities({ object: 'pond', output: 'value' }));
  const wire = JSON.parse(encodeFieldRecipe(source, workspace));
  wire.scene.root.children[1].grid.state = [1, 2, 3];
  wire.scene.root.children[1].grid.inputs.walls.cache = 'runtime';
  const decoded = decodeFieldRecipe(JSON.stringify(wire));
  expect(decoded.document).toEqual(source);
});

test('grid edits keep the solver and frame rules, invert, and keep bound media in place', () => {
  const start = document(walls, wave());
  const next = { ...defaultGridDefinition('wave'), size: 1024, edges: 'wrap' as const };
  const edited = applyFieldEdits(start, [{ kind: 'replace-grid', target: 'pond', grid: next }]);
  expect(edited.document.root.children[1]).toMatchObject({
    grid: next,
  });
  expect(edited.recompileIds).toContain('pond');
  expect(applyFieldEdits(edited.document, edited.inverse).document).toEqual(start);

  expect(() =>
    applyFieldEdits(start, [{ kind: 'replace-grid', target: 'pond', grid: bound('missing').grid }]),
  ).toThrow(/binds no usable object/);
  expect(() =>
    applyFieldEdits(start, [
      { kind: 'replace-grid', target: 'pond', grid: { ...next, solver: 'plasma' as 'wave' } },
    ]),
  ).toThrow(/Unknown grid solver/);

  // An inserted grid may bind an object already in the tree.
  const inserted = applyFieldEdits(document(walls), [
    { kind: 'insert-object', parent: '$doc', object: bound() },
  ]);
  expect(inserted.addedIds).toEqual(['pond']);

  expect(() =>
    applyFieldEdits(start, [
      { kind: 'patch-spatial-transform', target: 'pond', patch: { frame: { size: 2 } } },
    ]),
  ).toThrow(/only moves/);
  const moved = applyFieldEdits(start, [
    { kind: 'patch-spatial-transform', target: 'pond', patch: { frame: { x: 0.25 } } },
  ]);
  expect(moved.spatialTargets).toEqual(['pond']);
});

test('Poisson edits accept exactly 2048 nodes per side and reject larger grids before applying', () => {
  const maximum = {
    ...defaultGridDefinition('poisson'),
    size: 512,
    extent: { width: 4, height: 1 },
  };
  const start = document(walls, { ...wave(), grid: defaultGridDefinition('poisson') });

  expect(
    applyFieldEdits(start, [{ kind: 'replace-grid', target: 'pond', grid: maximum }]).recompileIds,
  ).toContain('pond');

  const oversized = { ...maximum, size: 640 };
  expect(() => applyFieldEdits(start, [{ kind: 'replace-grid', target: 'pond', grid: oversized }])).toThrow(
    /Poisson grids span at most 2048 nodes a side \(width is 2560\)/,
  );
  expect(start.root.children[1]).toMatchObject({ grid: { size: 512 } });

  // Solver-specific limits leave an unrelated solver's same lattice admissible.
  const waveGrid = { ...defaultGridDefinition('wave'), size: 640, extent: { width: 4, height: 1 } };
  expect(() => validateGridDefinition(waveGrid)).not.toThrow();
});

test('removing a bound object unbinds its roles in the same edit, in any order, and Undo restores both', () => {
  const pond = (doc: FieldDocument) =>
    doc.root.children.find((node) => node.id === 'pond') as GridFieldObject;
  const start = document(walls, bound());
  const removed = applyFieldEdits(start, [{ kind: 'remove-object', target: 'wall' }]);
  expect(pond(removed.document).grid.inputs).toEqual({});
  expect(removed.recompileIds).toContain('pond');
  expect(applyFieldEdits(removed.document, removed.inverse).document).toEqual(start);

  // Delete builds its batch in selection order: both orders succeed and both undo.
  for (const order of [
    ['wall', 'pond'],
    ['pond', 'wall'],
  ]) {
    const both = applyFieldEdits(
      start,
      order.map((target) => ({ kind: 'remove-object' as const, target })),
    );
    expect(both.removedIds.toSorted()).toEqual(['pond', 'wall']);
    expect(applyFieldEdits(both.document, both.inverse).document).toEqual(start);
  }

  // A bound object inside a removed group unbinds too, from every grid binding it.
  const second = {
    ...bound(),
    id: 'lake',
    grid: { ...bound().grid, inputs: { loss: { object: 'wall', mapping: { scale: 1 } } } },
  };
  const nested = document(group('media', [walls]), bound(), second);
  const dropped = applyFieldEdits(nested, [{ kind: 'remove-object', target: 'media' }]);
  expect(pond(dropped.document).grid.inputs).toEqual({});
  expect((dropped.document.root.children[1] as GridFieldObject).grid.inputs).toEqual({});
  expect(applyFieldEdits(dropped.document, dropped.inverse).document).toEqual(nested);

  // The batch is validated once at its end: a grid may bind a medium inserted after it.
  const later = applyFieldEdits(document(), [
    { kind: 'insert-object', parent: '$doc', object: bound() },
    { kind: 'insert-object', parent: '$doc', object: walls },
  ]);
  expect(later.addedIds.toSorted()).toEqual(['pond', 'wall']);
  expect(() =>
    applyFieldEdits(document(), [{ kind: 'insert-object', parent: '$doc', object: bound() }]),
  ).toThrow(/binds no usable object/);
});

test('grid nodes sit on multiples of the step in the parent frame and keep their count when moved', () => {
  const grid = { ...defaultGridDefinition('wave'), size: 100, extent: { width: 0.5, height: 0.25 } };
  const at = gridLattice(grid, { x: 0.5, y: 0.5 }),
    moved = gridLattice(grid, { x: 0.5134, y: 0.5 });
  // 50 nodes centred on 0.5: 0.26 to 0.75.
  expect(at).toEqual({ i0: 26, j0: 38, nx: 50, ny: 25, h: 0.01 });
  expect(moved).toMatchObject({ i0: 27, nx: 50, ny: 25 });
});

test('a grid compiles as a grid-sample of the output it is asked for, and only where it is read', () => {
  const source = document(walls, bound()),
    index = validateFieldDocument(source);
  const wall = {
    ref: { object: 'wall', output: 'value' } as const,
    lattice: squareLattice(17),
  };
  const program = createOrderedFieldProgram(source, index, [wall]);
  expect(program.instructions.map(({ id }) => id)).toEqual(['wall']);
  const sampled = createOrderedFieldProgram(source, index, [
    wall,
    { ...wall, ref: { ...wall.ref, object: 'pond' } },
  ]);
  expect(sampled.instructions[sampled.roots[1].instruction]).toMatchObject({
    id: 'pond',
    kind: 'grid-sample',
    selection: { kind: 'scalar', output: 'value' },
    // The walls input masks it per pixel.
    operands: [{ instruction: sampled.instructions.findIndex(({ id }) => id === 'wall') }],
  });
  // Each output is its own instruction of the object, reading its own plane of the grid's block.
  const all = createOrderedFieldProgram(source, index, [
    { ...wall, ref: { object: 'pond', output: 'value' } },
    { ...wall, ref: { object: 'pond', output: 'density' } },
    { ...wall, ref: { object: 'pond', output: 'amplitude' } },
  ]);
  // A projected view (the lock-in phase) reads the native amplitude.
  const phase = createOrderedFieldProgram(source, index, [
    { ...wall, ref: { object: 'pond', output: 'amplitude', derive: [{ op: 'phase' }] } },
  ]);
  expect(phase.instructions[phase.roots[0].instruction]).toMatchObject({
    kind: 'grid-sample',
    selection: { kind: 'complex', output: 'amplitude' },
  });
  expect(all.roots.map((root) => all.instructions[root.instruction])).toMatchObject([
    { id: 'pond', kind: 'grid-sample', selection: { kind: 'scalar', output: 'value' } },
    { id: 'pond', kind: 'grid-sample', selection: { kind: 'scalar', output: 'density' } },
    { id: 'pond', kind: 'grid-sample', selection: { kind: 'complex', output: 'amplitude' } },
  ]);
  const nodes = gridLattice(defaultGridDefinition('wave'), { x: 0.5, y: 0.5 }),
    count = nodes.nx * nodes.ny,
    prepared = prepareFieldProgram(all, source, createSpatialState(source.root), [], new Map([['pond', 7]]));
  expect(
    all.roots.map((root) => {
      const descriptor = prepared.descriptors.find((item) => item.instruction === root.instruction);
      return descriptor?.kind === 'grid-sample' && [descriptor.wordOffset, descriptor.components];
    }),
  ).toEqual([
    [7, 1],
    [7 + count, 1],
    [7 + 2 * count, 2],
  ]);
  // The block repeats as B-spline coefficients after the nodes, which the descriptors point at.
  expect(gridOutputBlockWords(defaultGridDefinition('wave'), count)).toBe(8 * count);
  expect(
    all.roots.map((root) => {
      const descriptor = prepared.descriptors.find((item) => item.instruction === root.instruction);
      return descriptor?.kind === 'grid-sample' && descriptor.coefficientWord;
    }),
  ).toEqual([7 + 4 * count, 7 + 5 * count, 7 + 6 * count]);
});

const antenna: ComplexFieldObject = {
  ...scalarObjectDefaults('antenna'),
  kind: 'complex-field',
  producer: {
    kind: 'emitter',
    waveform: { kind: 'chirp', endFrequency: 4, duration: 2 },
    frequency: 2,
    amplitude: [1, 0],
    phaseRate: 0,
    start: 0,
    detail: 16,
  },
};
const antennas = group('antennas', [antenna], { kind: 'coherent-amplitude', units: 'dimensionless' });

test('the emitters role binds a coherent group, a dangling lock-in reference stays valid, and the band reaches the longest carrier', () => {
  const pond = wave({ inputs: { emitters: { object: 'antennas', mapping: {} } }, reference: 'gone' }),
    source = document(walls, antennas, pond),
    index = validateFieldDocument(source);
  expect((index.get('pond') as GridFieldObject).grid.reference).toBe('gone');
  rejects(wave({ inputs: { emitters: { object: 'wall', mapping: {} } } }), /requires a coherent group/);
  // The emitters role is no medium role: it never becomes a bound entry.
  expect(gridMediumRoles('wave').map((role) => role.key)).toEqual(['walls', 'index', 'loss']);
  // A chirp's longest wavelength is its lower end, c0/2 Hz = 0.125, which outgrows the drops' 8 · 0.01.
  const open = { ...defaultGridDefinition('wave'), edges: 'open' as const },
    wavelength = gridEmitterWavelength([antenna.producer as EmitterProducer]);
  expect(wavelength).toBeCloseTo(0.125, 12);
  expect(gridBandCells(open, wavelength)).toBe(Math.ceil(1.5 * 0.125 * 512));
  expect(gridBandCells(open)).toBe(Math.ceil(1.5 * 0.08 * 512));
  // The reference saves with the grid.
  const look = createLook('color-field'),
    workspace = defaultMainWorkspace(null, look, viewQuantities({ object: 'pond', output: 'value' }));
  expect(decodeFieldRecipe(encodeFieldRecipe(source, workspace)).document).toEqual(source);
});

test('every medium role refuses unknown targets at admission and enabled grid dependencies at compile', () => {
  const pondRef = { object: 'pond', output: 'value' } as const,
    compile = (source: FieldDocument, shown = true) =>
      createOrderedFieldProgram(
        source,
        validateFieldDocument(source),
        shown ? [{ ref: pondRef, lattice: squareLattice(17) }] : [],
      );
  const sum = {
    kind: 'scalar' as const,
    method: 'sum' as const,
    gain: 1,
    offset: 0,
    units: 'dimensionless' as const,
  };
  const lake = { ...wave(), id: 'lake' };
  const roles = {
    walls: (object: string) => ({ walls: { object, mapping: { level: 0.5 } } }),
    index: (object: string) => ({ index: { object, mapping: {} } }),
    loss: (object: string) => ({ loss: { object, mapping: { scale: 1 } } }),
  };
  for (const [role, input] of Object.entries(roles)) {
    expect(() => validateFieldDocument(document(wave({ inputs: input('missing') }))), role).toThrow(
      /binds no usable object/,
    );
    // A disabled grid is refused too, so enabling it later never surfaces the binding as an unrelated refusal.
    expect(() =>
      applyFieldEdits(document(wave({}, { enabled: false })), [
        { kind: 'replace-grid', target: 'pond', grid: wave({ inputs: input('missing') }).grid },
      ]),
    ).toThrow(/binds no usable object/);
    for (const shown of [true, false]) {
      expect(
        () => compile(document(group('media', [walls, lake], sum), wave({ inputs: input('media') })), shown),
        role,
      ).toThrow(/depends on a grid's output/);
      expect(
        () => compile(document(group('media', [walls, wave({ inputs: input('media') })], sum)), shown),
        role,
      ).toThrow(/depends on the grid's own output/);
    }
  }
});

test('a running grid binds its medium as one bound entry per object, never a root, and a disabled grid binds none', () => {
  const pond = wave({ inputs: { ...bound().grid.inputs, loss: { object: 'wall', mapping: { scale: 2 } } } }),
    source = document(walls, pond),
    index = validateFieldDocument(source);
  const program = createOrderedFieldProgram(source, index, []);
  expect(program.roots).toEqual([]);
  expect(program.bound).toEqual([
    {
      object: 'wall',
      instruction: program.instructions.findIndex((item) => item.id === 'wall'),
      closure: [0],
    },
  ]);
  expect(program.closure).toEqual([0]);
  const frozen = document(walls, { ...pond, enabled: false });
  expect(createOrderedFieldProgram(frozen, validateFieldDocument(frozen), []).bound).toEqual([]);
});

test("dragging a bound medium changes only the field program's words, so the medium pass keeps its compiled library", () => {
  const library = (x: number) => {
    const source = document({ ...walls, frame: { ...walls.frame, x } }, bound()),
      program = createOrderedFieldProgram(source, validateFieldDocument(source), []);
    return prepareFieldWgsl(prepareFieldProgram(program, source, createSpatialState(source.root), []));
  };
  const [before, after] = [library(0.3), library(0.6)];
  expect(after.bound.get('wall')).toBe(before.bound.get('wall'));
  expect(after.params).not.toEqual(before.params);
});

test("an emitter's sampled footprint has the gain the grid divides by, wherever it sits in its cell", () => {
  const definition = defaultGridDefinition('wave'),
    sigma = waveFootprint,
    nodes = 12;
  for (const cells of [6, 8, 16]) {
    // k in cells per radian; ω = c0·k in world units.
    const kCell = (2 * Math.PI) / cells,
      omega = (kCell * definition.size * waveSpeed) / 1,
      gain = waveFootprintGain(definition, omega);
    for (const angle of [0, Math.PI / 4]) {
      for (const offset of [0, 0.25, 0.5, 0.73]) {
        let re = 0,
          im = 0,
          total = 0;
        for (let j = -nodes; j <= nodes; j++) {
          for (let i = -nodes; i <= nodes; i++) {
            const x = i - offset,
              y = j - 0.4 * offset,
              g = Math.exp(-(x * x + y * y) / (2 * sigma * sigma)) / (2 * Math.PI * sigma * sigma),
              phase = kCell * (Math.cos(angle) * x + Math.sin(angle) * y);
            total += g;
            re += g * Math.cos(phase);
            im += g * Math.sin(phase);
          }
        }
        // The sampled alias ripple is about 0.2%; the far field sees the transform's magnitude.
        expect(Math.abs(total - 1)).toBeLessThan(3e-3);
        expect(Math.abs(Math.hypot(re, im) / gain - 1)).toBeLessThan(3e-3);
      }
    }
  }
  // The drive is dt² over the footprint's area in cells and its gain.
  const omega = 2 * Math.PI * 3;
  expect(
    waveSolver.drive!(definition, omega) * 2 * Math.PI * sigma ** 2 * waveFootprintGain(definition, omega),
  ).toBeCloseTo((waveSlice(definition) * definition.size) ** 2, 12);
});

test('the lock-in reference is the setting while it names a steady emitter, else the strongest steady one', () => {
  const at = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    steady = antenna.producer as EmitterProducer;
  const emitter = (id: string, amplitude: number, kind: 'steady' | 'pulse' = 'steady'): GridEmitter => ({
    id,
    producer: { ...steady, waveform: { kind }, amplitude: [0, amplitude] },
    world: at,
  });
  const emitters = [emitter('weak', 0.2), emitter('strong', 0.9), emitter('loud-pulse', 5, 'pulse')],
    definition = defaultGridDefinition('wave');
  expect(gridLockInReference(definition, emitters)?.id).toBe('strong');
  expect(gridLockInReference({ ...definition, reference: 'weak' }, emitters)?.id).toBe('weak');
  // Gone or no longer steady, it falls back to the strongest.
  expect(gridLockInReference({ ...definition, reference: 'gone' }, emitters)?.id).toBe('strong');
  expect(gridLockInReference({ ...definition, reference: 'loud-pulse' }, emitters)?.id).toBe('strong');
  expect(gridLockInReference(definition, [emitter('loud-pulse', 5, 'pulse')])).toBeUndefined();
});

test('Heat support uses the same half-cell faces as a translated grid', () => {
  const node = wave(
    { ...defaultGridDefinition('heat'), size: 256, extent: { width: 0.25, height: 0.5 } },
    { frame: { x: 0.42, y: 0.35, size: 1, rotation: 0 } },
  );
  const parent = { x: 0.7, y: 0.3, size: 1, rotation: 0 };
  const world = composeCompositionFrames(parent, node.frame);
  const axes = gridCellAxes(node, world);
  const [left, top, right, bottom] = gridHeatFootprint(node);
  expect(left + parent.x - 0.5).toBeCloseTo(axes.origin.x - axes.column.x / 2, 12);
  expect(top + parent.y - 0.5).toBeCloseTo(axes.origin.y - axes.row.y / 2, 12);
  expect(right - left).toBeCloseTo(node.grid.extent.width, 12);
  expect(bottom - top).toBeCloseTo(node.grid.extent.height, 12);
});

test('Heat sizes its step for the largest diffusion and cooling weights at the smallest capacity', () => {
  const stock = defaultGridDefinition('heat');
  const {
    size,
    timeStep,
    params: { diffusivity },
  } = stock;
  expect(heatSlice(stock)).toBe(timeStep / (4 * diffusivity * size ** 2));
  expect(heatSolver.pack(stock, 0)[0]).toBe(Math.fround(timeStep / 4));

  const active: GridDefinition = {
    ...stock,
    inputs: {
      conductivity: { object: 'conductivity', mapping: { gain: 1, min: 0, max: 100 } },
      held: { object: 'holder', mapping: { level: -1, scale: 2 } },
      capacity: { object: 'capacity', mapping: { gain: -1, min: 0.01, max: 1 } },
      cooling: { object: 'cooler', mapping: { gain: 1, max: 1000, ambient: -0.25 } },
    },
  };
  validateGridDefinition(active);
  const dt = heatSlice(active);
  const combinedWeight = (dt / 0.01) * (4 * diffusivity * 100 * size ** 2 + 1000);
  expect(combinedWeight).toBeCloseTo(timeStep, 12);
  expect(Array.from(heatSolver.pack(active, 0).slice(1))).toEqual([
    Math.fround(dt),
    Math.fround(diffusivity * size),
    -0.25,
    -1,
    2,
    1,
    1,
  ]);
  expect(gridOutputPlane(active, 15, 'flux')).toEqual({ word: 15, components: 2 });
  expect(gridOutputBlockWords(active, 15)).toBe(45);
});

test('the 4-4 wave step keeps the phase speed within the 2nd-order era at 6, 8 and 12 cells per wavelength, and is stable to its limit', () => {
  const courant = defaultGridDefinition('wave').timeStep * waveStabilityLimit;
  // Worst |ω/(c0 k) − 1| over the axis and the diagonal before the 4-4 step (kick-drift at 0.57 of 0.612): 0.40, 0.26,
  // 0.13%.
  for (const [cells, before] of [
    [6, 0.0041],
    [8, 0.0027],
    [12, 0.0013],
  ] as const) {
    const theta = (2 * Math.PI) / cells;
    for (const axes of [1, 2]) {
      const error = waveOmegaDt(courant, theta / Math.sqrt(axes), axes) / (courant * theta) - 1;
      expect(Math.abs(error), `${cells} cells, ${axes} axes`).toBeLessThan(before);
    }
  }
  // cos(ω dt) = 1 − kick / 2 needs kick ≤ 4 for every mode; the checkerboard is the worst.
  for (const [factor, stable] of [
    [1, true],
    [1.01, false],
  ] as const) {
    const worst = Math.max(
      ...Array.from({ length: 200 }, (_, k) => waveKick(factor * waveStabilityLimit, (Math.PI * k) / 199, 2)),
    );
    expect(worst <= 4 + 1e-9).toBe(stable);
  }
});

test('a grid reads its emitters in its Units preset, an unbound emitter in Radio, and a 10 x 6 m flat fits', () => {
  expect(gridUnitsRows.radio).toMatchObject({ length: 'm', frequency: 'GHz', frequencyScale: 1.2 });
  expect(gridUnitsRows.sound).toMatchObject({ length: 'm', frequency: 'Hz', frequencyScale: 1372 });
  expect(gridUnitsRows.scaled).toMatchObject({ frequency: 'scene Hz', frequencyScale: 1 });
  expect(gridUnitsOf()).toBe(gridUnitsRows.radio);
  expect(gridUnitsOf(wave().grid)).toBe(gridUnitsRows.radio);
  const sound = wave({ units: 'sound', inputs: { emitters: { object: 'antennas', mapping: {} } } }),
    other = group('other', [{ ...antenna, id: 'loose' }], {
      kind: 'coherent-amplitude',
      units: 'dimensionless',
    }),
    source = document(antennas, other, sound);
  validateFieldDocument(source);
  expect(emitterUnits(source.root, 'antenna')).toBe(gridUnitsRows.sound);
  expect(emitterUnits(source.root, 'loose')).toBe(gridUnitsRows.radio);
  // Radio is never saved; a saved preset survives the copy, and anything else is refused.
  expect(copyGridDefinition(sound.grid).units).toBe('sound');
  expect('units' in copyGridDefinition(wave().grid)).toBe(false);
  rejects(wave({ units: 'radio' as 'sound' }), /Grid units/);
  expect(() => validateGridDefinition(wave({ extent: { width: 10, height: 6 } }).grid)).not.toThrow();
  rejects(wave({ extent: { width: 10.5, height: 6 } }), /Grid width/);
});

test('the size an emitter needs gives its shortest wavelength 6 cells', () => {
  const steady = (frequency: number): EmitterProducer => ({
    ...(antenna.producer as EmitterProducer),
    waveform: { kind: 'steady' },
    frequency,
  });
  // 6 GHz is 5 scene Hz, a 0.05 m wavelength: 120 nodes per metre put 6 cells in it.
  expect(gridNeededSize([steady(5)])).toBe(120);
  expect(gridNeededSize([steady(1), steady(5)])).toBe(120);
  expect(gridNeededSize([])).toBe(0);
});

test('a wave grid with no steady emitter has no phase to read, and a steady emitter brings it back', () => {
  const at = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    producer = antenna.producer as EmitterProducer;
  const emitter = (id: string, kind: 'steady' | 'pulse'): GridEmitter => ({
      id,
      producer: { ...producer, waveform: { kind } },
      world: at,
    }),
    pond = wave(),
    ref = (extra: object = {}) => ({ object: pond.id, output: 'amplitude', ...extra }) as FieldRef;
  const pulses = [emitter('drop', 'pulse')];
  expect(gridPhaseUnavailable(pond, pulses, ref())).toBe(true);
  expect(gridPhaseUnavailable(pond, pulses, ref({ derive: [{ op: 'phase' }] }))).toBe(true);
  expect(
    gridPhaseUnavailable(pond, pulses, ref({ derive: [{ op: 'signed-amplitude', referencePhase: 0 }] })),
  ).toBe(true);
  expect(gridPhaseUnavailable(pond, [], ref())).toBe(true);
  // The strength and amplitude readings keep their fallback.
  expect(gridPhaseUnavailable(pond, pulses, ref({ derive: [{ op: 'density' }] }))).toBe(false);
  expect(gridPhaseUnavailable(pond, [...pulses, emitter('router', 'steady')], ref())).toBe(false);
});
