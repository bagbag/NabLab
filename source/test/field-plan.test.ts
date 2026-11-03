import { describe, expect, it } from 'vite-plus/test';

import type { CompositionFrame } from '../composition';
import { identityOrbitalOrientation, xyOrbitalSlice } from '../model/complex-field';
import {
  fieldOutputUnits,
  validateFieldDocument,
  type ExperimentReferences,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../model/field-document';
import type { FieldRef } from '../model/field-output';
import { scalarObjectDefaults } from '../model/scalar-document';
import { convertSceneDefinition } from '../model/scene-document';
import {
  createOrderedFieldProgram,
  prepareFieldWavePhaseDiagnostics,
  prepareFieldProgram,
  validateOrderedFieldProgram,
} from '../runtime/field-plan';
import { createSpatialState, type SpatialRuntimeState } from '../runtime/spatial-state';
import { createScene, scenePresets } from '../scenes';

const frame = { x: 0.5, y: 0.5, size: 1, rotation: 0 } as const;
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
    { kind: 'scalar', method, units: 'legacy-value', gain: 0.75, offset: 0.125 },
    enabled,
  );
const orbital = (id: string, coefficient: readonly [number, number] = [1, 0]): FieldObjectDefinition => ({
  ...base(id),
  kind: 'complex-field',
  producer: {
    kind: 'orbital',
    terms: [{ n: 2, l: 1, m: 0, coefficient }],
    slice: xyOrbitalSlice,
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
  tracers: { tracerCount: 256, seed: 5, lifetime: 8, boundary: 'wrap', substeps: 4 },
});
const defaultRefs: ExperimentReferences = {
  painted: '$painted',
  living: '$living',
  scalarAggregate: '$scalar',
};
function document(livingChildren: readonly FieldObjectDefinition[], scalarId = '$scalar'): FieldDocument {
  const paint = {
    ...base('$painted'),
    kind: 'field' as const,
    gain: 1,
    offset: 0,
    producer: { kind: 'painted' as const, samples: 2, values: [0, 1, 1, 0] },
  };
  return {
    format: 'field-explorer',
    version: 2,
    root: group('$document', [paint, group('$living', livingChildren)], null),
  };
}
function refsFor(scalarAggregate = '$scalar'): ExperimentReferences {
  return { ...defaultRefs, scalarAggregate };
}
function admit(doc: FieldDocument, refs = defaultRefs) {
  return validateFieldDocument(doc, refs);
}
function plan(
  doc: FieldDocument,
  requested: readonly Readonly<{ ref: FieldRef; samples: number; frame: CompositionFrame }>[],
  validationLattice: Readonly<{ samples: number; frame: CompositionFrame }> | undefined,
  active: 'painted' | 'living' = 'living',
  refs = defaultRefs,
  changedProducerIds?: readonly string[],
) {
  return createOrderedFieldProgram(
    doc,
    admit(doc, refs),
    refs,
    active,
    requested,
    validationLattice,
    changedProducerIds,
  );
}
const scalarRef = (object: string): FieldRef => ({ object, kind: 'scalar', output: 'value' });
function leafCount(node: FieldObjectDefinition): number {
  return node.kind === 'group' ? node.children.reduce((n, child) => n + leafCount(child), 0) : 1;
}

describe('production mixed field plan', () => {
  it('lowers an explicitly selected leaf without inventing an aggregate for an organization-only experiment', () => {
    const refs: ExperimentReferences = { ...defaultRefs, scalarAggregate: null };
    const doc = document([group('organization', [scalar('a'), scalar('b')])]);
    const requested = [{ ref: scalarRef('a'), samples: 17, frame }];
    const program = plan(doc, requested, { samples: 17, frame }, 'living', refs, ['b']);
    expect(program.instructions.map((instruction) => instruction.id)).toContain('a');
    expect(program.instructions.map((instruction) => instruction.id)).toContain('b');
    expect(program.instructions.map((instruction) => instruction.id)).not.toContain('organization');
    expect(program.requests[0].object).toBe('a');
    expect(() => plan(doc, requested, { samples: 17, frame }, 'living', refs, ['$painted'])).toThrow(
      /outside.*living/,
    );
  });
  it('lowers all 23 existing converted scenes into one validated scalar program shape', () => {
    expect(scenePresets).toHaveLength(23);
    for (const scene of scenePresets) {
      const converted = convertSceneDefinition(createScene(scene.id, 123));
      const refs = refsFor(converted.root.id),
        doc = document([converted.root], converted.root.id);
      const program = plan(
        doc,
        [{ ref: converted.scalarOutput, samples: 64, frame }],
        { samples: 64, frame },
        'living',
        refs,
      );
      expect(program.roots).toHaveLength(1);
      expect(program.roots[0].nativeOutput).toEqual({ nativeKind: 'scalar', units: 'legacy-value' });
      expect(program.requests[0].outputUnits).toBe('legacy-value');
      expect(program.instructions.filter((entry) => entry.kind === 'native-scalar')).toHaveLength(
        leafCount(converted.root),
      );
      expect(() => validateOrderedFieldProgram(program, admit(doc, refs))).not.toThrow();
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
    const program = plan(
      doc,
      [
        { ref: scalarRef('$scalar'), samples: 23, frame },
        {
          ref: { object: 'wind', kind: 'vector', output: 'velocity', meaning: 'velocity' },
          samples: 17,
          frame,
        },
        { ref: { object: '$coherent', kind: 'complex', output: 'amplitude' }, samples: 19, frame },
        {
          ref: { object: '$coherent', kind: 'scalar', output: 'amplitude', projection: { kind: 'density' } },
          samples: 19,
          frame,
        },
        {
          ref: { object: '$coherent', kind: 'scalar', output: 'amplitude', projection: { kind: 'phase' } },
          samples: 19,
          frame,
        },
        { ref: { object: '$incoherent', kind: 'scalar', output: 'density' }, samples: 21, frame },
      ],
      { samples: 64, frame },
    );
    expect(program.roots.map((root) => [root.object, root.samples, root.nativeOutput])).toEqual([
      ['$scalar', 23, { nativeKind: 'scalar', units: 'legacy-value' }],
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
      const program = plan(doc, [{ ref: scalarRef('$scalar'), samples: 8, frame }], { samples: 8, frame });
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
          { kind: 'scalar' as const, output: 'amplitude' as const, projection: { kind: 'density' as const } },
        ]),
      ),
    });
    const doc = document([density]);
    const program = plan(doc, [{ ref: scalarRef('$scalar'), samples: 8, frame }], { samples: 8, frame });
    const densityReducer = program.instructions.find(
      (item): item is Extract<typeof item, { kind: 'scalar-reducer' }> =>
        item.id === '$scalar' && item.kind === 'scalar-reducer',
    );
    expect(program.roots[0].nativeOutput).toEqual({ nativeKind: 'scalar', units: 'a0^-3' });
    expect(densityReducer?.operands.map((item) => item.selection)).toEqual([
      { kind: 'scalar', output: 'amplitude', projection: 'density' },
      { kind: 'scalar', output: 'amplitude', projection: 'density' },
    ]);

    const phaseGroup = group('$scalar', [wave('phase-wave')], {
      kind: 'scalar',
      method: 'sum',
      units: 'radian',
      gain: 1,
      offset: 0,
      childOutputs: { 'phase-wave': { kind: 'scalar', output: 'amplitude', projection: { kind: 'phase' } } },
    });
    const phaseProgram = plan(document([phaseGroup]), [{ ref: scalarRef('$scalar'), samples: 8, frame }], {
      samples: 8,
      frame,
    });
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
          units: 'legacy-value',
          gain: -0.25,
          offset: 23,
        }),
        group(
          'disabled-parent',
          [scalar('hidden', 'reverseWave')],
          { kind: 'scalar', method: 'sum', units: 'legacy-value', gain: 1, offset: 0 },
          false,
        ),
      ]),
    ]);
    const admitted = admit(doc),
      program = plan(doc, [{ ref: scalarRef('$scalar'), samples: 8, frame }], { samples: 8, frame }),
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
    const alternateFrame = { ...frame, x: 0.6 };
    const request = { object: '$coherent', kind: 'complex', output: 'amplitude' } as const;
    const program = plan(
      doc,
      [
        { ref: request, samples: 16, frame },
        {
          ref: { object: '$coherent', kind: 'scalar', output: 'amplitude', projection: { kind: 'density' } },
          samples: 16,
          frame,
        },
        {
          ref: { object: '$coherent', kind: 'scalar', output: 'amplitude', projection: { kind: 'phase' } },
          samples: 16,
          frame,
        },
        { ref: request, samples: 16, frame: alternateFrame },
      ],
      { samples: 64, frame },
    );
    expect(program.roots.filter((root) => root.object === '$coherent')).toHaveLength(2);
    expect(program.requests.map((item) => item.nativeRoot)).toEqual([0, 0, 0, 1]);

    const original = document([scalarAggregate([scalar('stable', 'blob', true, 1, 0)])]);
    const changedNumeric = document([scalarAggregate([scalar('stable', 'blob', true, 2, -0.75)])]);
    const first = plan(original, [{ ref: scalarRef('$scalar'), samples: 16, frame }], { samples: 16, frame });
    const second = plan(changedNumeric, [{ ref: scalarRef('$scalar'), samples: 16, frame }], {
      samples: 16,
      frame,
    });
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
      plan(changedTopology, [{ ref: scalarRef('$scalar'), samples: 16, frame }], { samples: 16, frame })
        .instructions,
    ).not.toEqual(first.instructions);
  });

  it('uses job-specific invocation and output prefix spans for different root sample counts', () => {
    const doc = document([scalarAggregate([scalar('density')]), vector('wind')]);
    const program = plan(
      doc,
      [
        {
          ref: { object: 'wind', kind: 'vector', output: 'velocity', meaning: 'velocity' },
          samples: 16,
          frame,
        },
        { ref: scalarRef('$scalar'), samples: 23, frame },
      ],
      { samples: 32, frame },
    );
    expect(program.roots.map((root) => [root.sampleOffset, root.sampleCount])).toEqual([
      [0, 256],
      [256, 529],
    ]);
    expect(
      program.jobs.map((job) => [job.nativeRoot, job.samples, job.invocationOffset, job.invocationCount]),
    ).toEqual([
      [0, 16, 0, 256],
      [1, 23, 256, 529],
      [undefined, 32, 785, 1024],
    ]);
    expect(program.jobs[1].validationEntries).toEqual(program.roots[1].validationEntries);
    expect(program.validationEntries).toContain(
      program.instructions.findIndex((item) => item.id === 'density'),
    );
    expect(program.roots.map((root) => root.samples)).not.toContain(32);
  });

  it('emits explicit validation-only jobs for empty roots and fails closed without their lattice', () => {
    const doc = document([scalarAggregate([scalar('native')])]);
    expect(() => plan(doc, [], undefined)).toThrow(/explicit analysis lattice/);
    const program = plan(doc, [], { samples: 128, frame });
    expect(program.roots).toEqual([]);
    expect(program.requests).toEqual([]);
    expect(program.jobs).toHaveLength(1);
    expect(program.jobs[0]).toMatchObject({ samples: 128, invocationOffset: 0, invocationCount: 128 ** 2 });
    expect(program.jobs[0].nativeRoot).toBeUndefined();
    expect(program.validationEntries.length).toBeGreaterThan(0);
  });

  it('preserves disabled-first subtraction as a native typed zero and omits disabled descendants', () => {
    const doc = document([
      scalarAggregate([scalar('off-first', 'blob', false), scalar('on-second')], 'subtract'),
      group('off-group', [scalar('hidden')], null, false),
    ]);
    const program = plan(doc, [{ ref: scalarRef('$scalar'), samples: 32, frame }], { samples: 32, frame });
    const zeroIndex = program.instructions.findIndex((item) => item.kind === 'typed-zero');
    expect(program.instructions[zeroIndex]).toMatchObject({
      id: 'off-first',
      output: { nativeKind: 'scalar', units: 'legacy-value' },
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
    const program = plan(
      doc,
      [
        { ref: scalarRef('$scalar'), samples: 32, frame },
        { ref: { object: 'wave', kind: 'complex', output: 'amplitude' }, samples: 32, frame },
        {
          ref: { object: 'wind', kind: 'vector', output: 'velocity', meaning: 'velocity' },
          samples: 32,
          frame,
        },
        { ref: { object: 'orbital', kind: 'complex', output: 'amplitude' }, samples: 32, frame },
      ],
      { samples: 32, frame },
    );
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
    const program = createOrderedFieldProgram(
      doc,
      index,
      defaultRefs,
      'living',
      [{ ref: scalarRef('$scalar'), samples: 32, frame }],
      { samples: 32, frame },
    );
    const state = createSpatialState(doc.root),
      jobIndex = program.jobs.findIndex((job) => job.nativeRoot === 0);
    const prepared = prepareFieldProgram(program, doc, state, [
      { job: jobIndex, id: 'brush', wordOffset: 4, samples: 2 },
      { job: jobIndex, id: 'custom', wordOffset: 20, samples: 32 },
    ]);
    expect(
      prepared.residentInputs.map((input) => [
        input.job,
        input.id,
        input.samples,
        input.wordOffset,
        input.dimensions,
        input.outside,
      ]),
    ).toEqual([
      [jobIndex, 'brush', 2, 4, [2, 2], 'unavailable'],
      [jobIndex, 'custom', 32, 20, [32, 32], 'unavailable'],
    ]);
    expect(prepared.residentInputs[0].frame).toEqual(state.poses.brush.frame);
    expect(prepared.residentInputs[1].frame).toEqual(program.jobs[jobIndex].frame);
    expect(prepared.residentInputs[1].frame).not.toEqual(state.poses.custom.frame);
  });

  it('maps changed producer closure into a validation job and rejects foreign changed ids', () => {
    const doc = document([scalarAggregate([scalar('changed'), scalar('sibling')])]);
    const program = plan(
      doc,
      [{ ref: scalarRef('changed'), samples: 16, frame }],
      { samples: 64, frame },
      'living',
      defaultRefs,
      ['changed'],
    );
    const rootJob = program.jobs.find((job) => job.nativeRoot === 0)!;
    const validationJob = program.jobs.find((job) => job.nativeRoot === undefined)!;
    expect(rootJob.validationEntries).toEqual(program.roots[0].validationEntries);
    expect(validationJob.validationEntries).toContain(
      program.instructions.findIndex((item) => item.id === '$scalar'),
    );
    expect(() => plan(doc, [], { samples: 16, frame }, 'living', defaultRefs, ['outside'])).toThrow(
      /outside active/,
    );
  });

  it('validates enabled native replacement descendants and reductions without activating custom code or inactive branches', () => {
    const nativeReduction = group(
      'hidden-reduction',
      [scalar('hidden-native', 'blob', true, 2_000_000), scalar('hidden-sibling')],
      { kind: 'scalar', method: 'sum', units: 'legacy-value', gain: 1, offset: 0 },
    );
    const customReduction = group(
      'custom-reduction',
      [scalar('native-next-to-custom'), scalar('unactivated-reduction-input', 'custom')],
      { kind: 'scalar', method: 'sum', units: 'legacy-value', gain: 1, offset: 0 },
    );
    const doc = document([
      scalarAggregate([scalar('visible')]),
      group('organization', [nativeReduction, customReduction, scalar('unactivated-custom', 'custom')]),
    ]);
    const program = plan(
      doc,
      [{ ref: scalarRef('$scalar'), samples: 16, frame }],
      { samples: 64, frame },
      'living',
      defaultRefs,
      ['$living'],
    );
    const validationJob = program.jobs.find((job) => job.nativeRoot === undefined)!;
    const validationIds = validationJob.validationEntries.map((index) => program.instructions[index].id);
    expect(validationIds).toContain('hidden-native');
    expect(validationIds).toContain('hidden-reduction');
    expect(validationIds).toContain('native-next-to-custom');
    expect(validationIds).not.toContain('unactivated-custom');
    expect(validationIds).not.toContain('custom-reduction');
    expect(validationIds).not.toContain('unactivated-reduction-input');
    expect(validationIds).not.toContain('$painted');
  });

  it('resolves a changed organization-only group to enabled executable descendants and reductions', () => {
    const hiddenReduction = group('nested-reduction', [scalar('nested-native'), scalar('nested-sibling')], {
      kind: 'scalar',
      method: 'sum',
      units: 'legacy-value',
      gain: 1,
      offset: 0,
    });
    const doc = document([
      scalarAggregate([scalar('inactive-aggregate-child')], 'sum', false),
      group('organization', [hiddenReduction, vector('organization-vector')]),
    ]);
    const program = plan(doc, [], { samples: 32, frame }, 'living', defaultRefs, ['organization']);
    const validationIds = program.jobs.flatMap((job) =>
      job.validationEntries.map((index) => program.instructions[index].id),
    );
    expect(program.instructions.some((instruction) => instruction.id === 'organization')).toBe(false);
    expect(validationIds).toContain('nested-native');
    expect(validationIds).toContain('nested-reduction');
    expect(validationIds).toContain('organization-vector');
    expect(validationIds).not.toContain('inactive-aggregate-child');
  });
});
