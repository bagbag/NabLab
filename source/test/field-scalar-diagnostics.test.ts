import { expect, test } from 'vite-plus/test';

import type { CombineMethod } from '../field';
import { defaultOrbitalSlice, identityOrbitalOrientation } from '../model/complex-field';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../model/field-document';
import type { FieldRef } from '../model/field-output';
import { squareLattice } from '../model/lattice';
import { scalarObjectDefaults } from '../model/scalar-document';
import {
  createOrderedFieldProgram,
  prepareFieldProgram,
  prepareFieldScalarDiagnostics,
} from '../runtime/field-plan';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../runtime/field-wgsl';
import { fieldSelectionWgslValue } from '../runtime/field-wgsl';
import { createSpatialState } from '../runtime/spatial-state';

const leaf = (id: string, formula = 'blob', enabled = true): ScalarFieldObject => ({
  ...scalarObjectDefaults(id),
  motion: { mode: 'still' },
  enabled,
  kind: 'field',
  gain: -0.3,
  offset: 0.2,
  producer: { kind: 'influence', formula, code: formula === 'custom' ? 'return x-y;' : '', softness: 0.12 },
});
const group = (
  id: string,
  children: readonly FieldObjectDefinition[],
  gain: number | null = null,
  method: CombineMethod = 'sum',
  enabled = true,
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  motion: { mode: 'still' },
  enabled,
  kind: 'group',
  children,
  memberMotion: { mode: 'still' },
  aggregate: gain === null ? null : { kind: 'scalar', units: 'dimensionless', gain, offset: 0.4, method },
});
function fixture(
  children: readonly FieldObjectDefinition[],
  ref: FieldRef,
  aggregate: string | null = null,
  enabled = true,
) {
  const document: FieldDocument = {
    format: 'nablab',
    version: 3,
    root: group('document', [group('fields', children, null, 'sum', enabled)]),
  };
  const index = validateFieldDocument(document);
  const program = createOrderedFieldProgram(document, index, [{ ref, lattice: squareLattice(3) }]);
  const residentInputs = program.jobs.flatMap((job, jobIndex) =>
    job.closure.flatMap((instruction) => {
      const node = program.instructions[instruction];
      return node.kind === 'resident-input'
        ? [{ job: jobIndex, id: node.id, samples: node.inputKind === 'painted' ? 2 : 3, wordOffset: 0 }]
        : [];
    }),
  );
  const prepared = prepareFieldProgram(program, document, createSpatialState(document.root), residentInputs);
  return {
    document,
    index,
    program,
    prepared,
    membership: prepareFieldScalarDiagnostics(document, index, program, 0),
  };
}
const scalarRef = (object: string): FieldRef => ({ object, output: 'value' });

test('Source-color membership carries the compiled orbital density-influence edge through organization groups', () => {
  const orbital: FieldObjectDefinition = {
    ...scalarObjectDefaults('orbital'),
    kind: 'complex-field',
    producer: {
      kind: 'orbital',
      terms: [{ n: 1, l: 0, m: 0, coefficient: [1, 0] }],
      slice: defaultOrbitalSlice,
      orientation: identityOrbitalOrientation,
      modelTimeRate: 1,
    },
  };
  const converted = {
    ...group('converted', [orbital], 1),
    aggregate: {
      kind: 'scalar' as const,
      units: 'dimensionless' as const,
      gain: 1,
      offset: 0,
      method: 'sum' as const,
      childOutputs: {
        orbital: { output: 'amplitude', derive: [{ op: 'density-influence' }] } as const,
      },
    },
  };
  const organization = group('organization', [group('root', [converted], 1)], null),
    value = fixture([organization], scalarRef('root'), 'root');
  expect(value.membership).toMatchObject({ eligible: true });
  if (!value.membership.eligible) {
    throw Error(value.membership.reason);
  }
  expect(value.membership.members.map((member) => [member.object, member.selection])).toEqual([
    ['orbital', { kind: 'scalar', output: 'amplitude', projection: 'density-influence' }],
  ]);
  const display = prepareFieldDisplayWgsl(value.prepared, 0, value.membership);
  const diagnostics = display.scalarDiagnostics;
  expect(diagnostics?.eligible).toBe(true);
  if (!diagnostics?.eligible) {
    throw Error(diagnostics?.reason ?? 'Expected source-color diagnostics');
  }
  expect(fieldSelectionWgslValue(diagnostics.members[0]!.selection, '0.0', 'orbitalValue')).toBe(
    'fp_density(orbitalValue)',
  );
});

