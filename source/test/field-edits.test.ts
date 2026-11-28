import { expect, test } from 'vite-plus/test';

import type { CompositionMotion } from '../composition.ts';
import { defaultMotionSettings, sourceFormulas, type CombineMethod } from '../field.ts';
import {
  defaultOrbitalModelTimeRate,
  identityOrbitalOrientation,
  defaultOrbitalSlice,
} from '../model/complex-field.ts';
import type { ComplexProducer } from '../model/complex-field.ts';
import {
  drivingEmitters,
  fieldGroupMemberMotion,
  livingGrids,
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
} from '../model/field-document.ts';
import {
  addGroupPlacement,
  addPlacement,
  applyFieldEdits,
  duplicateObjectsOperations,
  fieldEditCustomCodeTargets,
  fieldEditTargets,
  type FieldEditOperation,
} from '../model/field-edits.ts';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createFieldScene, createSpinScene } from '../model/field-scenes';
import { quantumSetupOverview } from '../model/quantum-setup-preset';
import { livingLimits, type ScalarProducer } from '../model/scalar-document.ts';
import type { SpatialObjectBase } from '../model/spatial-document.ts';
import { waveSetupOverview } from '../model/wave-setup-preset';

test('coherent orbital Setup writes both phase signs and refuses a changed member list', () => {
  const { document } = createFieldScene('orbital-bonding');
  const setup = {
    kind: 'apply-analytic-setup',
    targets: ['bond-orbitals', 'bond-a', 'bond-b'],
    subject: 'bond-orbitals',
    preset: 'complex/antibonding',
  } as const;
  const edited = applyFieldEdits(document, [setup]);
  const a = find(edited.document.root, 'bond-a');
  const b = find(edited.document.root, 'bond-b');
  expect(a).toMatchObject({ producer: { terms: [{ n: 1, l: 0, m: 0, coefficient: [1, 0] }] } });
  expect(b).toMatchObject({ producer: { terms: [{ n: 1, l: 0, m: 0, coefficient: [-1, 0] }] } });
  const undo = applyFieldEdits(edited.document, edited.inverse);
  expect(undo.document).toStrictEqual(document);
  expect(applyFieldEdits(undo.document, undo.inverse).document).toStrictEqual(edited.document);
  expect(() =>
    applyFieldEdits(document, [{ kind: 'set-enabled', targets: ['bond-b'], enabled: false }, setup]),
  ).toThrow(/active members changed/);
  if (b.kind !== 'complex-field' || b.producer.kind !== 'orbital') {
    throw Error('The bonding recipe needs a second orbital.');
  }
  const producer = b.producer;
  expect(() =>
    applyFieldEdits(document, [
      {
        kind: 'replace-complex-producer',
        target: b.id,
        producer: { ...producer, modelTimeRate: 2 },
      },
      setup,
    ]),
  ).toThrow(/same model time rate/);
});

test('Signed Setup retains ancestor settings and refuses a force beyond the actual descendant mass limit', () => {
  const { document, workspace } = createFieldScene('gravity-sandbox');
  const livingId = workspace.experiments.living;
  const outerId = workspace.experiments.scalarAggregate!;
  const living = find(document.root, livingId) as FieldGroupDefinition;
  const outer = find(living, outerId) as FieldGroupDefinition;
  const leaf = outer.children[0];
  if (leaf.kind !== 'field') {
    throw Error('The sandbox needs a source');
  }
  const inner: FieldGroupDefinition = {
    ...outer,
    id: 'nested-charges',
    memberMotion: { mode: 'inherit' },
    children: [{ ...leaf, gain: 1, motion: { mode: 'inherit' } }],
  };
  const start: FieldDocument = {
    ...document,
    root: {
      ...document.root,
      children: document.root.children.map((node) =>
        node.id === livingId
          ? {
              ...living,
              children: living.children.map((child) =>
                child.id === outerId
                  ? {
                      ...outer,
                      children: [inner],
                      memberMotion: {
                        mode: 'coulomb',
                        settings: { ...defaultMotionSettings, forceStrength: 1, mass: 0.005 },
                      },
                    }
                  : child,
              ),
            }
          : node,
      ),
    },
  };
  const changed = applyFieldEdits(start, [
    { kind: 'apply-analytic-setup', targets: [inner.id, leaf.id], subject: leaf.id, preset: 'signed/b' },
  ]);
  expect(fieldGroupMemberMotion(changed.document.root, inner.id)?.settings.bz).toBe(1);
  expect(find(changed.document.root, inner.id)).toMatchObject({
    memberMotion: { mode: 'inherit', overrides: { bz: 1 } },
  });
  const inherited = applyFieldEdits(changed.document, [
    {
      kind: 'patch-motion',
      targets: [outer.id],
      patch: { memberSettings: { damping: 0.25 } },
    },
  ]).document;
  expect(fieldGroupMemberMotion(inherited.root, inner.id)?.settings).toMatchObject({ bz: 1, damping: 0.25 });
  expect(() =>
    applyFieldEdits(inherited, [
      {
        kind: 'patch-motion',
        targets: [leaf.id],
        patch: { motion: { mode: 'inherit', overrides: { bz: 0.5 } } },
      },
      { kind: 'apply-analytic-setup', targets: [inner.id, leaf.id], subject: leaf.id, preset: 'signed/no-b' },
    ]),
  ).toThrow(/charge overrides a setting/);
  expect(() =>
    applyFieldEdits(inherited, [
      {
        kind: 'patch-motion',
        targets: [inner.id],
        patch: { memberSettings: { forceStrength: 3 } },
      },
    ]),
  ).toThrow(/turn-rate limit/);
  expect(applyFieldEdits(changed.document, changed.inverse).document).toStrictEqual(start);
});

test('Wave Setup resolves in edit order and Undo restores grid units and the emitter', () => {
  const { document: original, workspace } = createFieldScene('wifi-router');
  const [{ node: grid }] = livingGrids(original, workspace.experiments.living);
  const [emitter] = drivingEmitters(original.root, grid.grid.inputs.emitters?.object);
  const document = applyFieldEdits(original, [
    {
      kind: 'insert-object',
      parent: grid.grid.inputs.emitters!.object,
      object: {
        ...emitter,
        id: 'second-emitter',
        name: 'Second emitter',
        producer: { ...emitter.producer, frequency: 2 },
      },
    },
  ]).document;
  const prior = {
    kind: 'replace-complex-producer',
    target: emitter.id,
    producer: { ...emitter.producer, amplitude: [0.4, 0.2] as const },
  } as const;
  const edited = applyFieldEdits(document, [
    prior,
    {
      kind: 'apply-wave-setup',
      targets: [grid.id, emitter.id],
      preset: 'waves/sound-1k',
    },
  ]);
  const nextGrid = livingGrids(edited.document, workspace.experiments.living)[0].node;
  expect(nextGrid.grid.units).toBe('sound');
  expect(nextGrid.setupPresetId).toBe('waves/sound-1k');
  const after = drivingEmitters(edited.document.root, grid.grid.inputs.emitters?.object)[0].producer;
  expect(after.frequency).toBe(1000 / 1372);
  expect(after.amplitude).toEqual([0.4, 0.2]);
  expect(nextGrid.setupBoundTargetId).toBe(emitter.id);
  const restored = decodeFieldRecipe(encodeFieldRecipe(edited.document, workspace)).document;
  const restoredGrid = livingGrids(restored, workspace.experiments.living)[0].node;
  const comparison = waveSetupOverview(restored.root, restoredGrid, 'second-emitter');
  expect(comparison.emitter?.id).toBe('second-emitter');
  expect(comparison.applied).toMatchObject({ emitter: emitter.id, edited: false });
  const undo = applyFieldEdits(edited.document, edited.inverse);
  expect(undo.document).toStrictEqual(document);
  expect(applyFieldEdits(undo.document, undo.inverse).document).toStrictEqual(edited.document);
});

