import { afterEach, expect, test } from 'vite-plus/test';

import { composeCompositionFrames, type CompositionFrame } from '../../composition';
import { createCombiner } from '../../field';
import { shapeDistance, type Blend } from '../../fields/shape-field';
import {
  validateFieldDocument,
  type FieldAggregate,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
} from '../../model/field-document';
import type { FieldRef } from '../../model/field-output';
import { createShapeUnionScene } from '../../model/field-scenes';
import { squareLattice } from '../../model/lattice';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { readFieldGpuSample } from '../../runtime/field-gpu-layout';
import { createOrderedFieldProgram, prepareFieldProgram } from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import { prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const n = 49;
const contexts: WebGpuContext[] = [];
const evaluators: FieldWebGpu[] = [];
afterEach(() => {
  evaluators.splice(0).forEach((evaluator) => evaluator.dispose());
  contexts.splice(0).forEach((context) => context.dispose());
});

const scene = createShapeUnionScene();
type ScalarAggregate = Extract<FieldAggregate, { kind: 'scalar' }>;

function withRoot(shapes: FieldGroupDefinition): FieldDocument {
  return {
    ...scene.document,
    root: {
      ...scene.document.root,
      children: [shapes],
    },
  };
}

/** CPU oracle: the shape twin and createCombiner, through the composed world frames. */
function oracle(
  node: FieldObjectDefinition,
  parent: CompositionFrame,
  x: number,
  y: number,
): number | undefined {
  if (!node.enabled) {
    return undefined;
  }
  const frame = composeCompositionFrames(parent, node.frame);
  if (node.kind === 'field' && node.producer.kind === 'shape') {
    const c = Math.cos(-frame.rotation),
      s = Math.sin(-frame.rotation),
      dx = x - frame.x,
      dy = y - frame.y,
      aspect = node.producer.shape === 'circle' ? 1 : node.producer.aspect;
    const depth =
      frame.size *
      shapeDistance(
        node.producer.shape,
        aspect,
        (c * dx - s * dy) / frame.size,
        (s * dx + c * dy) / frame.size,
      );
    return node.gain * (depth + node.offset);
  }
  if (node.kind !== 'group' || node.aggregate?.kind !== 'scalar') {
    throw Error('Shape oracle covers shapes and shape groups');
  }
  const values = node.children.map((child) => oracle(child, frame, x, y));
  if (
    values.every((value) => value === undefined) ||
    (node.aggregate.method === 'cut' && values[0] === undefined)
  ) {
    return undefined;
  }
  const known = values.filter((value): value is number => value !== undefined);
  return (
    node.aggregate.gain *
    (createCombiner(node.aggregate.method, { blend: node.aggregate.blend })(known) + node.aggregate.offset)
  );
}

async function evaluate(
  context: WebGpuContext,
  document: FieldDocument,
  object: string | FieldRef = 'shapes',
) {
  const evaluator = createFieldWebGpu(context);
  evaluators.push(evaluator);
  const ref = typeof object === 'string' ? { object, output: 'value' as const } : object;
  const admitted = validateFieldDocument(document),
    program = createOrderedFieldProgram(document, admitted, [{ ref, lattice: squareLattice(n) }]),
    prepared = prepareFieldProgram(program, document, createSpatialState(document.root), []);
  await evaluator.evaluate(prepareFieldWgsl(prepared));
  const span = evaluator.output(0),
    bytes = await context.run(async () => {
      const readback = context.device.createBuffer({ size: n * n * 16, usage: ['copy_dst', 'copy_src'] });
      try {
        const encoder = context.device.gpu.createCommandEncoder();
        encoder.copyBufferToBuffer(span.buffer, span.sampleOffset * 16, readback.gpu, 0, n * n * 16);
        context.device.gpu.queue.submit([encoder.finish()]);
        return await readback.read(n * n * 16);
      } finally {
        readback.destroy();
      }
    });
  return (i: number, j: number) => readFieldGpuSample(bytes, j * n + i);
}

function shapeGroup(
  id: string,
  method: ScalarAggregate['method'],
  blend: Blend,
  children: FieldObjectDefinition[],
  frame: CompositionFrame = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
): FieldGroupDefinition {
  return {
    ...scalarObjectDefaults(id),
    frame,
    motion: { mode: 'still' },
    kind: 'group',
    children,
    memberMotion: { mode: 'still' },
    aggregate: { kind: 'scalar', method, units: 'world', gain: 1, offset: 0, blend },
  };
}

test('shape groups agree between WGSL and the TS twin under every method, profile and a scaled, rotated group', async () => {
  const context = await createWebGpuContext();
  contexts.push(context);
  const shapes = scene.document.root.children[0] as FieldGroupDefinition,
    [a, b, box] = shapes.children;
  const capsule: FieldObjectDefinition = {
    ...scalarObjectDefaults('capsule'),
    kind: 'field',
    frame: { x: 0.5, y: 0.45, size: 0.04, rotation: 1 },
    motion: { mode: 'still' },
    gain: 1.3,
    offset: 0.004,
    producer: { kind: 'shape', shape: 'capsule', aspect: 3 },
  };
  const cubic = { width: 0.03, profile: 'cubic' } as const,
    circular = { width: 0.05, profile: 'circular' } as const;
  const root = shapeGroup('shapes', 'union', cubic, [
    shapeGroup('cut', 'cut', circular, [a, box, capsule], { x: 0.48, y: 0.52, size: 1.15, rotation: 0.3 }),
    shapeGroup('meet', 'intersection', cubic, [
      b,
      {
        ...capsule,
        id: 'capsule-2',
        frame: { ...capsule.frame, rotation: 0 },
        // Aspect below 1 stands the stadium upright: radius from the width, segment along y.
        producer: { kind: 'shape', shape: 'capsule', aspect: 0.4 },
      },
    ]),
    { ...box, id: 'box-2', frame: { ...box.frame, x: 0.3 } },
  ]);
  const document = withRoot(root),
    sample = await evaluate(context, document);
  let worst = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const gpu = sample(i, j),
        expected = oracle(root, { x: 0.5, y: 0.5, size: 1, rotation: 0 }, i / (n - 1), j / (n - 1))!;
      expect(gpu.nativeValid).toBe(true);
      worst = Math.max(worst, Math.abs(gpu.components[0] - expected));
    }
  }
  expect(worst).toBeLessThan(2e-6);
});

