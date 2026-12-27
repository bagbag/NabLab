import { expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { validateFieldDocument, type FieldDocument } from '../model/field-document';
import { applyFieldEdits, fieldEditTargets } from '../model/field-edits';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { squareLattice } from '../model/lattice';
import { kindOf } from '../model/quantity';
import { mirrorImages, validateFieldSymmetry, type FieldSymmetry } from '../model/symmetry';
import { mirrorImageCapacity } from '../runtime/field-mirror-wgsl';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import { prepareFieldWgsl } from '../runtime/field-wgsl';
import { createSpatialState } from '../runtime/spatial-state';

const degrees = (matrix: readonly number[]) => {
  // A reflection [cos t, sin t; sin t, -cos t] fixes the line at angle t/2.
  const angle = (Math.atan2(matrix[2], matrix[0]) * 90) / Math.PI;
  return Math.round(((angle % 180) + 180) % 180);
};

test('mirror images: k rotations then k reflections, lines every 180/k degrees with one vertical', () => {
  expect(mirrorImages(undefined)).toEqual([{ matrix: [1, 0, 0, 1], sign: 1 }]);
  for (const [k, lines] of [
    [1, [90]],
    [2, [90, 0]],
    [6, [90, 120, 150, 0, 30, 60]],
  ] as const) {
    const images = mirrorImages({ mirrors: k, twins: 'same' });
    expect(images).toHaveLength(2 * k);
    expect(images[0]).toEqual({ matrix: [1, 0, 0, 1], sign: 1 });
    const determinant = (m: readonly number[]) => m[0] * m[3] - m[1] * m[2];
    expect(images.slice(0, k).map((image) => Math.round(determinant(image.matrix)))).toEqual(
      Array(k).fill(1),
    );
    expect(images.slice(k).map((image) => Math.round(determinant(image.matrix)))).toEqual(Array(k).fill(-1));
    expect(images.slice(k).map((image) => degrees(image.matrix))).toEqual(lines);
  }
  // Mirror is x -> -x, Quad adds the half turn and y -> -y.
  expect(mirrorImages({ mirrors: 1, twins: 'same' })[1].matrix).toEqual([-1, 0, 0, 1]);
  expect(mirrorImages({ mirrors: 2, twins: 'same' }).map((image) => image.matrix)).toEqual([
    [1, 0, 0, 1],
    [-1, 0, 0, -1],
    [-1, 0, 0, 1],
    [1, 0, 0, -1],
  ]);
});

test('Alternating signs follow reflection parity', () => {
  for (const k of [1, 2, 6]) {
    const images = mirrorImages({ mirrors: k, twins: 'alternating' });
    expect(images.slice(0, k).map((image) => image.sign)).toEqual(Array(k).fill(1));
    expect(images.slice(k).map((image) => image.sign)).toEqual(Array(k).fill(-1));
    expect(mirrorImages({ mirrors: k, twins: 'same' }).every((image) => image.sign === 1)).toBe(true);
  }
});

test('validation rejects counts outside 1 to 12, fractions, unknown twins and extra keys', () => {
  for (const bad of [
    { mirrors: 0, twins: 'same' },
    { mirrors: 13, twins: 'same' },
    { mirrors: 2.5, twins: 'same' },
    { mirrors: 2, twins: 'both' },
    { mirrors: 2, twins: 'same', centre: 0 },
    null,
  ]) {
    expect(() => validateFieldSymmetry(bad)).toThrow();
  }
  for (const mirrors of [1, 6, 12]) {
    expect(() => validateFieldSymmetry({ mirrors, twins: 'alternating' })).not.toThrow();
  }
  const { document } = initialMainRecipe('droplets');
  expect(() => validateFieldDocument({ ...document, symmetry: { mirrors: 13, twins: 'same' } })).toThrow(
    /mirror lines/,
  );
});

test('Kaleido Droplets opens with six lines, Same sign; Droplets and the others have none', () => {
  expect(initialMainRecipe('kaleido-droplets').document.symmetry).toEqual({ mirrors: 6, twins: 'same' });
  expect(initialMainRecipe('droplets').document.symmetry).toBeUndefined();
  expect(initialMainRecipe('kaleido-droplets').document.root.children).toHaveLength(1);
});

test('a recipe keeps the mirror lines, and an old recipe opens with none', () => {
  const { document, workspace } = initialMainRecipe('kaleido-droplets');
  const alternating = { ...document, symmetry: { mirrors: 3, twins: 'alternating' } as const };
  const decoded = decodeFieldRecipe(encodeFieldRecipe(alternating, workspace));
  expect(decoded.document.symmetry).toEqual({ mirrors: 3, twins: 'alternating' });
  const plain = { ...document, symmetry: undefined };
  delete (plain as { symmetry?: FieldSymmetry }).symmetry;
  const text = encodeFieldRecipe(plain, workspace);
  expect(JSON.parse(text).scene).not.toHaveProperty('symmetry');
  expect(decodeFieldRecipe(text).document).not.toHaveProperty('symmetry');
  expect(() =>
    decodeFieldRecipe(
      JSON.stringify({
        ...JSON.parse(text),
        scene: { ...JSON.parse(text).scene, symmetry: { mirrors: 99 } },
      }),
    ),
  ).toThrow();
});

test('set-symmetry sets, replaces and removes, and its inverse restores the document', () => {
  const { document } = initialMainRecipe('droplets');
  const set = applyFieldEdits(document, [{ kind: 'set-symmetry', symmetry: { mirrors: 4, twins: 'same' } }]);
  expect(set.document.symmetry).toEqual({ mirrors: 4, twins: 'same' });
  expect(set.document.root).toBe(document.root);
  expect(set.inverse).toEqual([{ kind: 'set-symmetry', symmetry: null }]);
  expect(set.recompileIds).toEqual([]);
  expect(set.addedIds).toEqual([]);
  expect(set.removedIds).toEqual([]);
  const replaced = applyFieldEdits(set.document, [
    { kind: 'set-symmetry', symmetry: { mirrors: 4, twins: 'alternating' } },
  ]);
  expect(replaced.inverse).toEqual([{ kind: 'set-symmetry', symmetry: { mirrors: 4, twins: 'same' } }]);
  const removed = applyFieldEdits(replaced.document, [{ kind: 'set-symmetry', symmetry: null }]);
  expect(removed.document).not.toHaveProperty('symmetry');
  expect(removed.document).toEqual(document);
  expect(applyFieldEdits(removed.document, replaced.inverse).document.symmetry).toEqual({
    mirrors: 4,
    twins: 'same',
  });
  expect(applyFieldEdits(set.document, set.inverse).document).toEqual(document);
  // The same value is no change; the invalid one is refused.
  expect(
    applyFieldEdits(set.document, [{ kind: 'set-symmetry', symmetry: set.document.symmetry! }]).document,
  ).toBe(set.document);
  expect(() =>
    applyFieldEdits(document, [{ kind: 'set-symmetry', symmetry: { mirrors: 13, twins: 'same' } }]),
  ).toThrow();
  expect(fieldEditTargets([{ kind: 'set-symmetry', symmetry: null }])).toEqual([]);
});

test('the scene plan carries images; sign edits change words; another count changes code too', () => {
  const { document, workspace } = initialMainRecipe('kaleido-droplets');
  const { subject } = workspace.viewState.views[0];
  if (kindOf(subject) !== 'scalar') {
    throw Error('Expected a scalar view');
  }
  const prepare = (source: FieldDocument) => {
    const program = createOrderedFieldProgram(source, validateFieldDocument(source), [
      { ref: subject, lattice: squareLattice(8) },
    ]);
    return prepareFieldProgram(program, source, createSpatialState(source.root), []);
  };
  const withLines = (mirrors: number, twins: 'same' | 'alternating'): FieldDocument => ({
    ...document,
    symmetry: { mirrors, twins },
  });
  const { symmetry: _symmetry, ...plain } = document;
  expect(prepare(plain).images ?? []).toHaveLength(0);
  expect(prepare(document).images).toHaveLength(12);
  const none = prepareFieldWgsl(prepare(plain)),
    six = prepareFieldWgsl(prepare(document)),
    alternating = prepareFieldWgsl(prepare(withLines(6, 'alternating'))),
    three = prepareFieldWgsl(prepare(withLines(3, 'alternating')));
  expect(six.code).toBe(alternating.code);
  expect(six.params).not.toEqual(alternating.params);
  // The number of images is a loop bound in the code, so that the loop unrolls.
  expect(six.code).not.toBe(three.code);
  expect(six.code).not.toBe(none.code);
  expect(six.params).not.toEqual(three.params);
  expect(six.params.length).toBe(three.params.length);
  expect(six.params.length).toBe(none.params.length + 1 + 5 * mirrorImageCapacity);
  expect(none.code).not.toContain('fp_image_at(world,');
  expect(six.code).toContain('fp_image_at(world,');
});