test('Quantum Setup reads the authored barrier and restores its strength and restart together', () => {
  const { document, workspace } = createFieldScene('quantum-tunnel');
  const [{ node: grid }] = livingGrids(document, workspace.experiments.living);
  expect(quantumSetupOverview(document, grid).height).toBe(16.25);
  const reflection = {
    kind: 'apply-quantum-setup',
    targets: [grid.id],
    preset: 'quantum/reflection',
  } as const;
  const narrow = {
    ...grid.grid,
    inputs: {
      ...grid.grid.inputs,
      potential: {
        ...grid.grid.inputs.potential!,
        mapping: { ...grid.grid.inputs.potential!.mapping, scale: 100 },
      },
    },
  };
  const staged = applyFieldEdits(document, [
    { kind: 'replace-grid', target: grid.id, grid: narrow },
    reflection,
  ]);
  const actual = livingGrids(staged.document, workspace.experiments.living)[0].node;
  const nearest = Math.round(0.5675 * narrow.size) / narrow.size;
  const expectedHeight = 100 * Math.min(nearest - 0.55, 0.585 - nearest);
  expect(actual.grid.params.momentumX).toBeCloseTo(Math.sqrt((2 * 0.3 * expectedHeight) / 0.0025));
  expect(staged.gridRestartIds).toEqual([grid.id]);
  const coarse = applyFieldEdits(document, [
    {
      kind: 'replace-grid',
      target: grid.id,
      grid: {
        ...grid.grid,
        size: 64,
        inputs: {
          ...grid.grid.inputs,
          potential: {
            ...grid.grid.inputs.potential!,
            mapping: { ...grid.grid.inputs.potential!.mapping, max: 1000 },
          },
        },
      },
    },
  ]);
  expect(() =>
    applyFieldEdits(coarse.document, [
      {
        kind: 'apply-quantum-setup',
        targets: [grid.id],
        preset: 'quantum/tunnelling',
      },
    ]),
  ).toThrow(/Raise Size.*six cells/);

  const free = applyFieldEdits(document, [
    {
      kind: 'apply-quantum-setup',
      targets: [grid.id, 'barrier'],
      preset: 'quantum/free',
    },
  ]);
  const freeGrid = livingGrids(free.document, workspace.experiments.living)[0].node;
  expect(freeGrid.setupBoundTargetId).toBe('barrier');
  expect(quantumSetupOverview(free.document, freeGrid).barrier?.gain).toBe(0);
  expect(free.gridRestartIds).toEqual([grid.id]);
  const undo = applyFieldEdits(free.document, free.inverse);
  expect(undo.document).toStrictEqual(document);
  expect(undo.gridRestartIds).toEqual([grid.id]);
  const hidden = applyFieldEdits(document, [{ kind: 'set-enabled', targets: ['barrier'], enabled: false }]);
  expect(() => applyFieldEdits(hidden.document, [reflection])).toThrow(/positive, static single-box/);
});

test('Quench clears an authored initial spin input and replays the local restart even when temperature matches', () => {
  const { document, workspace } = createSpinScene('spin-kt');
  const [{ node }] = livingGrids(document, workspace.experiments.living);
  const operation = (preset: string) => ({ kind: 'apply-grid-setup', target: node.id, preset }) as const;
  const cold = applyFieldEdits(document, [operation('spins/cold')]).document;
  const coldGrid = livingGrids(cold, workspace.experiments.living)[0].node.grid;
  const repeated = applyFieldEdits(cold, [operation('spins/quench')]);
  expect(repeated.gridRestartIds).toEqual([node.id]);
  const undo = applyFieldEdits(repeated.document, repeated.inverse);
  expect(undo.document).toStrictEqual(cold);
  expect(undo.gridRestartIds).toEqual([node.id]);
  expect(applyFieldEdits(undo.document, undo.inverse).gridRestartIds).toEqual([node.id]);

  const bound = applyFieldEdits(cold, [
    {
      kind: 'replace-grid',
      target: node.id,
      grid: {
        ...coldGrid,
        inputs: {
          ...coldGrid.inputs,
          initial: { object: coldGrid.inputs.temperature!.object, mapping: { scale: 1 } },
        },
      },
    },
  ]).document;
  const quenched = applyFieldEdits(bound, [operation('spins/quench')]);
  expect(
    livingGrids(quenched.document, workspace.experiments.living)[0].node.grid.inputs.initial,
  ).toBeUndefined();
  expect(applyFieldEdits(quenched.document, quenched.inverse).document).toStrictEqual(bound);
});

const still: CompositionMotion = { mode: 'still' };
const frame = { x: 0.5, y: 0.5, size: 1, rotation: 0 } as const;
const base = (id: string): SpatialObjectBase => ({
  id,
  name: id,
  enabled: true,
  frame,
  initialVelocity: { x: 0, y: 0 },
  motion: still,
});
const displayCode = (formula: string): string =>
  sourceFormulas.find((item) => item.id === formula)!.expression;

function fixture(paintValues: readonly number[] = [0, 1, 2, 3]): FieldDocument {
  const paint: FieldObjectDefinition = {
    ...base('paint'),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: paintValues },
  };
  const scalarLeaf: FieldObjectDefinition = {
    ...base('scalar-a'),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'influence', formula: 'blob', code: displayCode('blob'), softness: 0.12 },
    color: '#123456',
  };
  const scalarLeafB: FieldObjectDefinition = {
    ...base('scalar-b'),
    kind: 'field',
    gain: -2,
    offset: 0.3456789012345678,
    producer: { kind: 'influence', formula: 'cone', code: displayCode('cone'), softness: 0.2 },
    color: '#654321',
  };
  const scalarGroup: FieldGroupDefinition = {
    ...base('scalar'),
    kind: 'group',
    children: [scalarLeaf, scalarLeafB],
    memberMotion: { mode: 'inherit' },
    aggregate: { kind: 'scalar', method: 'sum' as CombineMethod, units: 'dimensionless', gain: 1, offset: 0 },
  };
  const vector: FieldObjectDefinition = {
    ...base('vector'),
    kind: 'vector-field',
    producer: { kind: 'velocity', kernel: 'uniform', strength: 1, scale: 1, seed: 17 },
  };
  const complex: FieldObjectDefinition = {
    ...base('complex'),
    kind: 'complex-field',
    producer: {
      kind: 'complex-wave',
      geometry: 'plane',
      coefficient: [1, 0],
      wavenumber: 1,
      angularFrequency: 0.5,
    },
  };
  const livingBranch: FieldGroupDefinition = {
    ...base('living-branch'),
    kind: 'group',
    children: [scalarGroup, vector, complex],
    memberMotion: still,
    aggregate: null,
  };
  const root: FieldGroupDefinition = {
    ...base('root'),
    kind: 'group',
    children: [paint, livingBranch],
    memberMotion: still,
    aggregate: null,
  };
  const document = { format: 'nablab', version: 2, root } as const;
  validateFieldDocument(document, { painted: 'paint', living: 'living-branch', scalarAggregate: 'scalar' });
  return document;
}

test('ordinary Add placement selects native Flow sums and keeps their group kind', () => {
  const document = fixture();
  const living = document.root.children[1] as FieldGroupDefinition;
  const flow = {
    ...base('flow-leaf'),
    kind: 'vector-field' as const,
    producer: { kind: 'velocity' as const, kernel: 'uniform' as const, strength: 1, scale: 1, seed: 1 },
  };
  const flowGroup: FieldGroupDefinition = {
    ...base('flow-group'),
    kind: 'group',
    children: [],
    memberMotion: { mode: 'still' },
    aggregate: { kind: 'velocity-sum' },
  };
  const withGroup = { ...living, children: [...living.children, flowGroup] };
  const badScalar = {
    ...find(document.root, 'scalar-a'),
    id: 'bad-scalar',
    name: 'bad-scalar',
    enabled: false,
  };
  expect(addPlacement(withGroup, [], flow)).toEqual({ parent: 'flow-group' });
  expect(addPlacement(withGroup, ['flow-group'], flow)).toEqual({ parent: 'flow-group' });
  expect(addGroupPlacement(flowGroup, ['flow-group'])).toEqual({
    parent: 'flow-group',
    aggregate: { kind: 'velocity-sum' },
  });
  const sourceDocument: FieldDocument = {
    ...document,
    root: { ...document.root, children: [document.root.children[0], withGroup] },
  };
  expect(
    find(
      applyFieldEdits(sourceDocument, [{ kind: 'insert-object', parent: 'flow-group', object: flow }])
        .document.root,
      'flow-group',
    ),
  ).toMatchObject({ aggregate: { kind: 'velocity-sum' }, children: [{ kind: 'vector-field' }] });
  expect(() =>
    applyFieldEdits(sourceDocument, [{ kind: 'insert-object', parent: 'flow-group', object: badScalar }]),
  ).toThrow(/incompatible/);
});

