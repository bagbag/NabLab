import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import {
  sourceNode,
  groupNode,
  createComposition,
  validateComposition,
  compositionLeaves,
  compositionWorldEntries,
  advanceComposition,
  findCompositionNode,
  mapComposition,
  updateCompositionNode,
  addCompositionNode,
  deleteCompositionNodes,
  groupCompositionNodes,
  reparentCompositionNode,
  ungroupCompositionNode,
  normalizeTargetDomain,
} from '../composition.ts';
import {
  createSources,
  sourceFormulas,
  advanceSourceActors,
  advanceSourceTargets,
  defaultMotionSettings,
  orbitalPosition,
} from '../field.ts';

const plain = (x) => JSON.parse(JSON.stringify(x));
const near = (a, b, eps = 1e-12) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const constant = (id, value, options = {}) =>
  sourceNode({
    ...createSources()[0],
    id,
    name: id,
    x: 0.5,
    y: 0.5,
    vx: 0,
    vy: 0,
    radius: 0.1,
    shape: 'custom',
    evaluate: () => value,
    ...options,
  });
const leafGeometry = (root) => new Map(compositionLeaves(root).map((e) => [e.source.id, e.source]));
function geometryNear(a, b) {
  for (const [id, s] of leafGeometry(a)) {
    const v = leafGeometry(b).get(id);
    assert.ok(v, id);
    for (const key of ['x', 'y', 'vx', 'vy', 'radius']) {
      near(s[key], v[key]);
    }
    near(s.rotation ?? 0, v.rotation ?? 0);
    if (s.orbit) {
      for (const key of Object.keys(s.orbit)) {
        near(s.orbit[key], v.orbit[key]);
      }
    }
    if (s.wander) {
      for (const key of Object.keys(s.wander)) {
        near(s.wander[key], v.wander[key]);
      }
    }
  }
}

test('nested frames rotate anisotropic leaves and preserve zero-rotation legacy geometry', () => {
  const p = sourceFormulas.find((p) => p.id === 'ellipse'),
    leaf = sourceNode({
      ...createSources()[0],
      id: 'ellipse',
      x: 0.7,
      y: 0.4,
      radius: 0.2,
      rotation: 0.3,
      evaluate: p.evaluate,
    });
  const group = groupNode('g', [leaf], { x: 0.4, y: 0.6, size: 0.5, rotation: 0.7 }),
    root = groupNode('root', [group]);
  const derived = compositionLeaves(root)[0].source;
  near(derived.x, 0.4 + 0.5 * (0.2 * Math.cos(0.7) + 0.1 * Math.sin(0.7)));
  near(derived.radius, 0.1);
  near(derived.rotation, 1);
});

test('trees reject duplicate ids, sharing, cycles, invalid references and invalid active transforms', () => {
  const a = constant('a', 1);
  for (const root of [
    groupNode('root', [a, a]),
    groupNode('root', [a, constant('a', 2)]),
    groupNode('root', [groupNode('g', [], { size: 0 })]),
  ]) {
    assert.throws(() => validateComposition(root));
  }
  const root = groupNode('root');
  root.children.push(root);
  assert.throws(() => validateComposition(root), /single-parent/);
  const valid = createComposition(createSources());
  assert.throws(() => updateCompositionNode(valid, 'missing', (n) => n), /Unknown/);
  assert.throws(() => deleteCompositionNodes(valid, ['root']), /Cannot delete/);
});

test('immutable updates retain untouched branches and validate atomically', () => {
  const left = groupNode('left', [constant('a', 1)]),
    right = groupNode('right', [constant('b', 2)]),
    root = groupNode('root', [left, right]),
    before = plain(root);
  const changed = updateCompositionNode(root, 'a', (node) => ({ ...node, strength: 2 }));
  assert.equal(changed.children[1], right);
  assert.notEqual(changed.children[0], left);
  assert.deepEqual(plain(root), before);
  assert.throws(() => updateCompositionNode(root, 'a', (node) => ({ ...node, radius: 0 })));
  assert.deepEqual(plain(root), before);
  const added = addCompositionNode(changed, 'right', constant('c', 3));
  assert.ok(findCompositionNode(added, 'c'));
  const deleted = deleteCompositionNodes(added, ['c']);
  assert.equal(findCompositionNode(deleted, 'c'), null);
  assert.equal(
    mapComposition(root, (node) => node),
    root,
  );
});

