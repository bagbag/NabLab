import { describe, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { planMorph, type MorphShowing } from '../model/scene-morph';

const flat = (document: FieldDocument): FieldObjectDefinition[] => {
  const nodes: FieldObjectDefinition[] = [];
  const visit = (node: FieldObjectDefinition) => {
    nodes.push(node);
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(document.root);
  return nodes;
};
const formulaOf = (node: FieldObjectDefinition, formula: string) =>
  node.kind === 'field' && node.producer.kind === 'influence' && node.producer.formula === formula;
const showingOf = (id: string, seed = 17): MorphShowing => {
  const { document, workspace } = initialMainRecipe(id, seed);
  return {
    document,
    poses: Object.fromEntries(flat(document).map((node) => [node.id, { frame: node.frame }])),
    camera: workspace.camera,
  };
};
const targetOf = (id: string) => {
  const { document, workspace } = initialMainRecipe(id);
  return { document, camera: workspace.camera };
};

describe('planMorph', () => {
  test('objects of one formula pair in order across two scenes, and the rest do not move', () => {
    const showing = showingOf('kaleido-droplets'),
      target = targetOf('cluster');
    const from = flat(showing.document).filter((node) => formulaOf(node, 'blob')),
      to = flat(target.document).filter((node) => formulaOf(node, 'blob'));
    expect(to.length).toBeGreaterThan(from.length);
    const step = planMorph(showing, target)!;
    const moved = new Set(
      step(0).operations.flatMap((operation) =>
        'targets' in operation ? operation.targets : 'target' in operation ? [operation.target] : [],
      ),
    );
    const blobs = to.filter((node) => moved.has(node.id)).map((node) => node.id);
    // Kaleido supplies fewer blobs than Cluster, so pairing follows the source count and tree order.
    expect(blobs.every((id, index) => id === to[index].id)).toBe(true);
    expect(blobs.length).toBeLessThanOrEqual(from.length);
    for (const node of to.slice(from.length)) {
      expect(moved.has(node.id)).toBe(false);
    }
    // step(0) puts each paired blob where its partner was showing.
    const start = applyFieldEdits(target.document, step(0).operations).document;
    const placed = flat(start).filter((node) => formulaOf(node, 'blob'));
    placed.slice(0, from.length).forEach((node, index) => {
      expect(node.frame).toEqual(from[index].frame);
      expect((node as (typeof from)[number] & { gain: number }).gain).toBe(
        (from[index] as typeof node & { gain: number }).gain,
      );
    });
  });

  test('step(1) leaves the target exactly, step(0.5) lies between and no integer or seed is touched', () => {
    const showing = showingOf('kaleido-droplets'),
      target = targetOf('nucleus');
    const step = planMorph(showing, target)!;
    expect(applyFieldEdits(target.document, step(1).operations).document).toEqual(target.document);
    expect(step(1).camera).toEqual(target.camera);
    const half = applyFieldEdits(target.document, step(0.5).operations).document;
    const original = flat(target.document),
      middle = flat(half),
      start = flat(applyFieldEdits(target.document, step(0).operations).document);
    middle.forEach((node, index) => {
      const lo = Math.min(start[index].frame.x, original[index].frame.x),
        hi = Math.max(start[index].frame.x, original[index].frame.x);
      expect(node.frame.x).toBeGreaterThanOrEqual(lo - 1e-12);
      expect(node.frame.x).toBeLessThanOrEqual(hi + 1e-12);
    });
    const allowed = new Set([
      'patch-spatial-transform',
      'patch-scalar-values',
      'patch-scalar-influence',
      'patch-scalar-aggregate',
    ]);
    for (const operation of step(0.5).operations) {
      expect(allowed.has(operation.kind)).toBe(true);
      const patch = 'patch' in operation ? (operation.patch as Record<string, unknown>) : {};
      expect(Object.keys(patch).every((key) => ['frame', 'gain', 'offset', 'softness'].includes(key))).toBe(
        true,
      );
    }
  });

  test('different formulas never pair, and a source a merge removed is skipped', () => {
    const waves = targetOf('waves');
    const step = planMorph(showingOf('droplets'), waves);
    const ids = new Set(
      flat(waves.document)
        .filter((node) => formulaOf(node, 'wave') || formulaOf(node, 'radialWave'))
        .map((node) => node.id),
    );
    const touched = (step?.(0).operations ?? []).flatMap((operation) =>
      'targets' in operation ? operation.targets : 'target' in operation ? [operation.target] : [],
    );
    expect(touched.some((id) => ids.has(id))).toBe(false);
    const showing = showingOf('kaleido-droplets'),
      first = flat(showing.document).find((node) => formulaOf(node, 'blob'))!;
    const target = targetOf('cluster'),
      firstTarget = flat(target.document).find((node) => formulaOf(node, 'blob'))!;
    const gone = {
      ...showing,
      poses: { ...showing.poses, [first.id]: { frame: first.frame, removed: true } },
    };
    // The removed source drops out of the order: the first target blob pairs with the second showing one.
    const second = flat(showing.document).filter((node) => formulaOf(node, 'blob'))[1];
    const start = applyFieldEdits(target.document, planMorph(gone, target)!(0).operations).document;
    expect(flat(start).find((node) => node.id === firstTarget.id)!.frame).toEqual(second.frame);
  });

  test('a pair starts from the pose showing, not the document frame', () => {
    const showing = showingOf('cluster'),
      target = targetOf('cluster'),
      first = flat(showing.document).find((node) => formulaOf(node, 'blob'))!;
    const moved = { ...first.frame, x: first.frame.x + 0.3 };
    const step = planMorph(
      { ...showing, poses: { ...showing.poses, [first.id]: { frame: moved } } },
      target,
    )!;
    const start = applyFieldEdits(target.document, step(0).operations).document;
    expect(flat(start).find((node) => node.id === first.id)!.frame.x).toBeCloseTo(moved.x, 12);
  });

  test('nothing moves for the same setup and camera', () => {
    const showing = showingOf('cluster'),
      target = targetOf('cluster');
    expect(planMorph(showing, target)).toBeUndefined();
    const camera = planMorph(showing, { ...target, camera: { x: 0.2, y: 0.5, zoom: 2 } })!;
    expect(camera(0.5).camera).toEqual({
      x: (showing.camera.x + 0.2) / 2,
      y: 0.5,
      zoom: (showing.camera.zoom + 2) / 2,
    });
  });
});

test('a body that left the box its partner may move in stays out of the glide', () => {
  const showing = showingOf('gravity-slingshot'),
    target = targetOf('gravity-lagrange'),
    probe = showing.poses.probe;
  const moved = (x: number) =>
    planMorph(
      {
        ...showing,
        poses: { ...showing.poses, probe: { ...probe, frame: { ...probe.frame, x } } },
      },
      target,
    )!(0).operations.filter((operation) => 'target' in operation && operation.target === 'planet');
  // The planet has the probe for a partner and may move in the unit square.
  expect(moved(0.9).length).toBeGreaterThan(0);
  expect(moved(1.1)).toEqual([]);
});