function find(root: FieldGroupDefinition, id: string): FieldObjectDefinition {
  if (root.id === id) {
    return root;
  }
  for (const child of root.children) {
    if (child.id === id) {
      return child;
    }
    if (child.kind === 'group') {
      try {
        return find(child, id);
      } catch {
        /* continue the fixture lookup */
      }
    }
  }
  throw new Error(`Missing fixture node ${id}`);
}

test('scalar and aggregate edits preserve precision, only requested properties, and untouched branch identities', () => {
  const document = fixture(),
    painted = document.root.children[0],
    living = document.root.children[1];
  const result = applyFieldEdits(document, [
    {
      kind: 'patch-scalar-values',
      targets: ['scalar-a', 'scalar-b'],
      patch: { gain: 0.12345678901234566, color: '#Aa22Cc' },
    },
    { kind: 'patch-scalar-aggregate', target: 'scalar', patch: { offset: -0.9876543210987654 } },
  ]);
  const leaf = find(result.document.root, 'scalar-a');
  const group = find(result.document.root, 'scalar');
  expect(leaf.kind).toBe('field');
  if (leaf.kind !== 'field') {
    throw new Error('Expected scalar field');
  }
  expect(leaf.gain).toBe(0.12345678901234566);
  expect(leaf.offset).toBe(0);
  expect(leaf.color).toBe('#Aa22Cc');
  const leafB = find(result.document.root, 'scalar-b');
  expect(leafB.kind).toBe('field');
  if (leafB.kind !== 'field') {
    throw new Error('Expected second scalar field');
  }
  expect(leafB.gain).toBe(0.12345678901234566);
  expect(leafB.offset).toBe(0.3456789012345678);
  expect(leafB.producer.kind).toBe('influence');
  expect(leafB.color).toBe('#Aa22Cc');
  expect(group.kind).toBe('group');
  if (group.kind !== 'group' || group.aggregate?.kind !== 'scalar') {
    throw new Error('Expected scalar aggregate');
  }
  expect(group.aggregate.method).toBe('sum');
  expect(group.aggregate.gain).toBe(1);
  expect(group.aggregate.offset).toBe(-0.9876543210987654);
  expect(result.document.root.children[0]).toBe(painted);
  expect(result.document.root.children[1]).not.toBe(living);
  expect(result.recompileIds).toEqual([]);
  expect(result.revalidateAggregateIds).toEqual(['scalar']);
});

test('a scalar reducer method change marks the affected aggregate for recompilation and validation', () => {
  const result = applyFieldEdits(fixture(), [
    { kind: 'patch-scalar-aggregate', target: 'scalar', patch: { method: 'max' } },
  ]);
  expect(result.recompileIds).toEqual(['scalar']);
  expect(result.revalidateAggregateIds).toEqual(['scalar']);
});

test('spatial transform edits assign exact frame and path centers with a deep exact inverse', () => {
  const document = fixture(),
    scalar = find(document.root, 'scalar-a');
  if (scalar.kind !== 'field') {
    throw new Error('Expected scalar field');
  }
  const addPaths = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.id === 'scalar-a') {
      return {
        ...node,
        orbit: {
          cx: 0.12345678901234566,
          cy: 0.7654321098765432,
          rx: 0.2,
          ry: 0.3,
          angle: 0.4,
          phase: 0.5,
          speed: 0.6,
        },
        wander: { cx: 0.23456789012345677, cy: 0.6543210987654321, inner: 0.05, outer: 0.2, rate: 0.8 },
      };
    }
    return node.kind === 'group' ? { ...node, children: node.children.map(addPaths) } : node;
  };
  const original = {
    ...document,
    root: addPaths(document.root) as FieldGroupDefinition,
  } as FieldDocument;
  const forward: FieldEditOperation[] = [
    {
      kind: 'patch-spatial-transform',
      target: 'scalar-a',
      patch: {
        frame: { x: 0.8123456789012345, size: 1.25 },
        orbitCenter: { cx: 0.9876543210987654, cy: 0.1111111111111111 },
        wanderCenter: { cx: 0.8765432109876543, cy: 0.2222222222222222 },
      },
    },
  ];
  const result = applyFieldEdits(original, forward);
  const changed = find(result.document.root, 'scalar-a');
  expect(changed).toMatchObject({
    frame: { x: 0.8123456789012345, y: 0.5, size: 1.25, rotation: 0 },
    orbit: {
      cx: 0.9876543210987654,
      cy: 0.1111111111111111,
      rx: 0.2,
      ry: 0.3,
      angle: 0.4,
      phase: 0.5,
      speed: 0.6,
    },
    wander: { cx: 0.8765432109876543, cy: 0.2222222222222222, inner: 0.05, outer: 0.2, rate: 0.8 },
  });
  expect(result.spatialTargets).toEqual(['scalar-a']);
  expect(result.recompileIds).toEqual([]);
  expect(result.inverse).toEqual([
    {
      kind: 'patch-spatial-transform',
      target: 'scalar-a',
      patch: {
        frame: { x: 0.5, size: 1 },
        orbitCenter: { cx: 0.12345678901234566, cy: 0.7654321098765432 },
        wanderCenter: { cx: 0.23456789012345677, cy: 0.6543210987654321 },
      },
    },
  ]);
  expect(applyFieldEdits(result.document, result.inverse).document).toStrictEqual(original);
  expect(
    (result.inverse[0] as Extract<FieldEditOperation, { kind: 'patch-spatial-transform' }>).patch.orbitCenter,
  ).not.toBe(
    (forward[0] as Extract<FieldEditOperation, { kind: 'patch-spatial-transform' }>).patch.orbitCenter,
  );
  expect(result.document.root.children[0]).toBe(original.root.children[0]);
});

test('valid spatial no-ops report explicit targets without changing the document', () => {
  const document = fixture();
  const result = applyFieldEdits(document, [
    { kind: 'patch-spatial-transform', target: 'scalar-a', patch: { frame: { x: 0.5 } } },
    { kind: 'patch-spatial-transform', target: 'scalar-a', patch: { frame: { x: 0.5 } } },
  ]);
  expect(result.document).toBe(document);
  expect(result.spatialTargets).toEqual(['scalar-a']);
  expect(result.inverse).toEqual([]);
});

test('spatial edits can target content groups and protect retained document/experiment wrappers', () => {
  const document = fixture();
  const result = applyFieldEdits(document, [
    { kind: 'patch-spatial-transform', target: 'scalar', patch: { frame: { rotation: 0.25 } } },
  ]);
  expect(result.revalidateAggregateIds).toEqual(['scalar']);
  for (const target of ['root', 'paint', 'living-branch']) {
    expect(() =>
      applyFieldEdits(document, [{ kind: 'patch-spatial-transform', target, patch: { frame: { x: 0.5 } } }]),
    ).toThrow(/retained document or experiment wrapper/);
  }
});

test('spatial patches reject empty, unsupported, non-finite, non-positive, or absent-path values', () => {
  const document = fixture();
  const invalid: FieldEditOperation[] = [
    { kind: 'patch-spatial-transform', target: 'scalar-a', patch: {} },
    { kind: 'patch-spatial-transform', target: 'scalar-a', patch: { frame: {} } },
    { kind: 'patch-spatial-transform', target: 'scalar-a', patch: { frame: { size: 0 } } },
    { kind: 'patch-spatial-transform', target: 'scalar-a', patch: { frame: { x: Infinity } } },
    { kind: 'patch-spatial-transform', target: 'scalar-a', patch: { orbitCenter: { cx: 0.4, cy: 0.6 } } },
    { kind: 'patch-spatial-transform', target: 'scalar-a', patch: { frame: { x: 0.4, scale: 2 } } as never },
  ];
  for (const operation of invalid) {
    expect(() => applyFieldEdits(document, [operation])).toThrow();
  }
});

