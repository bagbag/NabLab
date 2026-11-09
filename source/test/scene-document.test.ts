import { expect, test } from 'vite-plus/test';

import { sourceColorHex } from '../colors.ts';
import { compositionNodeFrame, groupNode, sourceNode } from '../composition.ts';
import type { CompositionNode } from '../composition.ts';
import { createSources, sourceFormulas } from '../field.ts';
import type { FieldObjectDefinition } from '../model/field-document.ts';
import { convertSceneDefinition } from '../model/scene-document.ts';
import { createScene, scenePresets, type SceneDefinition } from '../scenes.ts';

function freezeDeep<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      freezeDeep(child);
    }
  }
  return value;
}

function assertMappedTree(legacy: CompositionNode, converted: FieldObjectDefinition): void {
  expect(converted.id).toBe(legacy.id);
  expect(converted.name).toBe(legacy.name);
  expect(converted.enabled).toBe(legacy.enabled ?? true);
  expect(converted.frame).toEqual(compositionNodeFrame(legacy));
  expect(converted.initialVelocity).toEqual({ x: legacy.vx, y: legacy.vy });
  expect(converted.motion).toEqual(legacy.motion ?? { mode: 'inherit' });
  expect(converted.domain).toEqual(legacy.domain);
  expect(converted.orbit).toEqual(legacy.orbit);
  expect(converted.wander).toEqual(legacy.wander);
  if (legacy.kind === 'source') {
    if (converted.kind !== 'field') {
      throw new Error('Expected converted field');
    }
    expect(converted.producer).toEqual({
      kind: 'influence',
      formula: legacy.shape,
      code: legacy.code,
      softness: legacy.softness ?? 0.12,
    });
    expect(converted.gain).toBe(legacy.strength);
    expect(converted.offset).toBe(legacy.offset ?? 0);
    expect(converted.color).toBe(sourceColorHex(legacy));
    expect(Object.hasOwn(converted.producer, 'evaluate')).toBe(false);
  } else {
    if (converted.kind !== 'group') {
      throw new Error('Expected converted group');
    }
    expect(converted.aggregate?.kind).toBe('scalar');
    if (converted.aggregate?.kind !== 'scalar') {
      throw new Error('Expected scalar aggregate');
    }
    expect(converted.aggregate.method).toBe(legacy.method);
    expect(converted.aggregate.units).toBe('dimensionless');
    expect(converted.aggregate.gain).toBe(legacy.strength);
    expect(converted.aggregate.offset).toBe(legacy.offset);
    expect(converted.memberMotion).toEqual(legacy.memberMotion);
    expect(converted.children.length).toBe(legacy.children.length);
    legacy.children.forEach((child, index) => assertMappedTree(child, converted.children[index]));
  }
}

test('all 23 seeded scene trees convert property by property without changing their identities', () => {
  for (const preset of scenePresets) {
    const scene = createScene(preset.id, 1);
    const converted = convertSceneDefinition(scene);
    assertMappedTree(scene.root, converted.root);
    expect(converted.scalarOutput).toEqual({ object: scene.root.id, kind: 'scalar', output: 'value' });
  }
});

test('optional motion keys survive unchanged without aliasing legacy nodes', () => {
  const scene = createScene('droplets');
  const leaf = sourceNode({ ...createSources()[0], id: 'leaf-with-key', motionKey: 'source:key/17' });
  scene.root = { ...scene.root, id: 'group-with-key', motionKey: 'group:key/23', children: [leaf] };

  const converted = convertSceneDefinition(scene);
  expect(converted.root.id).toBe('group-with-key');
  expect(converted.root.motionKey).toBe('group:key/23');
  expect(converted.root).not.toBe(scene.root);
  const convertedLeaf = converted.root.children[0];
  expect(convertedLeaf.id).toBe('leaf-with-key');
  expect(convertedLeaf.motionKey).toBe('source:key/17');
  expect(convertedLeaf).not.toBe(leaf);
});

test('conversion is repeatable plain JSON data and preserves full numeric precision', () => {
  const scene = createScene('random', 123456);
  const first = convertSceneDefinition(scene);
  const second = convertSceneDefinition(createScene('random', 123456));
  expect(first).toEqual(second);
  const json = JSON.stringify(first);
  expect(JSON.stringify(JSON.parse(json))).toBe(json);
  expect(/"(?:evaluate|prepareGrid|cache|lastWorkerMs)"/.test(json)).toBe(false);
  expect(scenePresets.length).toBe(30);
});

test('conversion does not mutate frozen scene definitions or attach runtime formula functions', () => {
  const scene = freezeDeep(createScene('waves'));
  expect(() => convertSceneDefinition(scene)).not.toThrow();
  const { root } = convertSceneDefinition(scene);
  const visit = (node: FieldObjectDefinition): void => {
    expect(typeof node).toBe('object');
    if (node.kind === 'group') {
      node.children.forEach(visit);
    } else {
      expect(Object.values(node).some((value) => typeof value === 'function')).toBe(false);
    }
  };
  visit(root);
});