function editingTree() {
  const orbit = { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1, angle: 0.2, phase: 0.4, speed: 0.7 },
    position = orbitalPosition(orbit);
  const a = constant('a', 1, {
    ...position,
    vx: 0.03,
    vy: -0.04,
    rotation: 0.2,
    orbit,
    wander: { cx: 0.5, cy: 0.5, inner: 0.1, outer: 0.3, rate: 1 },
  });
  const b = constant('b', 2, { x: 0.6, y: 0.3, vx: -0.02, vy: 0.01 });
  return groupNode('root', [
    groupNode('left', [a], { x: 0.3, y: 0.4, size: 0.4, rotation: 0.3 }),
    groupNode('right', [b], { x: 0.7, y: 0.6, size: 0.6, rotation: -0.4 }),
    constant('untouched', 3),
  ]);
}

test('reparenting preserves world geometry, velocity, orbit/wander paths and travelling motion domains', () => {
  const root = editingTree(),
    before = plain(root),
    next = reparentCompositionNode(root, 'a', 'right');
  geometryNear(root, next);
  assert.deepEqual(plain(root), before);
  const moved = findCompositionNode(next, 'a');
  assert.ok(moved.domain);
  assert.notEqual(moved, findCompositionNode(root, 'a'));
  assert.equal(next.children[2], root.children[2]);
  assert.throws(() => reparentCompositionNode(root, 'left', 'left'), /cycle/);
  const normalized = normalizeTargetDomain(moved, findCompositionNode(next, 'right').children);
  near(normalized.actors[normalized.index].x, findCompositionNode(root, 'a').x);
});

test('grouping uses lowest common parent and ungrouping preserves geometry and source order', () => {
  const root = editingTree(),
    grouped = groupCompositionNodes(root, ['a', 'b'], 'pair', { size: 0.8, rotation: 0.5 });
  geometryNear(root, grouped);
  const pair = findCompositionNode(grouped, 'pair');
  assert.equal(pair.kind, 'group');
  assert.deepEqual(plain(pair.children.map((n) => n.id)), ['a', 'b']);
  assert.equal(pair.motion.mode, 'still');
  assert.equal(pair.memberMotion.mode, 'inherit');
  const restored = ungroupCompositionNode(grouped, 'pair');
  geometryNear(root, restored);
  assert.equal(findCompositionNode(restored, 'pair'), null);
  assert.equal(grouped.children.at(-1), root.children.at(-1));
});

test('grouping parent selections subsumes descendants without duplicate membership', () => {
  const root = editingTree(),
    grouped = groupCompositionNodes(root, ['left', 'a', 'b'], 'compound');
  assert.equal(compositionLeaves(grouped).length, 3);
  assert.deepEqual(plain(findCompositionNode(grouped, 'compound').children.map((n) => n.id)), ['left', 'b']);
  geometryNear(root, grouped);
});

test('inherited defaults follow a new parent while explicit motion/settings survive', () => {
  const a = constant('a', 1),
    b = constant('b', 2);
  b.motion = { mode: 'orbit', settings: { ...defaultMotionSettings, swirl: 2 } };
  const root = groupNode('root', [
    groupNode('left', [a, b], { memberMotion: { mode: 'drift' } }),
    groupNode('right', [], { memberMotion: { mode: 'flow' } }),
  ]);
  const moved = reparentCompositionNode(reparentCompositionNode(root, 'a', 'right'), 'b', 'right');
  const entries = compositionWorldEntries(moved);
  assert.equal(entries.find((e) => e.node.id === 'a').motion.mode, 'flow');
  assert.equal(entries.find((e) => e.node.id === 'b').motion.mode, 'orbit');
  assert.equal(findCompositionNode(moved, 'b').motion, b.motion);
  const nested = groupNode('g', [constant('c', 1)], {
      motion: { mode: 'orbit' },
      memberMotion: { mode: 'inherit' },
    }),
    tree = groupNode('root', [nested], { memberMotion: { mode: 'flow' } });
  assert.equal(compositionWorldEntries(tree).find((e) => e.node.id === 'c').motion.mode, 'flow');
});