test('softness-only edits preserve native display text while native formula edits restore catalog display text', () => {
  const document = fixture();
  const softness = applyFieldEdits(document, [
    {
      kind: 'patch-scalar-influence',
      targets: ['scalar-a'],
      patch: { softness: 0.4567890123456789 },
    },
  ]);
  const softField = find(softness.document.root, 'scalar-a');
  if (softField.kind !== 'field' || softField.producer.kind !== 'influence') {
    throw new Error('Expected influence field');
  }
  expect(softField.producer.code).toBe(displayCode('blob'));
  expect(softness.recompileIds).toEqual([]);

  const formula = applyFieldEdits(document, [
    {
      kind: 'patch-scalar-influence',
      targets: ['scalar-a'],
      patch: { formula: 'cone' },
    },
  ]);
  const formulaField = find(formula.document.root, 'scalar-a');
  if (formulaField.kind !== 'field' || formulaField.producer.kind !== 'influence') {
    throw new Error('Expected influence field');
  }
  expect(formulaField.producer.code).toBe(displayCode('cone'));
  expect(formula.recompileIds).toEqual(['scalar-a', 'scalar']);
});

test('enable, native formula and custom-code edits return session flags without compiling code', () => {
  const document = fixture();
  const result = applyFieldEdits(document, [
    { kind: 'set-enabled', targets: ['scalar-a'], enabled: false },
    {
      kind: 'patch-scalar-influence',
      targets: ['scalar-a'],
      patch: { formula: 'cone', softness: 0.3333333333333333 },
    },
    {
      kind: 'patch-scalar-influence',
      targets: ['scalar-a'],
      patch: { formula: 'custom', customCode: '(x,y,t)=>x+y+t' },
    },
  ]);
  const leaf = find(result.document.root, 'scalar-a');
  expect(leaf.kind).toBe('field');
  if (leaf.kind !== 'field' || leaf.producer.kind !== 'influence') {
    throw new Error('Expected influence field');
  }
  expect(leaf.enabled).toBe(false);
  expect(leaf.producer.formula).toBe('custom');
  expect(leaf.producer.code).toBe('(x,y,t)=>x+y+t');
  expect(leaf.producer.softness).toBe(0.3333333333333333);
  expect(result.recompileIds).toEqual(['scalar-a', 'scalar']);
  expect(result.revalidateAggregateIds).toEqual(['scalar']);
  expect(result.customCodeStagedIds).toEqual(['scalar-a']);
  expect(document.root.children[1].kind).toBe('group');
});

test('vector parameters and a full complex producer payload validate and copy without aliases', () => {
  const document = fixture();
  const replacement: ComplexProducer = {
    kind: 'orbital',
    terms: [{ n: 1, l: 0, m: 0, coefficient: [0.12345678901234566, -0.25] }],
    slice: defaultOrbitalSlice,
    orientation: identityOrbitalOrientation,
    modelTimeRate: defaultOrbitalModelTimeRate * 2.75,
  };
  const result = applyFieldEdits(document, [
    {
      kind: 'replace-vector-producer',
      target: 'vector',
      producer: { kind: 'velocity', kernel: 'curl', strength: 2.75, scale: 0.625, seed: 0xfedcba98 },
    },
    { kind: 'replace-complex-producer', target: 'complex', producer: replacement },
  ]);
  const vector = find(result.document.root, 'vector'),
    complex = find(result.document.root, 'complex');
  expect(vector.kind).toBe('vector-field');
  if (vector.kind !== 'vector-field') {
    throw new Error('Expected vector field');
  }
  expect(vector.producer).toEqual({
    kind: 'velocity',
    kernel: 'curl',
    strength: 2.75,
    scale: 0.625,
    seed: 0xfedcba98,
  });
  expect(complex.kind).toBe('complex-field');
  if (complex.kind !== 'complex-field') {
    throw new Error('Expected complex field');
  }
  expect(complex.producer).toEqual(replacement);
  expect(complex.producer).not.toBe(replacement);
  if (complex.producer.kind !== 'orbital' || replacement.kind !== 'orbital') {
    throw new Error('Expected orbital producer');
  }
  expect(complex.producer.modelTimeRate).toBe(2.75);
  expect(complex.producer.terms[0].coefficient).toEqual([0.12345678901234566, -0.25]);
  expect(complex.producer.terms[0].coefficient).not.toBe(replacement.terms[0].coefficient);
  expect(complex.producer.slice).not.toBe(replacement.slice);
  expect(result.recompileIds).toEqual(['vector', 'complex']);
});

test('rename changes only display metadata and supports undo/redo without changing geometry or identity', () => {
  const document = fixture(),
    before = find(document.root, 'scalar-a'),
    operation: FieldEditOperation = {
      kind: 'rename-object',
      target: 'scalar-a',
      name: '  Renamed field  ',
    },
    renamed = applyFieldEdits(document, [operation]);
  const after = find(renamed.document.root, 'scalar-a');
  expect(after.name).toBe('Renamed field');
  expect(after.id).toBe(before.id);
  expect(after.frame).toBe(before.frame);
  expect(after.initialVelocity).toBe(before.initialVelocity);
  expect(after.motion).toBe(before.motion);
  expect({ ...after, name: before.name }).toStrictEqual(before);
  expect(renamed.recompileIds).toEqual([]);
  expect(renamed.revalidateAggregateIds).toEqual([]);
  expect(renamed.customCodeStagedIds).toEqual([]);
  expect(renamed.inverse).toEqual([{ kind: 'rename-object', target: 'scalar-a', name: before.name }]);

  const undone = applyFieldEdits(renamed.document, renamed.inverse),
    redone = applyFieldEdits(undone.document, undone.inverse);
  expect(undone.document).toStrictEqual(document);
  expect(find(redone.document.root, 'scalar-a').name).toBe('Renamed field');
});

test('rename target extraction grants only the explicitly addressed node and preserves the 32-leaf limit', () => {
  const document = fixture(),
    root = document.root,
    living = root.children[1];
  if (living.kind !== 'group') {
    throw new Error('Expected Living group');
  }
  const full = {
    ...document,
    root: {
      ...root,
      children: [
        root.children[0],
        {
          ...living,
          children: [
            ...living.children,
            ...Array.from({ length: 28 }, (_, index) => ({
              ...base(`capacity-${index}`),
              kind: 'vector-field' as const,
              producer: {
                kind: 'velocity' as const,
                kernel: 'uniform' as const,
                strength: 1,
                scale: 1,
                seed: index,
              },
            })),
          ],
        },
      ],
    },
  } as const satisfies FieldDocument;
  const refs = { painted: 'paint', living: 'living-branch', scalarAggregate: 'scalar' };
  expect([...validateFieldDocument(full, refs).values()].filter((node) => node.kind !== 'group').length).toBe(
    33,
  ); // Includes Painted.

  const operation: FieldEditOperation = {
    kind: 'rename-object',
    target: 'scalar-a',
    name: 'Renamed',
  };
  expect(fieldEditTargets([operation])).toEqual(['scalar-a']);
  expect(fieldEditCustomCodeTargets([operation])).toEqual([]);
  expect(
    fieldEditCustomCodeTargets([
      operation,
      {
        kind: 'patch-scalar-influence',
        targets: ['scalar-b'],
        patch: { formula: 'custom', customCode: '(x,y)=>x-y' },
      },
    ]),
  ).toEqual(['scalar-b']);
  const result = applyFieldEdits(full, [operation]);
  const admitted = validateFieldDocument(result.document, refs);
  expect([...admitted.keys()]).toEqual([...validateFieldDocument(full, refs).keys()]);
  expect([...admitted.values()].filter((node) => node.kind !== 'group').length).toBe(33);
});

test('Living still refuses nesting deeper than its depth limit', () => {
  const document = fixture(),
    living = document.root.children[1];
  if (living.kind !== 'group') {
    throw new Error('Expected Living group');
  }
  const nest = (levels: number): FieldGroupDefinition => {
    let group: FieldGroupDefinition = {
      ...base('d0'),
      kind: 'group',
      children: [],
      aggregate: null,
      memberMotion: { mode: 'still' },
    };
    for (let i = 1; i < levels; i++) {
      group = { ...group, id: `d${i}`, children: [group] };
    }
    return group;
  };
  const refs = { painted: 'paint', living: 'living-branch', scalarAggregate: 'scalar' };
  const withNest = (levels: number): FieldDocument => ({
    ...document,
    root: {
      ...document.root,
      children: [document.root.children[0], { ...living, children: [...living.children, nest(levels)] }],
    },
  });
  expect(() => validateFieldDocument(withNest(30), refs)).not.toThrow();
  expect(() => validateFieldDocument(withNest(40), refs)).toThrow(/nested beyond 32 levels/);
});

