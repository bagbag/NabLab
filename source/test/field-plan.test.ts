import { describe, expect, it } from 'vite-plus/test';

import { identityCompositionFrame } from '../composition';
import { identityOrbitalOrientation, defaultOrbitalSlice } from '../model/complex-field';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type GridFieldObject,
  type ScalarFieldObject,
} from '../model/field-document';
import type { FieldRef } from '../model/field-output';
import { gridSolverRows } from '../model/grid-field';
import { squareLattice } from '../model/lattice';
import { scalarObjectDefaults } from '../model/scalar-document';
import { convertSceneDefinition } from '../model/scene-document';
import {
  createOrderedFieldProgram,
  prepareFieldWavePhaseDiagnostics,
  prepareFieldProgram,
  validateOrderedFieldProgram,
  type RequestedFieldRef,
} from '../runtime/field-plan';
import { createSpatialState, type SpatialRuntimeState } from '../runtime/spatial-state';
import { createScene, scenePresets } from '../scenes';

const base = (id: string, enabled = true) => ({
  ...scalarObjectDefaults(id),
  enabled,
  motion: { mode: 'still' as const },
});
const scalar = (id: string, formula = 'blob', enabled = true, gain = 1, offset = 0): ScalarFieldObject => ({
  ...base(id, enabled),
  kind: 'field',
  gain,
  offset,
  producer: { kind: 'influence', formula, code: formula === 'custom' ? 'return x;' : '', softness: 0.2 },
});
const painted = (id: string, enabled = true): ScalarFieldObject => ({
  ...base(id, enabled),
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'painted', samples: 2, values: [0, 1, 1, 0] },
});
const group = (
  id: string,
  children: readonly FieldObjectDefinition[],
  aggregate: FieldGroupDefinition['aggregate'] = null,
  enabled = true,
): FieldGroupDefinition => ({
  ...base(id, enabled),
  kind: 'group',
  children,
  aggregate,
  memberMotion: { mode: 'still' },
});
const scalarAggregate = (
  children: readonly FieldObjectDefinition[],
  method: 'sum' | 'subtract' | 'mean' | 'max' | 'min' | 'product' | 'rss' = 'sum',
  enabled = true,
): FieldGroupDefinition =>
  group(
    '$scalar',
    children,
    { kind: 'scalar', method, units: 'dimensionless', gain: 0.75, offset: 0.125 },
    enabled,
  );
const orbital = (id: string, coefficient: readonly [number, number] = [1, 0]): FieldObjectDefinition => ({
  ...base(id),
  kind: 'complex-field',
  producer: {
    kind: 'orbital',
    terms: [{ n: 2, l: 1, m: 0, coefficient }],
    slice: defaultOrbitalSlice,
    orientation: identityOrbitalOrientation,
    modelTimeRate: 1.5,
  },
});
const wave = (id: string, geometry: 'plane' | 'radial' = 'plane'): FieldObjectDefinition => ({
  ...base(id),
  kind: 'complex-field',
  producer: {
    kind: 'complex-wave',
    geometry,
    coefficient: [0.75, -0.25],
    wavenumber: 2.5,
    angularFrequency: 0.8,
  },
});
const vector = (id: string): FieldObjectDefinition => ({
  ...base(id),
  kind: 'vector-field',
  producer: { kind: 'velocity', kernel: 'curl', strength: 1.2, scale: 0.8, seed: 123 },
});
const poissonGrid = (id: string): GridFieldObject => ({
  ...base(id),
  kind: 'grid',
  grid: {
    solver: 'poisson',
    size: 64,
    extent: { width: 1, height: 1 },
    timeStep: 1,
    edges: 'reflect',
    params: Object.fromEntries(gridSolverRows.poisson.params.map(({ key, initial }) => [key, initial])),
    inputs: {},
  },
});
function document(livingChildren: readonly FieldObjectDefinition[]): FieldDocument {
  const paint = {
    ...base('$painted'),
    kind: 'field' as const,
    gain: 1,
    offset: 0,
    producer: { kind: 'painted' as const, samples: 2, values: [0, 1, 1, 0] },
  };
  return {
    format: 'nablab',
    version: 3,
    root: group('$document', [paint, group('$living', livingChildren)], null),
  };
}
function admit(doc: FieldDocument) {
  return validateFieldDocument(doc);
}
function plan(doc: FieldDocument, requested: readonly RequestedFieldRef[]) {
  return createOrderedFieldProgram(doc, admit(doc), requested);
}
const scalarRef = (object: string): FieldRef => ({ object, output: 'value' });
function leafCount(node: FieldObjectDefinition): number {
  return node.kind === 'group' ? node.children.reduce((n, child) => n + leafCount(child), 0) : 1;
}