test('target-only actor boundary observes a stationary neighbor without advancing it', () => {
  const a = { ...createSources()[0], x: 0.4, y: 0.5, vx: 0, vy: 0 },
    b = { ...createSources()[1], x: 0.6, y: 0.5, vx: 0.1, vy: 0.2 };
  const before = plain([a, b]),
    proposed = advanceSourceTargets([a, b], [0], 1 / 30, 'collapse');
  assert.deepEqual(plain([a, b]), before);
  assert.deepEqual(plain(proposed[1]), before[1]);
  assert.ok(proposed[0].x > a.x);
  const root = groupNode('root', [
      sourceNode(a, { motion: { mode: 'collapse' } }),
      sourceNode(b, { motion: { mode: 'still' } }),
    ]),
    next = advanceComposition(root, 1 / 30);
  near(findCompositionNode(next, a.id).x, proposed[0].x);
  assert.equal(findCompositionNode(next, b.id), root.children[1]);
});

test('flat motion compatibility uses shared kernels for every existing mode', () => {
  for (const mode of [
    'drift',
    'attract',
    'repel',
    'orbit',
    'cursor',
    'still',
    'collapse',
    'vortex',
    'flow',
    'wander',
    'turbulent',
  ]) {
    const flat = createSources(),
      root = createComposition(flat, 'sum', mode),
      next = advanceComposition(root, 1 / 30, undefined, 2);
    advanceSourceActors(flat, 1 / 30, mode, undefined, 2);
    for (const entry of compositionLeaves(next)) {
      const expected = flat.find((s) => s.id === entry.source.id);
      for (const key of ['x', 'y', 'vx', 'vy']) {
        near(entry.source[key], expected[key], 2e-14);
      }
    }
  }
});

test('parent and child motion proposals share old transforms and commit local poses together', () => {
  const leaf = constant('a', 1, { vx: 0.1 }),
    group = groupNode('g', [leaf], { vx: 0.1, motion: { mode: 'drift' }, memberMotion: { mode: 'drift' } }),
    root = groupNode('root', [group]),
    next = advanceComposition(root, 1 / 30);
  near(findCompositionNode(next, 'g').x, 0.5 + 0.1 / 30);
  near(findCompositionNode(next, 'a').x, 0.5 + 0.1 / 30);
  near(compositionLeaves(next)[0].source.x, 0.5 + 0.2 / 30);
  assert.equal(findCompositionNode(root, 'a').x, 0.5);
});

test('disabled subtrees freeze local pose/path state while enabled ancestors carry their geometry', () => {
  const frozen = groupNode('off', [constant('a', 1)], { enabled: false }),
    moving = groupNode('moving', [frozen], { vx: 0.1, motion: { mode: 'drift' } }),
    root = groupNode('root', [moving]),
    next = advanceComposition(root, 0.1);
  assert.equal(findCompositionNode(next, 'off'), frozen);
  assert.equal(findCompositionNode(next, 'a'), frozen.children[0]);
  assert.ok(findCompositionNode(next, 'moving').x > 0.5);
  assert.equal(compositionLeaves(next).length, 0);
});

test('travelling domains retain drift behavior when reparented outside new parent unit square', () => {
  const a = constant('a', 1, { x: 0.15, y: 0.25, vx: 0.04, vy: -0.02 });
  a.motion = { mode: 'drift' };
  const root = groupNode('root', [a, groupNode('tiny', [], { x: 0.8, y: 0.8, size: 0.1, rotation: 0.4 })]),
    moved = reparentCompositionNode(root, 'a', 'tiny');
  assert.ok(findCompositionNode(moved, 'a').x < 0);
  geometryNear(root, moved);
  geometryNear(advanceComposition(root, 0.1), advanceComposition(moved, 0.1));
});

test('orbital reparenting preserves world path phase and stationary explicit children', () => {
  const root = editingTree();
  findCompositionNode(root, 'a').motion = { mode: 'orbit' };
  const moved = reparentCompositionNode(root, 'a', 'right');
  geometryNear(advanceComposition(root, 0.1), advanceComposition(moved, 0.1));
  assert.equal(findCompositionNode(root, 'a').orbit.phase, 0.4);
});

test('all motion proposals fail atomically on invalid enabled metadata', () => {
  const root = groupNode(
    'root',
    [
      constant('a', 1, { vx: 0.1 }),
      constant('bad', 1, { orbit: { cx: 0.5, cy: 0.5, rx: 2, ry: 2, angle: 0, phase: 0, speed: 1 } }),
    ],
    { memberMotion: { mode: 'drift' } },
  );
  root.children[1].motion = { mode: 'orbit' };
  const before = plain(root);
  assert.throws(() => advanceComposition(root, 0.1), /bad.*ellipse/);
  assert.deepEqual(plain(root), before);
  assert.throws(() => advanceComposition(root, -1));
  assert.throws(() => advanceComposition(root, 0.1, { x: NaN, y: 0 }));
});

