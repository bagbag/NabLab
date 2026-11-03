import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import {
  sourceNode,
  groupNode,
  reparentCompositionNode,
  advanceComposition,
  compositionWorldEntries,
} from '../composition.ts';
import { createSources, orbitalPosition } from '../field.ts';
import { createGaussianDocument, createPaintedSaddleDocument } from '../model/scalar-document.ts';
import { lowerScalarDocument } from '../runtime/scalar-plan.ts';
import { createScalarState, advanceScalarState, scalarWorldFrames } from '../runtime/scalar-state.ts';

test('fixed ticks advance runtime poses without changing authored definitions or double-moving a child', () => {
  const document = createGaussianDocument(),
    initial = createScalarState(document),
    original = JSON.stringify(document);
  let state = initial;
  for (let tick = 0; tick < 60; tick++) {
    state = advanceScalarState(document, state);
  }
  assert.equal(state.tick, 60);
  assert.equal(state.time, 1);
  assert.equal(JSON.stringify(document), original);
  assert.equal(initial.poses.moving.frame.x, 0.5);
  assert.equal(state.poses.blob.frame.x, 0.5);
  assert.ok(state.poses.moving.frame.x > 0.5);
  assert.equal(scalarWorldFrames(document, state).get('blob').x, state.poses.moving.frame.x);
});

test('disabled subtrees freeze runtime while the shared analytic clock continues', () => {
  const document = createGaussianDocument();
  document.root.children[0].enabled = false;
  const before = createScalarState(document),
    after = advanceScalarState(document, before);
  assert.equal(after.poses.moving, before.poses.moving);
  assert.equal(after.poses.blob, before.poses.blob);
  assert.equal(after.time, 1 / 60);
  const lowered = lowerScalarDocument(document, after);
  assert.deepEqual(lowered.custom, []);
  assert.equal(lowered.plan.instructions.length, 1);
});

test('native Gaussian lowering has no CPU grid/input and preserves full signed affine transforms', () => {
  const document = createGaussianDocument();
  document.root.children[0].frame.rotation = -0.35;
  document.root.children[0].frame.size = 0.7;
  const state = createScalarState(document),
    lowered = lowerScalarDocument(document, state);
  assert.deepEqual(lowered.inputBindings, []);
  assert.deepEqual(lowered.custom, []);
  const gaussian = lowered.plan.instructions.find((instruction) => instruction.kind === 'gaussian');
  const frame = scalarWorldFrames(document, state).get('blob');
  const [a, b, tx, c, d, ty] = gaussian.inverse;
  assert.ok(Math.abs(a * frame.x + b * frame.y + tx) < 1e-14);
  assert.ok(Math.abs(c * frame.x + d * frame.y + ty) < 1e-14);
  assert.equal(lowered.plan.instructions[lowered.plan.result].id, 'root');
});

test('custom lowering sends only metadata and never compiles disabled or enabled code', () => {
  const document = createGaussianDocument();
  document.root.children[0].children[0].producer = {
    kind: 'influence',
    formula: 'custom',
    code: '(()=>{throw Error("unsafe")})()',
    softness: 0.18,
  };
  const lowered = lowerScalarDocument(document, createScalarState(document));
  assert.equal(lowered.custom[0].id, 'blob');
  assert.deepEqual(lowered.inputBindings, [{ kind: 'custom', id: 'blob' }]);
  document.root.children[0].enabled = false;
  document.selectedField.object = 'blob';
  const disabled = lowerScalarDocument(document, createScalarState(document));
  assert.deepEqual(disabled.custom, []);
  assert.equal(disabled.plan.instructions[disabled.plan.result].value, 0);
});

test('painted scalar input keeps endpoint layout and interpolates authored values without changing them', () => {
  const document = createPaintedSaddleDocument();
  document.samples = 3;
  const lowered = lowerScalarDocument(document, createScalarState(document));
  assert.deepEqual([...lowered.inputBindings[0].values], [1, 0.5, 0, 0.5, 0.5, 0.5, 0, 0.5, 1]);
  assert.deepEqual(document.root.children[0].producer.values, [1, 0, 0, 1]);
});

test('disabled first subtraction operand remains zero rather than promoting the next child to base', () => {
  const document = createGaussianDocument(),
    moving = document.root.children[0];
  moving.aggregate.method = 'subtract';
  const second = structuredClone(moving.children[0]);
  second.id = 'other';
  moving.children[0].enabled = false;
  moving.children.push(second);
  const plan = lowerScalarDocument(document, createScalarState(document)).plan;
  const group = plan.instructions.find((instruction) => instruction.id === 'moving');
  assert.equal(plan.instructions[group.operands[0]].kind, 'constant');
  assert.equal(plan.instructions[group.operands[1]].id, 'other');
});

test('data-only runtime preserves tangent orbit domains after scaled and rotated reparenting', () => {
  const orbit = { cx: 0.5, cy: 0.5, rx: 0.5, ry: 0.5, angle: 0.2, phase: 0.3, speed: 0.7 };
  const leaf = sourceNode(
    { ...createSources()[0], id: 'a', ...orbitalPosition(orbit), orbit },
    { motion: { mode: 'orbit' } },
  );
  const definition = (node) => {
    const base = {
      id: node.id,
      name: node.name,
      enabled: node.enabled !== false,
      frame: {
        x: node.x,
        y: node.y,
        size: node.kind === 'group' ? node.size : node.radius,
        rotation: node.rotation ?? 0,
      },
      initialVelocity: { x: node.vx, y: node.vy },
      motion: node.motion ?? { mode: 'inherit' },
      ...(node.domain ? { domain: { ...node.domain } } : {}),
      ...(node.orbit ? { orbit: { ...node.orbit } } : {}),
    };
    return node.kind === 'group'
      ? {
          ...base,
          kind: 'group',
          memberMotion: node.memberMotion,
          aggregate: { kind: 'scalar', method: node.method, gain: node.strength, offset: node.offset },
          children: node.children.map(definition),
        }
      : {
          ...base,
          kind: 'field',
          gain: node.strength,
          offset: node.offset ?? 0,
          producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
        };
  };
  for (let i = 0; i < 40; i++) {
    const before = groupNode('root', [
      leaf,
      groupNode('tiny', [], { x: 0.7, y: 0.6, size: 0.1 + i * 0.013, rotation: i * 0.123 }),
    ]);
    const root = reparentCompositionNode(before, 'a', 'tiny');
    const document = { ...createGaussianDocument(), root: definition(root) };
    const state = advanceScalarState(document, createScalarState(document));
    const expected = compositionWorldEntries(advanceComposition(root, 1 / 60)).find(
      (entry) => entry.node.id === 'a',
    ).frame;
    const actual = scalarWorldFrames(document, state).get('a');
    assert.ok(Math.abs(actual.x - expected.x) < 1e-12);
    assert.ok(Math.abs(actual.y - expected.y) < 1e-12);
  }
});
