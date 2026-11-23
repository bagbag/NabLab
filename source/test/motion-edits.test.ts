import { expect, test } from 'vite-plus/test';

import type { CompositionMotion } from '../composition.ts';
import { defaultMotionSettings } from '../field.ts';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
} from '../model/field-document.ts';
import { defaultSliceRate } from '../model/field-document.ts';
import { applyFieldEdits, type FieldEditOperation } from '../model/field-edits.ts';
import { defaultGridDefinition } from '../model/grid-field.ts';
import type { SpatialObjectBase } from '../model/spatial-document.ts';
import { advanceSpatialState, createSpatialState, reconcileSpatialEdits } from '../runtime/spatial-state.ts';

const drift = { mode: 'drift', settings: defaultMotionSettings } as const satisfies CompositionMotion;
const base = (id: string, x: number, motion: CompositionMotion): SpatialObjectBase => ({
  id,
  name: id,
  enabled: true,
  frame: { x, y: 0.5, size: 0.1, rotation: 0 },
  initialVelocity: { x: 0.05, y: 0.03 },
  motion,
});
const leaf = (id: string, x: number, motion: CompositionMotion): FieldObjectDefinition => ({
  ...base(id, x, motion),
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula: 'blob', code: 'blob', softness: 0.12 },
});
const group = (
  id: string,
  motion: CompositionMotion,
  memberMotion: CompositionMotion,
  children: FieldObjectDefinition[],
): FieldGroupDefinition => ({
  ...base(id, 0.5, motion),
  frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
  initialVelocity: { x: 0, y: 0 },
  kind: 'group',
  children,
  memberMotion,
  aggregate: { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
});

/**
 * Members of `members`: `inherits` takes mode and settings; `ownMode` names a mode but takes the settings;
 * `own` is fully explicit. `nested` is a group with its own motion whose members inherit, so `grandchild`
 * follows `members` through it.
 */
function fixture(): FieldDocument {
  const members = group('members', { mode: 'still' }, drift, [
    leaf('inherits', 0.3, { mode: 'inherit' }),
    leaf('ownMode', 0.4, { mode: 'drift' }),
    leaf('own', 0.5, { mode: 'drift', settings: { ...defaultMotionSettings, activity: 0.9 } }),
    group('nested', { mode: 'still', settings: defaultMotionSettings }, { mode: 'inherit' }, [
      leaf('grandchild', 0.6, { mode: 'inherit' }),
    ]),
  ]);
  const living: FieldGroupDefinition = {
    ...group('living', { mode: 'still' }, { mode: 'still' }, [members]),
    aggregate: null,
  };
  const paint: FieldObjectDefinition = {
    ...base('paint', 0.5, { mode: 'still' }),
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    initialVelocity: { x: 0, y: 0 },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
  };
  const root: FieldGroupDefinition = {
    ...group('root', { mode: 'still' }, { mode: 'still' }, [paint, living]),
    aggregate: null,
  };
  const document = { format: 'nablab', version: 2, root } as const;
  validateFieldDocument(document, { painted: 'paint', living: 'living', scalarAggregate: 'members' });
  return document;
}

const memberMotion = (motion: CompositionMotion): FieldEditOperation => ({
  kind: 'patch-motion',
  targets: ['members'],
  patch: { memberMotion: motion },
});

test('patch-motion sets member motion and its inverse restores the authored document', () => {
  const document = fixture();
  const wander = { mode: 'wander', settings: defaultMotionSettings } as const;
  const edited = applyFieldEdits(document, [memberMotion(wander)]);
  const members = edited.document.root.children[1] as FieldGroupDefinition;
  expect((members.children[0] as FieldGroupDefinition).memberMotion).toEqual(wander);
  expect(edited.inverse).toEqual([memberMotion(drift)]);

  const undone = applyFieldEdits(edited.document, edited.inverse);
  expect(undone.document).toEqual(document);
  expect(undone.inverse).toEqual([memberMotion(wander)]);
  expect(undone.spatialTargets).toEqual(edited.spatialTargets);

  const own = applyFieldEdits(document, [
    { kind: 'patch-motion', targets: ['inherits'], patch: { motion: { mode: 'vortex' } } },
  ]);
  expect(own.inverse).toEqual([
    { kind: 'patch-motion', targets: ['inherits'], patch: { motion: { mode: 'inherit' } } },
  ]);
  expect(own.spatialTargets).toEqual(['inherits']);
});

test('patch-motion refuses member motion on a source, motion on a wrapper or a moving grid; a no-op has no inverse or spatial target', () => {
  const document = fixture();
  expect(() =>
    applyFieldEdits(document, [
      { kind: 'patch-motion', targets: ['inherits'], patch: { memberMotion: { mode: 'drift' } } },
    ]),
  ).toThrow(/no members/);
  // Edits revalidate only changed payloads, so these refusals alone keep the wrapper and grid placement rules.
  const vortex = { motion: { mode: 'vortex' } } as const;
  expect(() =>
    applyFieldEdits(document, [{ kind: 'patch-motion', targets: ['living'], patch: vortex }]),
  ).toThrow(/experiment wrapper 'living'/);
  const members = document.root.children[1] as FieldGroupDefinition;
  const pond: FieldObjectDefinition = {
    ...base('pond', 0.5, { mode: 'still' }),
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    kind: 'grid',
    grid: defaultGridDefinition('wave'),
  };
  const withGrid: FieldDocument = {
    ...document,
    root: {
      ...document.root,
      children: [
        document.root.children[0],
        { ...members, children: [{ ...(members.children[0] as FieldGroupDefinition), children: [pond] }] },
      ],
    },
  };
  expect(() =>
    applyFieldEdits(withGrid, [{ kind: 'patch-motion', targets: ['pond'], patch: vortex }]),
  ).toThrow(/keeps Still motion/);
  const unchanged = applyFieldEdits(document, [memberMotion(drift)]);
  expect(unchanged.inverse).toEqual([]);
  expect(unchanged.spatialTargets).toEqual([]);
  expect(unchanged.document).toBe(document);
});

// The open premise (fx-02pdg): the group's inheriting members are not all the objects a member-motion edit
// reaches. Settings inherit apart from the mode, so `ownMode` follows a settings change, and `grandchild` follows
// through `nested`.
test('a member-motion change targets every object whose resolved motion changes, and no other', () => {
  const document = fixture();
  const modeChange = applyFieldEdits(document, [memberMotion({ ...drift, mode: 'wander' })]);
  expect(modeChange.spatialTargets.toSorted()).toEqual(['grandchild', 'inherits']);
  const settingsChange = applyFieldEdits(document, [
    memberMotion({ ...drift, settings: { ...defaultMotionSettings, activity: 0.1 } }),
  ]);
  expect(settingsChange.spatialTargets.toSorted()).toEqual(['grandchild', 'inherits', 'ownMode']);
});

test('a member-motion edit, its Undo and its Redo continue exactly the affected members from where they are', () => {
  const document = fixture();
  let state = createSpatialState(document.root);
  for (let step = 0; step < 4; step++) {
    state = advanceSpatialState(document.root, state, 0.25, defaultSliceRate);
  }
  const reconcile = (from: FieldDocument, operations: readonly FieldEditOperation[]) => {
    const applied = applyFieldEdits(from, operations);
    const index = new Map<string, SpatialObjectBase>();
    const visit = (node: FieldObjectDefinition) => {
      index.set(node.id, node);
      if (node.kind === 'group') {
        node.children.forEach(visit);
      }
    };
    visit(applied.document.root);
    const targets = applied.spatialTargets.map((id) => ({ before: index.get(id)!, after: index.get(id)! }));
    return { applied, state: reconcileSpatialEdits(applied.document.root, state, targets) };
  };
  const forward = reconcile(document, [memberMotion({ ...drift, mode: 'vortex' })]);
  expect(forward.applied.spatialTargets.toSorted()).toEqual(['grandchild', 'inherits']);
  // Nothing restarts: the clock, every pose and its motion epoch stay as they were.
  expect(forward.state).toBe(state);
  const vortexStep = advanceSpatialState(
      forward.applied.document.root,
      forward.state,
      1 / 60,
      defaultSliceRate,
    ),
    driftStep = advanceSpatialState(document.root, state, 1 / 60, defaultSliceRate);
  for (const id of ['inherits', 'grandchild']) {
    expect(vortexStep.poses[id].frame).not.toEqual(driftStep.poses[id].frame);
    expect(
      Math.hypot(
        vortexStep.poses[id].frame.x - state.poses[id].frame.x,
        vortexStep.poses[id].frame.y - state.poses[id].frame.y,
      ),
    ).toBeLessThan(0.3 / 60);
  }
  const undone = reconcile(forward.applied.document, forward.applied.inverse);
  expect(undone.applied.document).toEqual(document);
  expect(undone.state).toBe(state);
  const redone = reconcile(undone.applied.document, undone.applied.inverse);
  expect(redone.applied.document).toEqual(forward.applied.document);
  expect(redone.state).toBe(state);
});

// The replay pose Undo and Redo send (a motion edit no longer does): driven here by a member-motion target list
// only because it reaches nested and inheriting members.
test('the restart-affected replay puts exactly the listed targets back at their authored setup on the running clock', () => {
  const document = fixture();
  let state = createSpatialState(document.root);
  for (let step = 0; step < 4; step++) {
    state = advanceSpatialState(document.root, state, 0.25, defaultSliceRate);
  }
  const edited = applyFieldEdits(document, [memberMotion({ ...drift, mode: 'wander' })]);
  const index = new Map<string, SpatialObjectBase>();
  const visit = (node: FieldObjectDefinition) => {
    index.set(node.id, node);
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(edited.document.root);
  const restarted = reconcileSpatialEdits(
    edited.document.root,
    state,
    edited.spatialTargets.map((id) => ({ before: index.get(id)!, after: index.get(id)! })),
    'restart-affected',
  );
  for (const id of ['inherits', 'grandchild']) {
    expect(state.poses[id].frame).not.toEqual(index.get(id)!.frame);
    expect(restarted.poses[id].frame).toEqual(index.get(id)!.frame);
    expect(restarted.poses[id].motionEpochTime).toBe(state.time);
  }
  for (const id of ['ownMode', 'own', 'nested', 'members']) {
    expect(restarted.poses[id]).toBe(state.poses[id]);
  }
  expect(restarted.time).toBe(state.time);
});