test('authored order and selected-subtree group paths ignore numeric reduction semantics', () => {
  for (const method of ['sum', 'subtract', 'mean', 'min', 'max', 'product', 'rss'] as const) {
    const root = group(
      'root',
      [
        leaf('a'),
        group('nested', [leaf('custom', 'custom'), leaf('b')], -2),
        leaf('disabled', 'blob', false),
      ],
      0.7,
      method,
    );
    const value = fixture([root], scalarRef('root'), 'root');
    expect(value.membership.eligible).toBe(true);
    if (!value.membership.eligible) {
      throw Error(value.membership.reason);
    }
    const names = (path: readonly number[]) => path.map((i) => value.program.instructions[i].id);
    expect(
      value.membership.members.map((member) => [member.object, names(member.groupInstructions)]),
    ).toEqual([
      ['a', ['root']],
      ['custom', ['root', 'nested']],
      ['b', ['root', 'nested']],
    ]);
    const display = prepareFieldDisplayWgsl(value.prepared, 0, value.membership);
    expect(display.scalarDiagnostics?.eligible).toBe(true);
    if (!display.scalarDiagnostics?.eligible) {
      throw Error('Expected eligible display diagnostics');
    }
    const floats = new Float32Array(display.params.buffer);
    expect(
      display.scalarDiagnostics.members.map((member) => member.groupGainWords.map((word) => floats[word])),
    ).toEqual([[Math.fround(0.7)], [Math.fround(0.7), -2], [Math.fround(0.7), -2]]);
    expect(display.params).toEqual(prepareFieldWgsl(value.prepared).params);
    expect(Object.isFrozen(display.scalarDiagnostics.members[1].groupGainWords)).toBe(true);
  }
});

test('preview excludes gains above selection while preserving enablement', () => {
  const root = {
    ...group('root', [group('selected', [leaf('a')], -2), leaf('hidden')], 0),
    frame: { x: 0.65, y: 0.4, size: 0.8, rotation: 0.2 },
  };
  const selected = fixture([root], scalarRef('selected'), 'root');
  expect(
    selected.membership.eligible &&
      selected.membership.members.map((member) =>
        member.groupInstructions.map((i) => selected.program.instructions[i].id),
      ),
  ).toEqual([['selected']]);
  const display = prepareFieldDisplayWgsl(selected.prepared, 0, selected.membership);
  expect(display.leaves.map((item) => item.object)).toEqual(['a']);
  const native = selected.prepared.descriptors.find((descriptor) => descriptor.id === 'a');
  expect(native && 'frame' in native ? native.frame : undefined).toEqual(root.frame);
  const direct = fixture([root], scalarRef('a'), 'root');
  expect(direct.membership.eligible && direct.membership.members[0].groupInstructions).toEqual([]);
  const disabled = fixture([root], scalarRef('a'), null, false);
  expect(disabled.membership.eligible && disabled.membership.members).toEqual([]);
});

test('empty offset-only roots and disabled unsupported branches have no contributors', () => {
  const empty = fixture([group('root', [], 0)], scalarRef('root'), 'root');
  expect(empty.membership.eligible && empty.membership.members).toEqual([]);
  const vector: FieldObjectDefinition = {
    ...scalarObjectDefaults('velocity'),
    enabled: false,
    kind: 'vector-field',
    producer: { kind: 'velocity', kernel: 'uniform', strength: 1, scale: 1, seed: 0 },
  };
  const container: FieldGroupDefinition = {
    ...group('root', [vector], 0),
    aggregate: {
      kind: 'scalar',
      units: 'world/scene-second',
      gain: 0,
      offset: 0.4,
      method: 'sum',
      childOutputs: { velocity: { output: 'velocity', derive: [{ op: 'magnitude' }] } },
    },
  };
  const value = fixture([container], scalarRef('root'), 'root');
  expect(value.membership.eligible && value.membership.members).toEqual([]);
});

