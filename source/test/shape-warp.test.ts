import { expect, test } from 'vite-plus/test';

import {
  validateFieldDocument,
  type FieldAggregate,
  type FieldGroupDefinition,
} from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createJellyScene } from '../model/field-scenes';
import { squareLattice } from '../model/lattice';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import { prepareFieldWgsl } from '../runtime/field-wgsl';
import { createSpatialState } from '../runtime/spatial-state';

test('nested Shape warps stay on a direct child and their dials update parameters, Undo and recipes', () => {
  const jelly = createJellyScene(),
    outer = jelly.document.root.children[0] as FieldGroupDefinition,
    inner: FieldGroupDefinition = {
      ...outer,
      id: 'inner',
      children: [outer.children[0]!],
      aggregate: {
        ...(outer.aggregate as Extract<FieldAggregate, { kind: 'scalar' }>),
        warp: { strength: 0.13, scale: 0.42, speed: 0.7 },
      },
    },
    document = {
      ...jelly.document,
      root: { ...jelly.document.root, children: [{ ...outer, children: [inner] }] },
    };
  const prepare = (value: typeof jelly.document, time: number) => {
    const program = createOrderedFieldProgram(value, validateFieldDocument(value), [
      { ref: { object: inner.children[0]!.id, output: 'value' }, lattice: squareLattice(9) },
    ]);
    const instructions = program.instructions.filter(({ kind }) => kind === 'shape');
    expect(instructions).toMatchObject([{ warpGroups: [outer.id, inner.id] }]);
    return prepareFieldWgsl(
      prepareFieldProgram(program, value, { ...createSpatialState(value.root), time }, []),
    );
  };

  const accepted = applyFieldEdits(document, [
    { kind: 'patch-scalar-aggregate', target: inner.id, patch: { warp: { speed: 3 } } },
  ]);
  const before = prepare(document, 0.5);
  const after = prepare(accepted.document, 0.5);
  expect(accepted.recompileIds).toEqual([]);
  expect(after.code).toBe(before.code);
  expect(after.params).not.toEqual(before.params);
  expect(prepare(accepted.document, 1.5).params).not.toEqual(after.params);
  expect(applyFieldEdits(accepted.document, accepted.inverse).document).toEqual(document);
  const saved = decodeFieldRecipe(encodeFieldRecipe(accepted.document, jelly.workspace));
  expect(prepare(saved.document, 0.5).params).toEqual(after.params);
  expect(() =>
    applyFieldEdits(document, [
      { kind: 'patch-scalar-aggregate', target: inner.id, patch: { warp: { scale: 0 } } },
    ]),
  ).toThrow();
});