test('Living takes any number of field objects through the validator and the edit path', () => {
  const document = fixture(),
    living = document.root.children[1];
  if (living.kind !== 'group') {
    throw new Error('Expected Living group');
  }
  const leaf = (id: string): FieldObjectDefinition => ({
    ...base(id),
    kind: 'vector-field',
    producer: { kind: 'velocity', kernel: 'uniform', strength: 1, scale: 1, seed: 0 },
  });
  const many = Array.from({ length: 200 }, (_, i) => leaf(`fill-${i}`));
  const refs = { painted: 'paint', living: 'living-branch', scalarAggregate: 'scalar' };
  expect(() =>
    validateFieldDocument(
      {
        ...document,
        root: {
          ...document.root,
          children: [document.root.children[0], { ...living, children: [...living.children, ...many] }],
        },
      },
      refs,
    ),
  ).not.toThrow();
  expect(() =>
    applyFieldEdits(
      document,
      many.map((object): FieldEditOperation => ({
        kind: 'insert-object',
        parent: 'living-branch',
        index: 0,
        object,
      })),
    ),
  ).not.toThrow();
});

test('the edit path and the document validator agree at the Living painted-data boundary', () => {
  const document = fixture(),
    living = document.root.children[1];
  if (living.kind !== 'group') {
    throw new Error('Expected Living group');
  }
  const paintedField = (id: string, samples: number): FieldObjectDefinition => ({
    ...base(id),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples, values: Array<number>(samples ** 2).fill(0) },
  });
  const refs = { painted: 'paint', living: 'living-branch', scalarAggregate: 'scalar' };
  const withLiving = (extra: FieldObjectDefinition[]): FieldDocument => ({
    ...document,
    root: {
      ...document.root,
      children: [document.root.children[0], { ...living, children: [...living.children, ...extra] }],
    },
  });
  const insert = (object: FieldObjectDefinition): FieldEditOperation => ({
    kind: 'insert-object',
    parent: 'living-branch',
    index: 0,
    object,
  });
  const large = paintedField('large', 1025);
  expect(livingLimits.paintedValues).toBe(1025 ** 2);
  expect(() => validateFieldDocument(withLiving([large]), refs)).not.toThrow();
  expect(() => applyFieldEdits(document, [insert(large)])).not.toThrow();
  const over = [large, paintedField('over', 2)];
  expect(() => validateFieldDocument(withLiving(over), refs)).toThrow(/Painted data exceeds/);
  expect(() => applyFieldEdits(document, over.map(insert))).toThrow(/Painted data exceeds/);
});

test('invalid rename rejects the whole batch without changing accepted authored data', () => {
  const document = fixture(),
    before = structuredClone(document);
  expect(() =>
    applyFieldEdits(document, [
      { kind: 'patch-scalar-values', targets: ['scalar-a'], patch: { gain: 4 } },
      { kind: 'rename-object', target: 'scalar-b', name: 'n'.repeat(257) },
    ]),
  ).toThrow(/metadata/);
  expect(() =>
    applyFieldEdits(document, [{ kind: 'rename-object', target: 'scalar-b', name: '   ' }]),
  ).toThrow(/cannot be empty/);
  expect(document).toStrictEqual(before);
  expect(() =>
    applyFieldEdits(document, [{ kind: 'rename-object', target: 'not-present', name: 'Missing' }]),
  ).toThrow(/Unknown field object/);
});

test('paint patches are ordered, before-checked and copied once per producer per batch', () => {
  let copies = 0;
  const values = [1, 2, 3, 4];
  Object.defineProperty(values, 'slice', {
    value: () => {
      copies++;
      return Array.from(values);
    },
  });
  const document = fixture(values);
  const result = applyFieldEdits(document, [
    {
      kind: 'patch-painted-values',
      target: 'paint',
      patches: [
        { address: { column: 1, row: 0 }, before: 2, after: 7.123456789012345 },
        { address: { column: 1, row: 0 }, before: 7.123456789012345, after: 9 },
        { address: { column: 0, row: 1 }, before: 3, after: -4 },
      ],
    },
  ]);
  const paint = find(result.document.root, 'paint');
  expect(paint.kind).toBe('field');
  if (paint.kind !== 'field' || paint.producer.kind !== 'painted') {
    throw new Error('Expected painted field');
  }
  expect(copies).toBe(1);
  expect(paint.producer.values).toEqual([1, 9, -4, 4]);
  expect(paint.producer.values).not.toBe(values);
  expect(values).toEqual([1, 2, 3, 4]);
  expect(result.paintChanges).toEqual([
    { id: 'paint', address: { column: 1, row: 0 }, before: 2, after: 7.123456789012345 },
    { id: 'paint', address: { column: 1, row: 0 }, before: 7.123456789012345, after: 9 },
    { id: 'paint', address: { column: 0, row: 1 }, before: 3, after: -4 },
  ]);
});

test('Living edits never read inactive Painted values', () => {
  const document = fixture();
  const paint = find(document.root, 'paint');
  if (paint.kind !== 'field' || paint.producer.kind !== 'painted') {
    throw new Error('Expected painted field');
  }
  Object.defineProperty(paint.producer, 'values', {
    get: () => {
      throw new Error('inactive paint data was read');
    },
  });
  const result = applyFieldEdits(document, [
    { kind: 'patch-scalar-values', targets: ['scalar-a'], patch: { gain: 3 } },
  ]);
  expect(result.document.root.children[0]).toBe(document.root.children[0]);
  expect(result.document.root.children[1]).not.toBe(document.root.children[1]);
});

test('rejected batches are atomic and reject invalid finite values, addresses and patch budgets', () => {
  const document = fixture(),
    original = JSON.stringify(document);
  expect(() =>
    applyFieldEdits(document, [
      { kind: 'patch-scalar-values', targets: ['scalar-a'], patch: { gain: 8 } },
      {
        kind: 'replace-vector-producer',
        target: 'vector',
        producer: { kind: 'velocity', kernel: 'uniform', strength: Infinity, scale: 1, seed: 1 },
      },
    ]),
  ).toThrow();
  expect(JSON.stringify(document)).toBe(original);
  expect(() =>
    applyFieldEdits(document, [
      { kind: 'patch-scalar-values', targets: ['scalar-a'], patch: { offset: NaN } },
    ]),
  ).toThrow();
  expect(() =>
    applyFieldEdits(document, [
      {
        kind: 'patch-painted-values',
        target: 'paint',
        patches: [{ address: { column: 2, row: 0 }, before: 2, after: 4 }],
      },
    ]),
  ).toThrow(/outside/);
  expect(() =>
    applyFieldEdits(document, [
      {
        kind: 'patch-painted-values',
        target: 'paint',
        patches: Array.from({ length: 5 }, (_, i) => ({
          address: { column: i % 2, row: Math.floor(i / 2) },
          before: i < 2 ? i : i === 2 ? 2 : 0,
          after: i + 10,
        })),
      },
    ]),
  ).toThrow(/budget/);
});