test('triangles and lenses agree between WGSL and the TS twin, standing, flat and turned', async () => {
  const context = await createWebGpuContext();
  contexts.push(context);
  const piece = (
    shape: 'triangle' | 'lens',
    aspect: number,
    [x, y, size, rotation]: readonly [number, number, number, number],
  ): FieldObjectDefinition => ({
    ...scalarObjectDefaults(`${shape}-${aspect}`),
    kind: 'field',
    frame: { x, y, size, rotation },
    motion: { mode: 'still' },
    gain: 1,
    offset: 0,
    producer: { kind: 'shape', shape, aspect },
  });
  for (const leaf of [
    piece('triangle', 0.85, [0.45, 0.5, 0.3, 0]),
    piece('triangle', 2.5, [0.5, 0.55, 0.15, 0.7]),
    piece('lens', 0.24, [0.5, 0.45, 0.36, 0.4]),
    piece('lens', 1, [0.4, 0.5, 0.3, 0]),
    piece('lens', 3, [0.5, 0.5, 0.12, -1.1]),
  ]) {
    const root = shapeGroup('shapes', 'union', { width: 0, profile: 'cubic' }, [leaf]),
      sample = await evaluate(context, withRoot(root));
    let worst = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const expected = oracle(root, { x: 0.5, y: 0.5, size: 1, rotation: 0 }, i / (n - 1), j / (n - 1))!;
        worst = Math.max(worst, Math.abs(sample(i, j).components[0] - expected));
      }
    }
    expect(worst, leaf.id).toBeLessThan(2e-6);
  }
});

test('the smooth-union scene draws: positive inside, threshold 0 on the outline, blend rounds only the joint', async () => {
  const context = await createWebGpuContext();
  contexts.push(context);
  const shapes = scene.document.root.children[0] as FieldGroupDefinition;
  const hard = withRoot({
    ...shapes,
    aggregate: { ...(shapes.aggregate as ScalarAggregate), blend: { width: 0, profile: 'cubic' } },
  });
  const [blended, plain] = [await evaluate(context, scene.document), await evaluate(context, hard)];
  const at = (sample: typeof blended, x: number, y: number) =>
    sample(Math.round(x * (n - 1)), Math.round(y * (n - 1))).components[0];
  // Circle A's centre is a radius deep, so a threshold-0 fill covers it; far corners are outside.
  expect(at(blended, 0.42, 0.48)).toBeCloseTo(0.1, 2);
  expect(at(blended, 0, 0)).toBeLessThan(0);
  // In the crotch where the circles meet the blend lifts the field; around the separate box's outline nothing moves.
  let lifted = 0,
    moved = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const delta = blended(i, j).components[0] - plain(i, j).components[0],
        [x, y] = [i / (n - 1), j / (n - 1)];
      expect(delta).toBeGreaterThanOrEqual(-1e-7);
      // The box's outline region: within 0.01 of its zero, below both circles.
      if (y > 0.64 && Math.abs(plain(i, j).components[0]) < 0.01) {
        moved = Math.max(moved, Math.abs(delta));
      } else if (delta > 1e-3 && x > 0.45 && x < 0.55) {
        lifted++;
      }
    }
  }
  expect(lifted).toBeGreaterThan(0);
  expect(moved).toBe(0);
});

test('a view of an empty shape group reads no valid samples', async () => {
  const context = await createWebGpuContext();
  contexts.push(context);
  const shapes = scene.document.root.children[0] as FieldGroupDefinition;
  const document = withRoot({
    ...shapes,
    children: [...shapes.children, shapeGroup('empty', 'union', { width: 0, profile: 'cubic' }, [])],
  });
  const empty = await evaluate(context, document, 'empty'),
    parent = await evaluate(context, document);
  expect(empty(10, 10).nativeValid).toBe(false);
  expect(parent(10, 10).nativeValid).toBe(true);
});

test('a selected shape influence beneath a disabled ancestor stays unavailable', async () => {
  const context = await createWebGpuContext();
  contexts.push(context);
  const shape = (scene.document.root.children[0] as FieldGroupDefinition).children[0]!;
  const parent = {
    ...scalarObjectDefaults('disabled-parent'),
    kind: 'group' as const,
    enabled: false,
    children: [shape],
    aggregate: null,
    memberMotion: { mode: 'still' as const },
  } satisfies FieldGroupDefinition;
  const document = withRoot(parent),
    sample = await evaluate(context, document, {
      object: shape.id,
      output: 'value',
      derive: [{ op: 'shape-influence' }],
    });
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      expect(sample(i, j).nativeValid).toBe(false);
    }
  }
});
