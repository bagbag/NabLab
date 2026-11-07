import { expect, test } from 'vite-plus/test';

import { compositionActor, groupNode, identityCompositionFrame } from '../composition';
import {
  scalarObjectDefaults,
  type ScalarDocument,
  type ScalarFieldDefinition,
} from '../model/scalar-document';
import { validateSpatialObjectBase } from '../model/spatial-document';
import { advanceSpatialState, createSpatialState } from '../runtime/spatial-state';
import { createGaussianDocument, encodeScalarRecipe } from './fixtures/scalar-recipe';

test('shared metadata validates motion identity without coercing or rounding authored values', () => {
  const base = {
    ...scalarObjectDefaults('renamed'),
    motionKey: 'original',
    initialVelocity: { x: 0.12345678901234, y: -0.76543210987654 },
  };
  const saved = JSON.stringify(base);
  expect(() => validateSpatialObjectBase(base)).not.toThrow();
  expect(JSON.stringify(base)).toBe(saved);
  for (const motionKey of ['', 'x'.repeat(129), 0, null]) {
    expect(() => validateSpatialObjectBase({ ...base, motionKey } as unknown as typeof base)).toThrow(
      /motion identity/,
    );
  }
  for (const value of [
    { ...base, motion: { mode: 'invalid' } },
    { ...base, frame: { ...base.frame, size: 0 } },
    { ...base, initialVelocity: { x: NaN, y: 0 } },
    { ...base, wander: { cx: 0.5, cy: 0.5, inner: 0.2, outer: 0.1, rate: 1 } },
  ]) {
    expect(() => validateSpatialObjectBase(value as unknown as typeof base)).toThrow();
  }
});

function wanderDocument(id: string, motionKey?: string): ScalarDocument {
  const base = createGaussianDocument();
  const group = base.root.children[0];
  if (group.kind !== 'group' || group.children[0].kind !== 'field') {
    throw Error('Gaussian fixture changed');
  }
  const leaf: ScalarFieldDefinition = {
    ...group.children[0],
    id,
    ...(motionKey !== undefined ? { motionKey } : {}),
    motion: { mode: 'wander' },
    wander: { cx: 0.5, cy: 0.5, inner: 0.04, outer: 0.24, rate: 0.8 },
  };
  return { ...base, root: { ...base.root, children: [{ ...group, children: [leaf] }] } };
}

test('the actual motion adapter preserves Wander after a topology rename across ordinary ticks', () => {
  const original = wanderDocument('painted'),
    renamed = wanderDocument('painted-1', 'painted'),
    different = wanderDocument('painted-1');
  let a = createSpatialState(original.root),
    b = createSpatialState(renamed.root),
    c = createSpatialState(different.root);
  for (let tick = 0; tick < 120; tick++) {
    a = advanceSpatialState(original.root, a, 1 / 60);
    b = advanceSpatialState(renamed.root, b, 1 / 60);
    c = advanceSpatialState(different.root, c, 1 / 60);
    expect(b.poses['painted-1']).toEqual(a.poses.painted);
    expect(b.update).toBe(a.update);
    expect(b.time).toBe(a.time);
  }
  expect(c.poses['painted-1']).not.toEqual(a.poses.painted);
});

test('legacy group actor preserves topology identity and carries the separate motion key', () => {
  const group = groupNode('renamed', [], { motionKey: 'original' });
  const actor = compositionActor(group, identityCompositionFrame);
  expect(actor.id).toBe('renamed');
  expect(actor.motionKey).toBe('original');
  expect(compositionActor(groupNode('normal'), identityCompositionFrame).motionKey).toBeUndefined();
});

test('the v1 writer cannot silently downcast a motion identity override', () => {
  expect(() => encodeScalarRecipe(wanderDocument('renamed', 'original'))).toThrow(/version 2/);
  expect(() => encodeScalarRecipe(wanderDocument('same', 'same'))).not.toThrow();
  expect(() => encodeScalarRecipe(wanderDocument('normal'))).not.toThrow();
});