test('ordered edit inverses restore authored fields across every operation and preserve paint branch identity when untouched', () => {
  const document = fixture(),
    scalarB = find(document.root, 'scalar-b');
  if (scalarB.kind !== 'field') {
    throw new Error('Expected scalar field');
  }
  Object.assign(scalarB, { enabled: false });
  const complex = find(document.root, 'complex');
  if (complex.kind !== 'complex-field') {
    throw new Error('Expected complex field');
  }
  Object.assign(complex, {
    producer: {
      kind: 'orbital',
      terms: [
        { n: 2, l: 1, m: 0, coefficient: [0.3333333333333333, -0.125] },
        { n: 3, l: 2, m: -1, coefficient: [-0.5, 0.75] },
      ],
      slice: defaultOrbitalSlice,
      orientation: identityOrbitalOrientation,
      modelTimeRate: 1.23456789012345,
    },
  });
  const before = structuredClone(document);
  const operations = [
    { kind: 'set-enabled', targets: ['scalar-a', 'scalar-b'], enabled: false },
    { kind: 'patch-scalar-values', targets: ['scalar-a'], patch: { gain: 0.5, offset: 0.25, color: null } },
    { kind: 'patch-scalar-influence', targets: ['scalar-a'], patch: { formula: 'cone', softness: 0.3 } },
    {
      kind: 'patch-scalar-influence',
      targets: ['scalar-a'],
      patch: { formula: 'custom', customCode: '(x,y)=>x-y' },
    },
    { kind: 'patch-scalar-influence', targets: ['scalar-a'], patch: { customCode: '(x,y)=>x*y' } },
    { kind: 'patch-scalar-aggregate', target: 'scalar', patch: { method: 'max', gain: 0.75 } },
    {
      kind: 'replace-vector-producer',
      target: 'vector',
      producer: { kind: 'velocity', kernel: 'curl', strength: 2, scale: 2, seed: 19 },
    },
    {
      kind: 'replace-complex-producer',
      target: 'complex',
      producer: {
        kind: 'orbital',
        terms: [{ n: 2, l: 1, m: -1, coefficient: [0.125, -0.75] }],
        slice: { originBohr: [0.25, -0.5, 1], bohrPerLocalUnit: 12 },
        orientation: [
          [0, 1, 0],
          [-1, 0, 0],
          [0, 0, 1],
        ],
        modelTimeRate: 1.75,
      },
    },
    {
      kind: 'patch-painted-values',
      target: 'paint',
      patches: [
        { address: { column: 0, row: 0 }, before: 0, after: 4 },
        { address: { column: 0, row: 0 }, before: 4, after: 7 },
        { address: { column: 1, row: 0 }, before: 1, after: -2 },
      ],
    },
  ] satisfies FieldEditOperation[];
  const changed = applyFieldEdits(document, operations),
    restored = applyFieldEdits(changed.document, changed.inverse);
  expect(restored.document).toStrictEqual(before);
  expect(changed.inverse.map((operation) => operation.kind)).toEqual([
    'patch-painted-values',
    'replace-complex-producer',
    'replace-vector-producer',
    'patch-scalar-aggregate',
    'replace-scalar-producer',
    'replace-scalar-producer',
    'replace-scalar-producer',
    'patch-scalar-values',
    'set-enabled',
  ]);
  expect(changed.inverse[0]).toEqual({
    kind: 'patch-painted-values',
    target: 'paint',
    patches: [
      { address: { column: 1, row: 0 }, before: -2, after: 1 },
      { address: { column: 0, row: 0 }, before: 7, after: 4 },
      { address: { column: 0, row: 0 }, before: 4, after: 0 },
    ],
  });
  expect(changed.inverse.at(-1)).toEqual({ kind: 'set-enabled', targets: ['scalar-a'], enabled: true });
});

test('no-op edits have no inverse and unrelated Living inverses never read or copy inactive Painted values', () => {
  const document = fixture(),
    paint = find(document.root, 'paint'),
    scalar = find(document.root, 'scalar-a'),
    complex = find(document.root, 'complex');
  if (paint.kind !== 'field' || paint.producer.kind !== 'painted') {
    throw new Error('Expected painted field');
  }
  if (complex.kind !== 'complex-field') {
    throw new Error('Expected complex field');
  }
  if (scalar.kind !== 'field') {
    throw new Error('Expected scalar field');
  }
  const noOp = applyFieldEdits(document, [
    { kind: 'set-enabled', targets: ['scalar-a'], enabled: true },
    { kind: 'patch-scalar-values', targets: ['scalar-a'], patch: { gain: 1, color: '#123456' } },
    { kind: 'patch-scalar-influence', targets: ['scalar-a'], patch: { softness: 0.12 } },
    { kind: 'patch-scalar-aggregate', target: 'scalar', patch: { method: 'sum' } },
    {
      kind: 'replace-vector-producer',
      target: 'vector',
      producer: { kind: 'velocity', kernel: 'uniform', strength: 1, scale: 1, seed: 17 },
    },
    { kind: 'replace-complex-producer', target: 'complex', producer: complex.producer },
    { kind: 'replace-scalar-producer', target: 'scalar-a', producer: scalar.producer },
  ]);
  expect(noOp.inverse).toEqual([]);
  const paintNoOp = applyFieldEdits(document, [
    {
      kind: 'patch-painted-values',
      target: 'paint',
      patches: [{ address: { column: 0, row: 0 }, before: 0, after: 0 }],
    },
  ]);
  expect(paintNoOp.inverse).toEqual([]);
  Object.defineProperty(paint.producer, 'values', {
    get: () => {
      throw new Error('inactive paint data was read');
    },
  });
  const changed = applyFieldEdits(document, [
    { kind: 'patch-scalar-values', targets: ['scalar-a'], patch: { gain: 4 } },
  ]);
  expect(changed.document.root.children[0]).toBe(document.root.children[0]);
  const restored = applyFieldEdits(changed.document, changed.inverse);
  expect(restored.document.root.children[0]).toBe(document.root.children[0]);
});

test('native formula edits with non-catalog display code remain editable and invert exactly', () => {
  const noncanonical = fixture(),
    scalar = find(noncanonical.root, 'scalar-a');
  if (scalar.kind !== 'field' || scalar.producer.kind !== 'influence') {
    throw new Error('Expected influence field');
  }
  Object.assign(scalar.producer, { code: 'authored display text' });
  const changed = applyFieldEdits(noncanonical, [
      { kind: 'patch-scalar-influence', targets: ['scalar-a'], patch: { formula: 'cone' } },
    ]),
    restored = applyFieldEdits(changed.document, changed.inverse),
    result = find(restored.document.root, 'scalar-a');
  expect(changed.document).not.toBe(noncanonical);
  expect(changed.recompileIds).toEqual(['scalar-a', 'scalar']);
  expect(changed.inverse[0].kind).toBe('replace-scalar-producer');
  expect(result.kind).toBe('field');
  if (result.kind !== 'field' || result.producer.kind !== 'influence') {
    throw new Error('Expected restored influence field');
  }
  expect(result.producer.code).toBe('authored display text');
});

test('scalar producer replacement validates and copies full influence and resized Painted payloads', () => {
  const document = fixture(),
    scalar = find(document.root, 'scalar-a'),
    paint = find(document.root, 'paint');
  if (scalar.kind !== 'field' || paint.kind !== 'field' || paint.producer.kind !== 'painted') {
    throw new Error('Expected scalar fields');
  }
  const authored: ScalarProducer = {
    kind: 'influence',
    formula: 'blob',
    code: 'catalog expression with authored spacing',
    softness: 0.625,
  };
  const custom: ScalarProducer = {
    kind: 'influence',
    formula: 'custom',
    code: '(x,y,t)=>x-y+t',
    softness: 0.4,
  };
  const resized = {
    kind: 'painted',
    samples: 3,
    values: Array.from({ length: 9 }, (_, index) => index / 7),
  } as const;
  const result = applyFieldEdits(document, [
    { kind: 'replace-scalar-producer', target: 'scalar-a', producer: authored },
    { kind: 'replace-scalar-producer', target: 'scalar-b', producer: custom },
    { kind: 'replace-scalar-producer', target: 'paint', producer: resized },
  ]);
  const changedScalar = find(result.document.root, 'scalar-a'),
    changedPaint = find(result.document.root, 'paint');
  expect(changedScalar.kind).toBe('field');
  if (changedScalar.kind !== 'field') {
    throw new Error('Expected scalar field');
  }
  expect(changedScalar.producer).toEqual(authored);
  expect(changedScalar.producer).not.toBe(authored);
  expect(changedPaint.kind).toBe('field');
  if (changedPaint.kind !== 'field' || changedPaint.producer.kind !== 'painted') {
    throw new Error('Expected Painted field');
  }
  expect(changedPaint.producer).toEqual(resized);
  expect(changedPaint.producer.values).not.toBe(resized.values);
  expect(result.recompileIds).toContain('paint');
  expect(result.customCodeStagedIds).toEqual(['scalar-b']);
  expect(result.recompileIds).toEqual(['scalar-b', 'scalar', 'paint']);
  expect(applyFieldEdits(result.document, result.inverse).document).toStrictEqual(document);

  const familyChange = applyFieldEdits(document, [
    { kind: 'replace-scalar-producer', target: 'paint', producer: custom },
  ]);
  expect(familyChange.recompileIds).toEqual(['paint']);
  expect(familyChange.customCodeStagedIds).toEqual(['paint']);
  expect(applyFieldEdits(familyChange.document, familyChange.inverse).document).toStrictEqual(document);

  const original = JSON.stringify(document);
  expect(() =>
    applyFieldEdits(document, [
      { kind: 'patch-scalar-values', targets: ['scalar-a'], patch: { gain: 2 } },
      {
        kind: 'replace-scalar-producer',
        target: 'paint',
        producer: { kind: 'painted', samples: 3, values: [1] },
      },
    ]),
  ).toThrow(/Invalid painted sample layout/);
  expect(JSON.stringify(document)).toBe(original);
});