test('enabled incompatible families reject attribution without dropping the valid scalar subset', () => {
  const vector: FieldObjectDefinition = {
    ...scalarObjectDefaults('velocity'),
    kind: 'vector-field',
    producer: { kind: 'velocity', kernel: 'uniform', strength: 1, scale: 1, seed: 0 },
  };
  const complex: FieldObjectDefinition = {
    ...scalarObjectDefaults('complex'),
    kind: 'complex-field',
    producer: {
      kind: 'complex-wave',
      geometry: 'plane',
      coefficient: [1, 0],
      wavenumber: 2,
      angularFrequency: 1,
    },
  };
  for (const unsupported of [
    vector,
    complex,
    { ...leaf('data'), producer: { kind: 'painted' as const, samples: 2, values: [0, 1, 1, 0] } },
  ]) {
    const childOutputs =
      unsupported.kind === 'vector-field'
        ? {
            [unsupported.id]: {
              output: 'velocity',
              derive: [{ op: 'magnitude' }],
            } as const,
          }
        : unsupported.kind === 'complex-field'
          ? {
              [unsupported.id]: {
                output: 'amplitude',
                derive: [{ op: 'density' }],
              } as const,
            }
          : undefined;
    const root = group('root', [leaf('valid'), unsupported], 0);
    // Keep units compatible with the selected projection; all children are rejected diagnostically before use.
    const only =
      unsupported.kind === 'field'
        ? root
        : {
            ...root,
            children: [unsupported],
            aggregate: {
              kind: 'scalar' as const,
              units:
                unsupported.kind === 'vector-field'
                  ? ('world/scene-second' as const)
                  : ('dimensionless' as const),
              gain: 0,
              offset: 0,
              method: 'sum' as const,
              childOutputs,
            },
          };
    const value = fixture([only], scalarRef('root'), 'root');
    expect(value.membership).toMatchObject({
      eligible: false,
      reason: expect.stringContaining(unsupported.id),
    });
    const display = prepareFieldDisplayWgsl(value.prepared, 0, value.membership);
    expect(display.scalarDiagnostics).toEqual({
      eligible: false,
      reason: value.membership.eligible ? '' : value.membership.reason,
    });
    expect(() => prepareFieldWgsl(value.prepared)).not.toThrow();
  }
  const coherent: FieldGroupDefinition = {
    ...group('coherent', []),
    aggregate: { kind: 'incoherent-density', units: 'dimensionless' },
  };
  const value = fixture([coherent], { object: coherent.id, output: 'density' });
  expect(value.membership).toMatchObject({ eligible: false, reason: expect.stringContaining('coherent') });
});

test('enabled coherent groups reject as a whole, and numeric gain edits only change packed words', () => {
  const coherent: FieldGroupDefinition = {
    ...group('coherent', []),
    aggregate: { kind: 'coherent-amplitude', units: 'dimensionless' },
  };
  const selected: FieldGroupDefinition = {
    ...group('root', [coherent], 1),
    aggregate: {
      kind: 'scalar',
      units: 'dimensionless',
      gain: 1,
      offset: 0,
      method: 'sum',
      childOutputs: { coherent: { output: 'amplitude', derive: [{ op: 'density' }] } },
    },
  };
  const unsupported = fixture([selected], scalarRef('root'), 'root');
  expect(unsupported.membership).toMatchObject({
    eligible: false,
    reason: expect.stringContaining('coherent'),
  });
  const value = fixture([group('root', [leaf('a')], -2)], scalarRef('root'), 'root');
  const first = prepareFieldDisplayWgsl(value.prepared, 0, value.membership);
  const changed = {
    ...value.prepared,
    descriptors: value.prepared.descriptors.map((descriptor) =>
      descriptor.kind === 'scalar-reducer' ? { ...descriptor, gain: 0.25 } : descriptor,
    ),
  };
  const second = prepareFieldDisplayWgsl(changed, 0, value.membership);
  expect(second.scalarDiagnostics).toEqual(first.scalarDiagnostics);
  expect(second.code).toBe(first.code);
  expect(second.code).toBe(prepareFieldDisplayWgsl(changed, 0).code);
  expect(second.params).not.toEqual(first.params);
  if (!second.scalarDiagnostics?.eligible) {
    throw Error('Expected eligible diagnostics');
  }
  const floats = new Float32Array(second.params.buffer);
  expect(second.scalarDiagnostics.members[0].groupGainWords.map((word) => floats[word])).toEqual([0.25]);
});

test('membership uses document order even when independent instructions are reordered', () => {
  const value = fixture([group('root', [leaf('a'), leaf('b')], 1)], scalarRef('root'), 'root');
  const instructions = value.program.instructions;
  const root = instructions[2];
  if (root.kind !== 'scalar-reducer') {
    throw Error('Expected scalar root');
  }
  const program = {
    ...value.program,
    instructions: [
      instructions[1],
      instructions[0],
      {
        ...root,
        operands: root.operands.map((operand) => ({ ...operand, instruction: 1 - operand.instruction })),
      },
    ],
  };
  const membership = prepareFieldScalarDiagnostics(value.document, value.index, program, 0);
  const prepared = prepareFieldProgram(program, value.document, createSpatialState(value.document.root), []);
  const display = prepareFieldDisplayWgsl(prepared, 0, membership);
  expect(display.leaves.map((item) => item.object)).toEqual(['b', 'a']);
  expect(
    display.scalarDiagnostics?.eligible &&
      display.scalarDiagnostics.members.map((item) => [item.object, item.leafIndex]),
  ).toEqual([
    ['a', 1],
    ['b', 0],
  ]);
  expect(() => prepareFieldDisplayWgsl(value.prepared, 0, membership)).toThrow(/root|program/);
});
