import { expect, test, vi } from 'vite-plus/test';

import { scenePresentationObjects } from '../app/scene-callout-plan';
import * as field from '../field';
import type { FieldDocument } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { createFieldScene } from '../model/field-scenes';
import { createSpatialState, spatialWorldFrames } from '../runtime/spatial-state';
import { windBodies } from '../runtime/wind-bodies';

vi.mock('../field', { spy: true });

/** The bodies of a scene as the air sees them, and whether an edge had to be traced for them. */
const bodiesOf = (scene: FieldDocument, tilt?: number) => {
  const state = createSpatialState(scene.root);
  const { enabled } = scenePresentationObjects(scene, scene.root.id, state);
  const grid = [...enabled.values()].find((node) => node.kind === 'grid')!;
  const frames = spatialWorldFrames(scene.root, state);
  // Tracing an edge combines the shapes the body is made of.
  vi.mocked(field.createCombiner).mockClear();
  const bodies = windBodies(grid, enabled, frames, tilt);
  return { bodies, traced: vi.mocked(field.createCombiner).mock.calls.length > 0 };
};
const span = (values: readonly number[]) => ({ from: Math.min(...values), to: Math.max(...values) });

test('moving and tilting a body keeps its traced edge, a new shape is traced again', () => {
  const { document } = createFieldScene('grid-lbm-karman');
  const winged = applyFieldEdits(document, [
    { kind: 'set-enabled', targets: ['post-circle'], enabled: false },
    { kind: 'set-enabled', targets: ['post-wing'], enabled: true },
  ]).document;
  const wing = (scene: FieldDocument) => {
    const { bodies, traced } = bodiesOf(scene);
    return { ...bodies[0], traced };
  };
  const first = wing(winged);
  expect(first.form).toBe('post-wing');
  expect(first.traced).toBe(true);
  const moved = applyFieldEdits(winged, [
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

test("the tunnel's own wing is a NACA 0012 that turns about its quarter chord", () => {
  const { document } = createFieldScene('grid-lbm-wind-tunnel');
  const { bodies } = bodiesOf(document, 0);
  expect(bodies.map(({ id }) => id)).toEqual(['grid-lbm-wind-tunnel-grid']);
  const x = span(bodies[0].outline.map((point) => point.x)),
    y = span(bodies[0].outline.map((point) => point.y));
  expect(x.from).toBeCloseTo(0.3 - 0.075, 6);
  expect(x.to).toBeCloseTo(0.3 + 0.225, 6);
  // 12 % of the chord thick, half of it on each side.
  expect(y.from).toBeCloseTo(0.43 - 0.018, 4);
  expect(y.to).toBeCloseTo(0.43 + 0.018, 4);
  // Positive lifts the nose, so the tail goes down.
  const [tilted] = bodiesOf(document, 10).bodies,
    tail = tilted.outline.reduce((a, b) => (b.x > a.x ? b : a));
  expect(tail.y).toBeCloseTo(0.43 + 0.225 * Math.sin(Math.PI / 18), 4);
});

test('the van and the Ahmed body stand over the belt in their true proportions', () => {
  const { bodies } = bodiesOf(createFieldScene('grid-lbm-car').document);
  expect(bodies.map(({ form }) => form)).toEqual(['front-van', 'rear-ahmed']);
  const [van, ahmed] = bodies.map(({ outline }) => ({
    x: span(outline.map((point) => point.x)),
    y: span(outline.map((point) => point.y)),
  }));
  expect(van.x.to - van.x.from).toBeCloseTo(0.36, 2);
  expect(van.y.to - van.y.from).toBeCloseTo(0.133, 2);
  // 1044 by 288 mm, 50 mm above the ground, and 0.34 long here.
  const scale = 0.34 / 1044;
  expect(ahmed.x.to - ahmed.x.from).toBeCloseTo(0.34, 2);
  expect(ahmed.y.to - ahmed.y.from).toBeCloseTo(288 * scale, 2);
  expect(0.86 - ahmed.y.to).toBeCloseTo(50 * scale, 2);
});