test('field edit target extraction deduplicates across operation kinds in first-seen order', () => {
  const operations: FieldEditOperation[] = [
    { kind: 'set-enabled', targets: ['a', 'b', 'a'], enabled: true },
    { kind: 'patch-scalar-values', targets: ['b', 'c'], patch: { gain: 2 } },
    { kind: 'patch-scalar-influence', targets: [], patch: { softness: 1 } },
    { kind: 'patch-scalar-influence', targets: ['d'], patch: { softness: 2 } },
    {
      kind: 'replace-scalar-producer',
      target: 'e',
      producer: { kind: 'influence', formula: 'blob', code: displayCode('blob'), softness: 0.12 },
    },
    { kind: 'patch-scalar-aggregate', target: 'c', patch: { gain: 3 } },
    {
      kind: 'replace-vector-producer',
      target: 'f',
      producer: { kind: 'velocity', kernel: 'uniform', strength: 1, scale: 1, seed: 1 },
    },
    {
      kind: 'replace-complex-producer',
      target: 'g',
      producer: {
        kind: 'complex-wave',
        geometry: 'plane',
        coefficient: [1, 0],
        wavenumber: 1,
        angularFrequency: 0,
      },
    },
    { kind: 'patch-painted-values', target: 'a', patches: [] },
    {
      kind: 'insert-object',
      parent: 'h',
      object: { ...base('i'), kind: 'group', children: [], aggregate: null, memberMotion: still },
    },
  ];
  expect(fieldEditTargets(operations)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  expect(fieldEditTargets([])).toEqual([]);
});

test('insert applies against the working tree and inverse removes the complete authored subtree', () => {
  const document = fixture(),
    bundle: FieldGroupDefinition = {
      ...base('added-group'),
      kind: 'group',
      children: [
        {
          ...base('custom-source'),
          kind: 'field',
          gain: 1,
          offset: 0,
          producer: { kind: 'influence', formula: 'custom', code: '(x,y,t)=>x-y+t', softness: 0.4 },
        },
        {
          ...base('added-flow'),
          kind: 'vector-field',
          producer: { kind: 'velocity', kernel: 'vortex', strength: 1.2, scale: 0.9, seed: 23 },
        },
      ],
      aggregate: null,
      memberMotion: still,
    },
    operations: FieldEditOperation[] = [
      { kind: 'insert-object', parent: 'living-branch', index: 1, object: bundle },
      {
        kind: 'insert-object',
        parent: 'added-group',
        object: {
          ...base('nested-source'),
          kind: 'field',
          gain: 1,
          offset: 0,
          producer: { kind: 'influence', formula: 'cone', code: displayCode('cone'), softness: 0.2 },
        },
      },
    ],
    result = applyFieldEdits(document, operations),
    added = find(result.document.root, 'added-group');
  expect(added.kind).toBe('group');
  if (added.kind !== 'group') {
    throw new Error('Expected inserted group');
  }
  expect(added.children.map(({ id }) => id)).toEqual(['custom-source', 'added-flow', 'nested-source']);
  expect(result.addedIds).toEqual(['added-group', 'custom-source', 'added-flow', 'nested-source']);
  expect(result.removedIds).toEqual([]);
  expect(fieldEditTargets(operations)).toEqual(['living-branch', 'added-group']);
  expect(fieldEditCustomCodeTargets(operations)).toEqual(['custom-source']);
  expect(result.customCodeStagedIds).toEqual(['custom-source']);
  expect(result.inverse).toEqual([
    { kind: 'remove-object', target: 'nested-source' },
    { kind: 'remove-object', target: 'added-group' },
  ]);
  expect(applyFieldEdits(result.document, result.inverse).document).toStrictEqual(document);
});

test('remove captures subtree ids, authored ordinal, and explicit parent child output for Undo', () => {
  const document = fixture(),
    scalar = find(document.root, 'scalar');
  if (scalar.kind !== 'group' || scalar.aggregate?.kind !== 'scalar') {
    throw new Error('Expected scalar aggregate');
  }
  const selectedScalar: FieldGroupDefinition = {
    ...scalar,
    aggregate: {
      ...scalar.aggregate,
      method: 'subtract',
      childOutputs: { 'scalar-a': { output: 'value' } },
    },
  };
  const living = document.root.children[1];
  if (living.kind !== 'group') {
    throw new Error('Expected Living wrapper');
  }
  const withSelection: FieldDocument = {
    ...document,
    root: {
      ...document.root,
      children: [
        document.root.children[0],
        {
          ...living,
          children: living.children.map((child) => (child.id === scalar.id ? selectedScalar : child)),
        },
      ],
    },
  };
  const removed = applyFieldEdits(withSelection, [{ kind: 'remove-object', target: 'scalar-a' }]);
  expect(removed.addedIds).toEqual([]);
  expect(removed.removedIds).toEqual(['scalar-a']);
  expect(removed.inverse).toEqual([
    {
      kind: 'insert-object',
      parent: 'scalar',
      index: 0,
      object: find(withSelection.root, 'scalar-a'),
      childOutput: { output: 'value' },
    },
  ]);
  expect(applyFieldEdits(removed.document, removed.inverse).document).toStrictEqual(withSelection);
});

test('ordered Subtract insertion retains disabled-first operand order and rejects incompatible native output', () => {
  const document = fixture(),
    scalar = find(document.root, 'scalar');
  if (scalar.kind !== 'group' || scalar.aggregate?.kind !== 'scalar') {
    throw new Error('Expected scalar aggregate');
  }
  const first = find(scalar, 'scalar-a');
  if (first.kind !== 'field') {
    throw new Error('Expected scalar source');
  }
  const subtracting: FieldGroupDefinition = {
    ...scalar,
    aggregate: { ...scalar.aggregate, method: 'subtract' },
    children: scalar.children.map((child) => (child.id === first.id ? { ...first, enabled: false } : child)),
  };
  const living = document.root.children[1];
  if (living.kind !== 'group') {
    throw new Error('Expected Living wrapper');
  }
  const candidate: FieldDocument = {
    ...document,
    root: {
      ...document.root,
      children: [
        document.root.children[0],
        {
          ...living,
          children: living.children.map((child) => (child.id === scalar.id ? subtracting : child)),
        },
      ],
    },
  };
  const added: FieldObjectDefinition = {
    ...base('subtract-term'),
    kind: 'field',
    gain: 0.75,
    offset: 0,
    producer: { kind: 'influence', formula: 'cone', code: displayCode('cone'), softness: 0.2 },
  };
  const result = applyFieldEdits(candidate, [
    { kind: 'insert-object', parent: scalar.id, index: 1, object: added },
  ]);
  const changed = find(result.document.root, scalar.id);
  if (changed.kind !== 'group' || changed.aggregate?.kind !== 'scalar') {
    throw new Error('Expected updated scalar aggregate');
  }
  expect(changed.aggregate.method).toBe('subtract');
  expect(changed.children.map(({ id }) => id)).toEqual(['scalar-a', 'subtract-term', 'scalar-b']);
  expect(changed.children[0].enabled).toBe(false);
  expect(result.revalidateAggregateIds).toContain(scalar.id);
  expect(result.recompileIds).toContain(scalar.id);
  const vector: FieldObjectDefinition = {
    ...base('new-vector'),
    kind: 'vector-field',
    producer: { kind: 'velocity', kernel: 'uniform', strength: 1, scale: 1, seed: 7 },
  };
  expect(() =>
    applyFieldEdits(candidate, [{ kind: 'insert-object', parent: scalar.id, object: vector }]),
  ).toThrow(/incompatible operand/);
});

test('an inserted object removed later in the same batch is absent from final topology deltas', () => {
  const document = fixture(),
    object: FieldObjectDefinition = {
      ...base('temporary-source'),
      kind: 'field',
      gain: 1,
      offset: 0,
      producer: { kind: 'influence', formula: 'blob', code: displayCode('blob'), softness: 0.1 },
    },
    result = applyFieldEdits(document, [
      { kind: 'insert-object', parent: 'living-branch', object },
      { kind: 'remove-object', target: object.id },
    ]);
  expect(result.addedIds).toEqual([]);
  expect(result.removedIds).toEqual([]);
  expect(result.recompileIds).not.toContain(object.id);
  expect(result.inverse.map(({ kind }) => kind)).toEqual(['insert-object', 'remove-object']);
  expect(applyFieldEdits(result.document, result.inverse).document).toStrictEqual(document);
});

test('duplicating copies settings with fresh ids, offsets the copy and undoes as one batch', () => {
  const document = fixture();
  let next = 0;
  const allocate = () => `copy-${next++}`;
  const { operations, copies } = duplicateObjectsOperations(document, ['scalar-b', 'scalar-a'], allocate, {
    x: 0.03,
    y: 0.03,
  });
  expect(copies).toHaveLength(2);
  const applied = applyFieldEdits(document, operations);
  const group = find(applied.document.root, 'scalar') as FieldGroupDefinition;
  // Each copy sits right after its original.
  expect(group.children.map(({ id }) => id)).toEqual(['scalar-a', copies[0], 'scalar-b', copies[1]]);
  const original = find(document.root, 'scalar-b') as FieldObjectDefinition;
  const copy = find(applied.document.root, copies[1]) as FieldObjectDefinition;
  expect(copy).toEqual({ ...original, id: copies[1], frame: { ...frame, x: 0.53, y: 0.53 } });
  expect(applyFieldEdits(applied.document, applied.inverse).document).toEqual(document);
});

test('duplicating a group renames its descendants and child outputs; a selected descendant is not copied twice', () => {
  const document = fixture();
  let next = 0;
  const { operations, copies } = duplicateObjectsOperations(
    document,
    ['scalar', 'scalar-a'],
    (kind) => `${kind}-copy-${next++}`,
    { x: 0.1, y: 0 },
  );
  expect(copies).toHaveLength(1);
  const applied = applyFieldEdits(document, operations);
  const copy = find(applied.document.root, copies[0]) as FieldGroupDefinition;
  expect(copy.children.map(({ id }) => id)).toEqual(['source-copy-1', 'source-copy-2']);
  expect(copy.frame.x).toBeCloseTo(0.6);
  expect(() => duplicateObjectsOperations(document, ['missing'], allocateUnused, { x: 0, y: 0 })).toThrow(
    'Unknown field object',
  );
});

const allocateUnused = () => 'unused';

const density = { output: 'amplitude', derive: [{ op: 'density' }] } as const;
const newOrbital = (id: string): FieldObjectDefinition => ({
  ...base(id),
  kind: 'complex-field',
  producer: {
    kind: 'orbital',
    terms: [{ n: 1, l: 0, m: 0, coefficient: [1, 0] }],
    slice: defaultOrbitalSlice,
    orientation: identityOrbitalOrientation,
    modelTimeRate: defaultOrbitalModelTimeRate,
  },
});
const newCharge = (id: string): FieldObjectDefinition => ({
  ...base(id),
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula: 'blob', code: displayCode('blob'), softness: 0.12 },
});
/** An a0^-3 sum holding an amplitude group, as the orbital scenes are, beside a dimensionless sum. */
function placementTree() {
  const amplitude: FieldGroupDefinition = {
    ...base('amplitudes'),
    kind: 'group',
    memberMotion: still,
    aggregate: { kind: 'coherent-amplitude', units: 'a0^-3/2' },
    children: [newOrbital('first')],
  };
  const sum: FieldGroupDefinition = {
    ...base('sum'),
    kind: 'group',
    memberMotion: still,
    aggregate: {
      kind: 'scalar',
      method: 'sum',
      units: 'a0^-3',
      gain: 1,
      offset: 0,
      childOutputs: { amplitudes: density },
    },
    children: [amplitude],
  };
  const plain: FieldGroupDefinition = {
    ...base('plain'),
    kind: 'group',
    memberMotion: still,
    aggregate: { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
    children: [],
  };
  return { sum, plain };
}

test('Add places an object in the first group that takes it, selected groups first, through its density if need be', () => {
  const { sum, plain } = placementTree();
  // Unselected: the amplitude group takes an orbital as it is.
  expect(addPlacement(sum, [], newOrbital('new'))).toEqual({ parent: 'amplitudes' });
  // The sum selected: it takes the orbital only read as density, and a selected group goes before the tree order.
  expect(addPlacement(sum, ['sum'], newOrbital('new'))).toEqual({ parent: 'sum', childOutput: density });
  expect(addPlacement(sum, ['amplitudes'], newOrbital('new'))).toEqual({ parent: 'amplitudes' });
  // Nothing in an orbital subtree takes a charge, and nothing in a charge subtree takes an orbital.
  expect(addPlacement(sum, [], newCharge('new'))).toBeUndefined();
  expect(addPlacement(plain, [], newOrbital('new'))).toBeUndefined();
  expect(addPlacement(plain, ['plain'], newCharge('new'))).toEqual({ parent: 'plain' });
  // A selection outside the designated subtree is ignored.
  expect(addPlacement(sum, ['plain'], newOrbital('new'))).toEqual({ parent: 'amplitudes' });
});

test('every placement the rule finds is one the insert edit admits', () => {
  const { sum, plain } = placementTree();
  for (const [tree, selection, object] of [
    [sum, [], newOrbital('new')],
    [sum, ['sum'], newOrbital('new')],
    [plain, [], newCharge('new')],
  ] as const) {
    const placed = addPlacement(tree, selection, object)!;
    const paint: FieldObjectDefinition = {
      ...base('paint'),
      kind: 'field',
      gain: 1,
      offset: 0,
      producer: { kind: 'painted', samples: 2, values: [0, 1, 2, 3] },
    };
    const living: FieldGroupDefinition = {
      ...base('living'),
      kind: 'group',
      memberMotion: still,
      aggregate: null,
      children: [tree],
    };
    const root: FieldGroupDefinition = {
      ...base('root'),
      kind: 'group',
      memberMotion: still,
      aggregate: null,
      children: [paint, living],
    };
    expect(() =>
      applyFieldEdits({ format: 'nablab', version: 2, root }, [
        {
          kind: 'insert-object',
          parent: placed.parent,
          object,
          ...(placed.childOutput && { childOutput: placed.childOutput }),
        },
      ]),
    ).not.toThrow();
  }
});

test('Add group makes the kind of its parent: a sum in its units, or an amplitude group in its amplitude units', () => {
  const { sum, plain } = placementTree();
  expect(addGroupPlacement(plain, [])).toEqual({
    parent: 'plain',
    aggregate: { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
  });
  expect(addGroupPlacement(sum, [])?.aggregate).toEqual({
    kind: 'scalar',
    method: 'sum',
    units: 'a0^-3',
    gain: 1,
    offset: 0,
  });
  expect(addGroupPlacement(sum, ['amplitudes'])).toEqual({
    parent: 'amplitudes',
    aggregate: { kind: 'coherent-amplitude', units: 'a0^-3/2' },
  });
  const density: FieldGroupDefinition = {
    ...sum,
    aggregate: { kind: 'incoherent-density', units: 'a0^-3/2' },
    children: [],
  };
  expect(addGroupPlacement(density, [])?.aggregate).toEqual({ kind: 'coherent-amplitude', units: 'a0^-3/2' });
  const shapes: FieldGroupDefinition = {
    ...plain,
    aggregate: {
      kind: 'scalar',
      method: 'union',
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width: 0, profile: 'cubic' },
    },
  };
  expect(addGroupPlacement(shapes, [])).toBeUndefined();
});