test('legacy optional defaults, custom code, disabled leaves, colors, modifiers, and inherited motion survive', () => {
  const customCode = 'return (() => { throw new Error("inert"); })()';
  const leaf = sourceNode(
    {
      id: 'manual',
      name: 'Manual',
      x: 0.2,
      y: 0.8,
      vx: 0.031,
      vy: -0.027,
      radius: 0.12345678901234566,
      strength: -1.75,
      offset: 0.125,
      enabled: false,
      shape: 'custom',
      code: customCode,
      evaluate: () => {
        throw new Error('must not evaluate');
      },
      color: '#Aa22Cc',
      softness: 0.23456789012345677,
      orbit: { cx: 0.3, cy: 0.4, rx: 0.05, ry: 0.06, angle: 0.7, phase: 1.2, speed: 0.8 },
      wander: { cx: 0.5, cy: 0.5, inner: 0.1, outer: 0.3, rate: 2 },
    },
    { domain: { x: 0.4, y: 0.6, size: 0.75, rotation: 0.2 } },
  );
  delete leaf.motion;
  const child = groupNode('nested', [leaf], {
    x: 0.4,
    y: 0.6,
    vx: 0.02,
    vy: -0.04,
    size: 0.9,
    rotation: 0.3,
    strength: -2,
    offset: 0.375,
    enabled: true,
    motion: { mode: 'inherit', settings: { ...createScene('droplets').motionSettings } },
    memberMotion: { mode: 'wander', settings: { ...createScene('droplets').motionSettings, activity: 0.7 } },
    domain: { x: 0.6, y: 0.45, size: 1.2, rotation: -0.4 },
    orbit: { cx: 0.5, cy: 0.5, rx: 0.1, ry: 0.2, angle: 0.3, phase: 0.4, speed: 0.5 },
    wander: { cx: 0.5, cy: 0.5, inner: 0.05, outer: 0.25, rate: 1.5 },
  });
  const legacyRoot = groupNode('root-id', [child], {
    method: 'subtract',
    strength: 0.625,
    offset: -0.25,
    memberMotion: { mode: 'vortex', settings: { ...createScene('droplets').motionSettings, swirl: 2.25 } },
  });
  const scene = { ...createScene('droplets'), root: legacyRoot } as SceneDefinition;
  const converted = convertSceneDefinition(scene);
  expect(converted.root.aggregate).toEqual({
    kind: 'scalar',
    method: 'subtract',
    units: 'dimensionless',
    gain: 0.625,
    offset: -0.25,
  });
  const group = converted.root.children[0];
  expect(group.kind).toBe('group');
  if (group.kind !== 'group') {
    throw new Error('Expected converted group');
  }
  const field = group.children[0];
  expect(field.kind).toBe('field');
  if (field.kind !== 'field') {
    throw new Error('Expected converted field');
  }
  expect(field.enabled).toBe(false);
  expect(field.motion.mode).toBe('inherit');
  expect(field.producer.kind).toBe('influence');
  if (field.producer.kind !== 'influence') {
    throw new Error('Expected influence producer');
  }
  expect(field.producer.formula).toBe('custom');
  expect(field.producer.code).toBe(customCode);
  expect(field.color).toBe('#aa22cc');
  expect(field.gain).toBe(-1.75);
  expect(field.offset).toBe(0.125);
  expect(field.producer.softness).toBe(0.23456789012345677);
  expect(field.frame).toEqual({ x: 0.2, y: 0.8, size: 0.12345678901234566, rotation: 0 });
  expect(field.domain).toEqual(leaf.domain);
  expect(field.domain).not.toBe(leaf.domain);
  expect(field.orbit).not.toBe(leaf.orbit);
  expect(field.wander).not.toBe(leaf.wander);
  expect(group.motion.settings).toEqual(child.motion.settings);
  expect(group.motion).not.toBe(child.motion);
  expect(group.motion.settings).not.toBe(child.motion.settings);
  expect(group.memberMotion).toEqual(child.memberMotion);
  expect(group.memberMotion).not.toBe(child.memberMotion);
  expect(group.orbit).toEqual(child.orbit);
  expect(group.wander).toEqual(child.wander);
});

test('native code is retained as display text and missing softness uses the legacy default', () => {
  const native = sourceFormulas.find((formula) => formula.id === 'blob')!;
  const source = createSources()[0];
  const scene = createScene('droplets');
  scene.root.children = [
    sourceNode({ ...source, shape: native.id, code: native.expression, softness: undefined }),
  ];
  const field = convertSceneDefinition(scene).root.children[0];
  expect(field.kind).toBe('field');
  if (field.kind !== 'field') {
    throw new Error('Expected converted field');
  }
  expect(field.producer).toEqual({
    kind: 'influence',
    formula: native.id,
    code: native.expression,
    softness: 0.12,
  });
  if (field.producer.kind !== 'influence') {
    throw new Error('Expected influence producer');
  }
  expect(field.producer.formula).not.toBe('custom');
});

test('all native formulas retain their code identity and legacy softness behavior', () => {
  const template = createSources()[0];
  const scene = createScene('droplets');
  scene.root.children = sourceFormulas.map((formula, index) =>
    sourceNode({
      ...template,
      id: `formula-${index}`,
      shape: formula.id,
      code: formula.expression,
      softness: index % 2 ? undefined : 0.07123456789012345,
    }),
  );
  const converted = convertSceneDefinition(scene).root;
  expect(converted.children.length).toBe(sourceFormulas.length);
  converted.children.forEach((node, index) => {
    expect(node.kind).toBe('field');
    if (node.kind !== 'field' || node.producer.kind !== 'influence') {
      throw new Error('Expected influence field');
    }
    const formula = sourceFormulas[index];
    expect(node.producer.formula).toBe(formula.id);
    expect(node.producer.code).toBe(formula.expression);
    expect(node.producer.softness).toBe(index % 2 ? 0.12 : 0.07123456789012345);
  });
});