test('mutable edit callbacks work on isolated drafts and preserve rejected nested state', () => {
  const root = editingTree(),
    before = plain(root);
  const next = updateCompositionNode(root, 'a', (draft) => {
    draft.radius = 0.2;
    draft.orbit.phase = 1;
  });
  assert.equal(findCompositionNode(next, 'a').radius, 0.2);
  assert.equal(findCompositionNode(next, 'a').orbit.phase, 1);
  assert.deepEqual(plain(root), before);
  assert.throws(() =>
    updateCompositionNode(root, 'left', (draft) => {
      draft.children[0].orbit.phase = 3;
      draft.size = 0;
    }),
  );
  assert.deepEqual(plain(root), before);
  const mapped = mapComposition(root, (draft) => {
    if (draft.id === 'a') {
      draft.offset = 0.3;
    }
  });
  assert.equal(findCompositionNode(mapped, 'a').offset, 0.3);
  assert.deepEqual(plain(root), before);
});

test('mixed moving controllers propose from a common unchanged sibling snapshot in their own domains', () => {
  const a = constant('a', 1, { x: 0.35, y: 0.4, vx: 0.03 }),
    b = constant('b', 1, { x: 0.7, y: 0.6, vy: -0.02 });
  a.motion = { mode: 'collapse' };
  b.motion = { mode: 'repel' };
  b.domain = { x: 0.6, y: 0.6, size: 0.8, rotation: 0.3 };
  const root = groupNode('root', [a, b]),
    expected = new Map();
  for (const node of [a, b]) {
    const n = normalizeTargetDomain(node, [a, b]);
    const p = advanceSourceTargets(n.actors, [n.index], 1 / 30, node.motion.mode, undefined, 2)[n.index];
    const c = Math.cos(n.domain.rotation),
      s = Math.sin(n.domain.rotation);
    expected.set(node.id, {
      x: n.domain.x + n.domain.size * (c * (p.x - 0.5) - s * (p.y - 0.5)),
      y: n.domain.y + n.domain.size * (s * (p.x - 0.5) + c * (p.y - 0.5)),
    });
  }
  const next = advanceComposition(root, 1 / 30, undefined, 2);
  for (const [id, p] of expected) {
    near(findCompositionNode(next, id).x, p.x);
    near(findCompositionNode(next, id).y, p.y);
  }
});

test('local bounds travel continuously with a moving parent group', () => {
  const leaf = constant('a', 1, { x: 0.97, y: 0.5, vx: 0.3 }),
    group = groupNode('g', [leaf], {
      x: 0.3,
      y: 0.5,
      size: 0.2,
      vx: 0.04,
      motion: { mode: 'drift' },
      memberMotion: { mode: 'drift' },
    });
  let root = groupNode('root', [group]);
  for (let i = 0; i < 300; i++) {
    root = advanceComposition(root, 1 / 60, undefined, i / 60);
    const a = findCompositionNode(root, 'a');
    assert.ok(a.x >= 0.02 && a.x <= 0.98);
  }
  const moved = findCompositionNode(root, 'g');
  assert.ok(moved.x > 0.3);
  const world = compositionLeaves(root)[0].source;
  assert.ok(world.x >= moved.x - 0.1 && world.x <= moved.x + 0.1);
});

test('tangent orbit paths survive similarity-frame normalization after reparenting', () => {
  const orbit = { cx: 0.5, cy: 0.5, rx: 0.5, ry: 0.5, angle: 0.2, phase: 0.3, speed: 0.7 },
    position = orbitalPosition(orbit);
  const leaf = constant('a', 1, { ...position, orbit });
  leaf.motion = { mode: 'orbit' };
  for (let i = 0; i < 40; i++) {
    const root = groupNode('root', [
      leaf,
      groupNode('tiny', [], { x: 0.7, y: 0.6, size: 0.1 + i * 0.013, rotation: i * 0.123 }),
    ]);
    const moved = reparentCompositionNode(root, 'a', 'tiny');
    geometryNear(advanceComposition(root, 0.1), advanceComposition(moved, 0.1));
  }
});
