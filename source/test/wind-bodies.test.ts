import { expect, test, vi } from 'vite-plus/test';

import { scenePresentationObjects } from '../app/scene-callout-plan';
import * as field from '../field';
import type { FieldDocument } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { createFieldScene } from '../model/field-scenes';
import { createSpatialState, spatialWorldFrames } from '../runtime/spatial-state';
import { windBodies } from '../runtime/wind-bodies';

vi.mock('../field', { spy: true });

test('moving and tilting a wing keeps its traced edge, a new shape is traced again', () => {
  const { document } = createFieldScene('grid-lbm-wind-tunnel');
  const wing = (scene: FieldDocument) => {
    const state = createSpatialState(scene.root);
    const { enabled } = scenePresentationObjects(scene, document.root.id, state);
    const grid = [...enabled.values()].find((node) => node.kind === 'grid')!;
    const frames = spatialWorldFrames(scene.root, state);
    // Tracing the edge combines the shapes the wing is made of.
    vi.mocked(field.createCombiner).mockClear();
    const [body] = windBodies(grid, enabled, frames);
    return { ...body, traced: vi.mocked(field.createCombiner).mock.calls.length > 0 };
  };
  const first = wing(document);
  expect(first.traced).toBe(true);
  const moved = applyFieldEdits(document, [
    { kind: 'patch-spatial-transform', target: first.id, patch: { frame: { x: 0.8, rotation: 0.4 } } },
  ]).document;
  const second = wing(moved);
  expect(second.traced).toBe(false);
  expect(second.outline).not.toEqual(first.outline);
  const blended = applyFieldEdits(moved, [
    {
      kind: 'patch-scalar-aggregate',
      target: first.form,
      patch: { blend: { width: 0.05, profile: 'cubic' } },
    },
  ]).document;
  const third = wing(blended);
  expect(third.traced).toBe(true);
  expect(third.outline).not.toEqual(second.outline);
});