describe('production mixed field plan', () => {
  it('lowers an explicitly selected leaf without inventing an aggregate for an organization-only scene', () => {
    const doc = document([group('organization', [scalar('a'), scalar('b')])]);
    const requested = [{ ref: scalarRef('a'), lattice: squareLattice(17) }];
    const program = plan(doc, requested);
    expect(program.instructions.map((instruction) => instruction.id)).toContain('a');
    expect(program.instructions.map((instruction) => instruction.id)).toContain('b');
    expect(program.instructions.map((instruction) => instruction.id)).not.toContain('organization');
    expect(program.requests[0].object).toBe('a');
    expect(plan(doc, [{ ref: scalarRef('$painted'), lattice: squareLattice(17) }]).requests[0].object).toBe(
      '$painted',
    );
  });
  it('lowers nested analytic Flow sums and native readings through their shared velocity output', () => {
    const disabled = { ...vector('disabled-flow'), enabled: false },
      inner = group('inner-flow', [vector('uniform-a'), disabled], { kind: 'velocity-sum' }),
      combined = group('flow-sum', [inner, vector('uniform-b')], { kind: 'velocity-sum' }),
      empty = group('empty-flow', [], { kind: 'velocity-sum' }),
      doc = document([combined, empty]),
      program = plan(doc, [
        {
          ref: { object: 'flow-sum', output: 'velocity', meaning: 'velocity' },
          lattice: squareLattice(17),
        },
        {
          ref: { object: 'flow-sum', output: 'velocity', derive: [{ op: 'magnitude' }] },
          lattice: squareLattice(17),
        },
        {
          ref: { object: 'flow-sum', output: 'velocity', derive: [{ op: 'curl' }] },
          lattice: squareLattice(17),
        },
        {
          ref: { object: 'flow-sum', output: 'velocity', derive: [{ op: 'direction' }] },
          lattice: squareLattice(17),
        },
        {
          ref: { object: 'empty-flow', output: 'velocity', meaning: 'velocity' },
          lattice: squareLattice(17),
        },
      ]),
      outer = program.instructions.find((item) => item.id === 'flow-sum'),
      emptyInstruction = program.instructions.find((item) => item.id === 'empty-flow'),
      innerInstruction = program.instructions.find((item) => item.id === 'inner-flow'),
      reading = program.instructions.find((item) => item.kind === 'vector-reading');
    expect(outer?.kind).toBe('velocity-sum-reducer');
    expect(innerInstruction?.kind).toBe('velocity-sum-reducer');
    expect(emptyInstruction).toMatchObject({ kind: 'velocity-sum-reducer', operands: [] });
    expect(
      'operands' in innerInstruction! &&
        innerInstruction.operands.map(({ instruction }) => program.instructions[instruction].id),
    ).toEqual(['uniform-a']);
    expect(reading).toMatchObject({ kind: 'vector-reading', selection: { projection: 'curl' } });
    expect(program.requests[3]?.outputUnits).toBe('radian');
    expect(program.roots[program.requests[3]!.nativeRoot]?.nativeOutput.nativeKind).toBe('vector');
    expect(
      program.instructions.some(
        (item) => item.kind === 'vector-reading' && String(item.selection.projection) === 'direction',
      ),
    ).toBe(false);
    expect('operands' in reading! && program.instructions[reading.operands[0].instruction].kind).toBe(
      'velocity-sum-reducer',
    );
    validateOrderedFieldProgram(program, admit(doc));
    expect(
      prepareFieldProgram(program, doc, createSpatialState(doc.root), []).descriptors.map(({ kind }) => kind),
    ).toContain('velocity-sum-reducer');
  });
  it('projects Direction from the exact named native vector port', () => {
    const doc = document([poissonGrid('poisson')]),
      direction: FieldRef = {
        object: 'poisson',
        kind: 'vector',
        output: 'named',
        name: 'field',
        derive: [{ op: 'direction' }],
      },
      program = plan(doc, [{ ref: direction, lattice: squareLattice(8) }]);
    expect(program.requests[0]?.outputUnits).toBe('radian');
    expect(program.roots[program.requests[0]!.nativeRoot]?.nativeSelection).toEqual({
      kind: 'vector',
      output: 'named',
      name: 'field',
    });
    expect(program.roots[program.requests[0]!.nativeRoot]?.nativeOutput.nativeKind).toBe('vector');
    validateOrderedFieldProgram(program, admit(doc));

    const wrongPort = structuredClone(program) as unknown as { requests: Array<Record<string, unknown>> };
    wrongPort.requests[0]!.selection = {
      kind: 'scalar',
      output: 'named',
      name: 'flux',
      projection: 'direction',
    };
    expect(() => validateOrderedFieldProgram(wrongPort as unknown as typeof program, admit(doc))).toThrow(
      /mismatched|requested|native|output/i,
    );
  });
  it('lowers all 31 existing converted scenes into one validated scalar program shape', () => {
    expect(scenePresets).toHaveLength(31);
    for (const scene of scenePresets) {
      const converted = convertSceneDefinition(createScene(scene.id, 123));
      const doc = document([converted.root]);
      const program = plan(doc, [{ ref: converted.scalarOutput, lattice: squareLattice(64) }]);
      expect(program.roots).toHaveLength(1);
      expect(program.roots[0].nativeOutput).toEqual({ nativeKind: 'scalar', units: 'dimensionless' });
      expect(program.requests[0].outputUnits).toBe('dimensionless');
      expect(program.instructions.filter((entry) => entry.kind === 'native-scalar')).toHaveLength(
        leafCount(converted.root),
      );
      expect(() => validateOrderedFieldProgram(program, admit(doc))).not.toThrow();
    }
  });

  it('builds one ordered mixed program and keeps projected roots mapped to one native complex output', () => {
    const vectorOrg = group('$vector-org', [vector('wind')]);
    const coherent = group('$coherent', [orbital('orbital-a'), orbital('orbital-b')], {
      kind: 'coherent-amplitude',
      units: 'a0^-3/2',
    });
    const incoherent = group('$incoherent', [wave('wave-a'), wave('wave-b', 'radial')], {
      kind: 'incoherent-density',
      units: 'dimensionless',
    });
    const doc = document([
      scalarAggregate([scalar('native'), painted('brush'), scalar('custom', 'custom')]),
      vectorOrg,
      coherent,
      incoherent,
    ]);
    const program = plan(doc, [
      { ref: scalarRef('$scalar'), lattice: squareLattice(23) },
      {
        ref: { object: 'wind', output: 'velocity', meaning: 'velocity' },
        lattice: squareLattice(17),
      },
      { ref: { object: '$coherent', output: 'amplitude' }, lattice: squareLattice(19) },
      {
        ref: { object: '$coherent', output: 'amplitude', derive: [{ op: 'density' }] },
        lattice: squareLattice(19),
      },
      {
        ref: { object: '$coherent', output: 'amplitude', derive: [{ op: 'phase' }] },
        lattice: squareLattice(19),
      },
      { ref: { object: '$incoherent', output: 'density' }, lattice: squareLattice(21) },
    ]);
    expect(program.roots.map((root) => [root.object, root.lattice.nx, root.nativeOutput])).toEqual([
      ['$scalar', 23, { nativeKind: 'scalar', units: 'dimensionless' }],
      ['wind', 17, { nativeKind: 'vector', units: 'world/scene-second' }],
      ['$coherent', 19, { nativeKind: 'complex', units: 'a0^-3/2' }],
      ['$incoherent', 21, { nativeKind: 'scalar', units: 'dimensionless' }],
    ]);
    expect(program.requests.slice(2, 5).map((item) => item.nativeRoot)).toEqual([2, 2, 2]);
    expect(program.requests.slice(2, 5).map((item) => item.outputUnits)).toEqual([
      'a0^-3/2',
      'a0^-3',
      'radian',
    ]);
    expect(program.instructions.find((item) => item.id === '$scalar')?.kind).toBe('scalar-reducer');
    const scalarInstruction = program.instructions.find(
      (item): item is Extract<typeof item, { kind: 'scalar-reducer' }> =>
        item.id === '$scalar' && item.kind === 'scalar-reducer',
    );
    expect(scalarInstruction?.operands.map((op) => program.instructions[op.instruction].id)).toEqual([
      'native',
      'brush',
      'custom',
    ]);
    expect(program.instructions.find((item) => item.id === 'brush')).toMatchObject({
      kind: 'resident-input',
      inputKind: 'painted',
      sampleLayout: 'authored-field',
    });
    expect(program.instructions.find((item) => item.id === 'custom')).toMatchObject({
      kind: 'resident-input',
      inputKind: 'custom',
      sampleLayout: 'common-lattice',
      customCode: 'return x;',
    });
    expect(program.instructions.some((item) => item.id === '$vector-org')).toBe(false);
  });

  it('preserves all scalar reducers and typed child projection units', () => {
    for (const method of ['sum', 'subtract', 'mean', 'max', 'min', 'product', 'rss'] as const) {
      const doc = document([scalarAggregate([scalar('a'), scalar('b')], method)]);
      const program = plan(doc, [{ ref: scalarRef('$scalar'), lattice: squareLattice(8) }]);
      expect(program.instructions.find((item) => item.id === '$scalar')?.kind).toBe('scalar-reducer');
    }
    const density = group('$scalar', [orbital('orbital-a'), orbital('orbital-b')], {
      kind: 'scalar',
      method: 'sum',
      units: 'a0^-3',
      gain: 0.5,
      offset: 0.25,
      childOutputs: Object.fromEntries(
        ['orbital-a', 'orbital-b'].map((id) => [
          id,
          { output: 'amplitude' as const, derive: [{ op: 'density' as const }] },
        ]),
      ),
    });
    const doc = document([density]);
    const program = plan(doc, [{ ref: scalarRef('$scalar'), lattice: squareLattice(8) }]);
    const densityReducer = program.instructions.find(
      (item): item is Extract<typeof item, { kind: 'scalar-reducer' }> =>
        item.id === '$scalar' && item.kind === 'scalar-reducer',
    );
    expect(program.roots[0].nativeOutput).toEqual({ nativeKind: 'scalar', units: 'a0^-3' });
    expect(densityReducer?.operands.map((item) => item.selection)).toEqual([
      { kind: 'scalar', output: 'amplitude', projection: 'density' },
      { kind: 'scalar', output: 'amplitude', projection: 'density' },
    ]);

    const influence = group('$influence', [orbital('influence-orbital')], {
      kind: 'scalar',
      method: 'sum',
      units: 'dimensionless',
      gain: 1,
      offset: 0,
      childOutputs: {
        'influence-orbital': { output: 'amplitude', derive: [{ op: 'density-influence' }] },
      },
    });
    const influenceProgram = plan(document([influence]), [
      { ref: scalarRef('$influence'), lattice: squareLattice(8) },
    ]);
    const influenceReducer = influenceProgram.instructions.find(
      (item): item is Extract<typeof item, { kind: 'scalar-reducer' }> =>
        item.id === '$influence' && item.kind === 'scalar-reducer',
    );
    expect(influenceReducer?.operands[0]?.selection).toEqual({
      kind: 'scalar',
      output: 'amplitude',
      projection: 'density-influence',
    });
    expect(influenceReducer?.operands[0]?.selectedOutput).toEqual({
      nativeKind: 'scalar',
      units: 'dimensionless',
    });

    const phaseGroup = group('$scalar', [wave('phase-wave')], {
      kind: 'scalar',
      method: 'sum',
      units: 'radian',
      gain: 1,
      offset: 0,
      childOutputs: { 'phase-wave': { output: 'amplitude', derive: [{ op: 'phase' }] } },
    });
    const phaseProgram = plan(document([phaseGroup]), [
      { ref: scalarRef('$scalar'), lattice: squareLattice(8) },
    ]);
    expect(phaseProgram.roots[0].nativeOutput.units).toBe('radian');
    expect(
      phaseProgram.instructions.find(
        (item): item is Extract<typeof item, { kind: 'scalar-reducer' }> =>
          item.id === '$scalar' && item.kind === 'scalar-reducer',
      )?.operands[0].selectedOutput,
    ).toEqual({ nativeKind: 'scalar', units: 'radian' });
  });

  it('selects only enabled supported wave leaves and records scalar ancestor gain instructions', () => {
    const doc = document([
      scalarAggregate([
        scalar('ordinary', 'blob'),
        scalar('plane', 'wave', true, 2, 17),
        group('negative-parent', [scalar('radial', 'radialWave', true, -3, -11)], {
          kind: 'scalar',
          method: 'sum',
          units: 'dimensionless',
          gain: -0.25,
          offset: 23,
        }),
        group(
          'disabled-parent',
          [scalar('hidden', 'reverseWave')],
          { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
          false,
        ),
      ]),
    ]);
    const admitted = admit(doc),
      program = plan(doc, [{ ref: scalarRef('$scalar'), lattice: squareLattice(8) }]),
      diagnostics = prepareFieldWavePhaseDiagnostics(doc, admitted, program, 0),
      groupIds = (indices: readonly number[]) => indices.map((index) => program.instructions[index].id);
    expect(diagnostics.members.map((member) => member.object)).toEqual(['plane', 'radial']);
    expect(groupIds(diagnostics.members[0]!.groupInstructions)).toEqual(['$scalar']);
    expect(groupIds(diagnostics.members[1]!.groupInstructions)).toEqual(['$scalar', 'negative-parent']);
  });

  it('deduplicates roots by native selection and lattice, while numeric edits stay out of topology', () => {
    const doc = document([
      scalarAggregate([scalar('native')]),
      group('$coherent', [orbital('orbital')], { kind: 'coherent-amplitude', units: 'a0^-3/2' }),
    ]);
    const request = { object: '$coherent', output: 'amplitude' } as const;
    const program = plan(doc, [
      { ref: request, lattice: squareLattice(16) },
      {
        ref: { object: '$coherent', output: 'amplitude', derive: [{ op: 'density' }] },
        lattice: squareLattice(16),
      },
      {
        ref: { object: '$coherent', output: 'amplitude', derive: [{ op: 'phase' }] },
        lattice: squareLattice(16),
      },
      { ref: request, lattice: { ...squareLattice(16), i0: 1 } },
    ]);
    expect(program.roots.filter((root) => root.object === '$coherent')).toHaveLength(2);
    expect(program.requests.map((item) => item.nativeRoot)).toEqual([0, 0, 0, 1]);

    const original = document([scalarAggregate([scalar('stable', 'blob', true, 1, 0)])]);
    const changedNumeric = document([scalarAggregate([scalar('stable', 'blob', true, 2, -0.75)])]);
    const first = plan(original, [{ ref: scalarRef('$scalar'), lattice: squareLattice(16) }]);
    const second = plan(changedNumeric, [{ ref: scalarRef('$scalar'), lattice: squareLattice(16) }]);
    expect(second.instructions).toEqual(first.instructions);
    expect(
      prepareFieldProgram(
        second,
        changedNumeric,
        createSpatialState(changedNumeric.root),
        [],
      ).descriptors.find((item) => item.id === 'stable'),
    ).not.toEqual(
      prepareFieldProgram(first, original, createSpatialState(original.root), []).descriptors.find(
        (item) => item.id === 'stable',
      ),
    );
    const changedTopology = document([scalarAggregate([scalar('stable', 'ring', true, 1, 0)])]);
    expect(
      plan(changedTopology, [{ ref: scalarRef('$scalar'), lattice: squareLattice(16) }]).instructions,
    ).not.toEqual(first.instructions);
  });

  it('uses job-specific invocation and output prefix spans for different root sample counts', () => {
    const doc = document([scalarAggregate([scalar('density')]), vector('wind')]);
    const program = plan(doc, [
      {
        ref: { object: 'wind', output: 'velocity', meaning: 'velocity' },
        lattice: squareLattice(16),
      },
      { ref: scalarRef('$scalar'), lattice: squareLattice(23) },
    ]);
    expect(program.roots.map((root) => [root.sampleOffset, root.sampleCount])).toEqual([
      [0, 256],
      [256, 529],
    ]);
    expect(
      program.jobs.map((job) => [job.nativeRoot, job.lattice.nx, job.invocationOffset, job.invocationCount]),
    ).toEqual([
      [0, 16, 0, 256],
      [1, 23, 256, 529],
    ]);
    expect(program.jobs[1].closure).toEqual(program.roots[1].closure);
    expect(program.closure).toContain(program.instructions.findIndex((item) => item.id === 'density'));
  });

  it('preserves disabled-first subtraction as a native typed zero and omits disabled descendants', () => {
    const doc = document([
      scalarAggregate([scalar('off-first', 'blob', false), scalar('on-second')], 'subtract'),
      group('off-group', [scalar('hidden')], null, false),
    ]);
    const program = plan(doc, [{ ref: scalarRef('$scalar'), lattice: squareLattice(32) }]);
    const zeroIndex = program.instructions.findIndex((item) => item.kind === 'typed-zero');
    expect(program.instructions[zeroIndex]).toMatchObject({
      id: 'off-first',
      output: { nativeKind: 'scalar', units: 'dimensionless' },
      nativeSelection: { kind: 'scalar', output: 'value' },
    });
    expect(program.instructions.some((item) => item.id === 'hidden' || item.id === 'off-group')).toBe(false);
    const subtract = program.instructions.find(
      (item): item is Extract<typeof item, { kind: 'scalar-reducer' }> =>
        item.id === '$scalar' && item.kind === 'scalar-reducer',
    );
    expect(subtract?.operands[0].instruction).toBe(zeroIndex);
  });

  it('prepares shared dynamic frames and numeric family data while leaving topology independent', () => {
    const doc = document([
      scalarAggregate([scalar('native')]),
      wave('wave'),
      vector('wind'),
      orbital('orbital'),
    ]);
    const program = plan(doc, [
      { ref: scalarRef('$scalar'), lattice: squareLattice(32) },
      { ref: { object: 'wave', output: 'amplitude' }, lattice: squareLattice(32) },
      {
        ref: { object: 'wind', output: 'velocity', meaning: 'velocity' },
        lattice: squareLattice(32),
      },
      { ref: { object: 'orbital', output: 'amplitude' }, lattice: squareLattice(32) },
    ]);
    const initial = createSpatialState(doc.root);
    const moved: SpatialRuntimeState = {
      ...initial,
      time: 2.5,
      poses: {
        ...initial.poses,
        native: { ...initial.poses.native, frame: { x: 0.3, y: 0.7, size: 0.6, rotation: 0.4 } },
      },
    };
    const a = prepareFieldProgram(program, doc, initial, []),
      b = prepareFieldProgram(program, doc, moved, []);
    expect(b.program.instructions).toEqual(a.program.instructions);
    expect(b.descriptors.find((item) => item.id === 'native')).toMatchObject({
      kind: 'native-scalar',
      time: 2.5,
      gain: 1,
      offset: 0,
      softness: 0.2,
      frame: { x: 0.3, y: 0.7, size: 0.6, rotation: 0.4 },
    });
    expect(b.descriptors.find((item) => item.id === 'wave')).toMatchObject({
      kind: 'complex-wave',
      sceneTime: 2.5,
      coefficient: [0.75, -0.25],
      wavenumber: 2.5,
      angularFrequency: 0.8,
    });
    expect(b.descriptors.find((item) => item.id === 'orbital')).toMatchObject({
      kind: 'complex-orbital',
      modelTime: 3.75,
      producer: { kind: 'orbital', modelTimeRate: 1.5, slice: { bohrPerLocalUnit: 16 } },
    });
    expect(b.descriptors.find((item) => item.id === 'wind')).toMatchObject({
      kind: 'vector',
      strength: 1.2,
      scale: 0.8,
      seed: 123,
    });
    const orbitalNode = (doc.root.children[1] as FieldGroupDefinition).children.find(
      (item) => item.id === 'orbital',
    ) as Extract<FieldObjectDefinition, { kind: 'complex-field' }>;
    const orbitalDescriptor = b.descriptors.find((item) => item.kind === 'complex-orbital');
    expect(orbitalDescriptor?.producer).not.toBe(orbitalNode.producer);
  });

  it('binds resident input by job and sample layout without scanning inactive or painted arrays', () => {
    const custom = {
      ...scalar('custom', 'custom'),
      frame: { x: 0.75, y: 0.5, size: 0.3, rotation: 0.7 },
    };
    const doc = document([scalarAggregate([painted('brush'), custom])]);
    const index = admit(doc),
      inactivePaint = doc.root.children[0] as ScalarFieldObject;
    Object.defineProperty(inactivePaint.producer, 'values', {
      get() {
        throw Error('inactive painted values scanned');
      },
    });
    const program = createOrderedFieldProgram(doc, index, [
      { ref: scalarRef('$scalar'), lattice: squareLattice(32) },
    ]);
    const state = createSpatialState(doc.root);
    const prepared = prepareFieldProgram(program, doc, state, [
      { id: 'brush', wordOffset: 4, samples: 2 },
      { id: 'custom', wordOffset: 20, samples: 32 },
    ]);
    expect(
      prepared.residentInputs.map((input) => [
        input.id,
        input.samples,
        input.wordOffset,
        input.dimensions,
        input.outside,
      ]),
    ).toEqual([
      ['brush', 2, 4, [2, 2], 'unavailable'],
      ['custom', 32, 20, [32, 32], 'unavailable'],
    ]);
    expect(prepared.residentInputs[0].frame).toEqual(state.poses.brush.frame);
    expect(prepared.residentInputs[1].frame).toEqual(identityCompositionFrame);
    expect(prepared.residentInputs[1].frame).not.toEqual(state.poses.custom.frame);
  });
});
